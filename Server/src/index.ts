import './config/env'; // load env first
import express, { Express, Request, Response, NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import { Server } from 'http';
import swaggerUi from 'swagger-ui-express';
import swaggerJsdoc from 'swagger-jsdoc';
import { swaggerOptions } from './config/swagger';
import { join, resolve, sep } from 'path';
import { existsSync, mkdirSync } from 'fs';
import routes from './routes';
import cors from 'cors';
import { initializeDB2Pool, closeDB2Pool, getSchema } from './config/db2';
import { setupStatusEventHandlers, setupAuditLogEventHandlers, emitEmail } from './utils/email';
import { runWarehouseReceiptInvoiceBatch } from './utils/warehouseReceiptInvoiceBatch';
import { closeReceiptInvoiceResponseWatcher, initializeReceiptInvoiceResponseWatcher } from './utils/receiptInvoiceResponseWatcher';
import { toUtcDate } from './utils/dateFormater';
import cron from 'node-cron';


// ============================================================================
// CONFIGURATION
// ============================================================================

interface ServerConfig {
    port: number;
    env: string;
    isProduction: boolean;
    isDevelopment: boolean;
    database: {
        connectionString: string;
        environment: string;
    };
}

/**
 * Get port based on environment
 */
function getPort(): number {
    const environment = process.env.ENVIRONMENT || 'local';

    // Command-line override takes precedence
    if (process.env.PORT) {
        return parseInt(process.env.PORT, 10);
    }

    // Environment-based port defaults
    switch (environment) {
        case 'prod':
            return 7501;
        case 'uat':
            return 6501;
        case 'qa':
            return 5501;
        case 'local':
            return 4001
        default:
            return 3001;
    }
}


const port = getPort();
const SCHEMA = getSchema();

const serverConfig: ServerConfig = {
    port,
    env: process.env.NODE_ENV || 'development',
    isProduction: process.env.NODE_ENV === 'production',
    isDevelopment: process.env.NODE_ENV !== 'production',
    database: {
        connectionString: process.env.DB2_CONNECTION_STRING || '',
        environment: process.env.ENVIRONMENT || process.env.NODE_ENV || 'development'
    }
};

// Validate configuration
if (isNaN(serverConfig.port) || serverConfig.port < 1 || serverConfig.port > 65535) {
    console.error('❌ Invalid PORT configuration. Must be between 1 and 65535');
    process.exit(1);
}
if (!serverConfig.database.connectionString) {
    console.error('❌ Database connection string not configured');
    process.exit(1);
}

// Initialize Express app
const app: Express = express();
const UTC_TIMESTAMP_FIELDS = new Set([
    'createdAt',
    'updatedAt',
    'requestedAt',
    'approvedAt',
    'onHandDate',
    'uploadedAt',
    'eventTime',
]);

app.set('json replacer', (key: string, value: unknown) => {
    if (typeof value === 'bigint') return Number(value);
    if (typeof value === 'string' && UTC_TIMESTAMP_FIELDS.has(key)) {
        return toUtcDate(value)?.toISOString() ?? value;
    }
    return value;
});
const PORT: number = serverConfig.port;
const NODE_ENV: string = serverConfig.env;

function mountUploadStaticRoute(routePath: string, directoryPath: string | undefined) {
    const resolvedDir = directoryPath
        ? resolve(process.cwd(), directoryPath)
        : resolve(process.cwd(), routePath.replace(/^\//, '').replace(/\//g, sep));

    try {
        mkdirSync(resolvedDir, { recursive: true });
        app.use(routePath, express.static(resolvedDir));
        console.log(`Static upload route mounted: ${routePath} -> ${resolvedDir}`);
    } catch (err: any) {
        console.warn(`Could not mount upload route ${routePath}: ${err.message}`);
    }
}

// ============================================================================
// MIDDLEWARE
// ============================================================================

// CORS middleware
const allowedOrigins = process.env.CORS_ALLOWED_ORIGINS?.split(',') || ['http://localhost:4000'];

app.use(cors({
    origin: (origin, callback) => callback(null, !origin || allowedOrigins.includes(origin)),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Request-ID', 'X-CSRF-Token'],
    exposedHeaders: ['X-Request-ID'],
}));

const unsafeMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.get('origin');
    const requestOrigin = `${req.protocol}://${req.get('host')}`;
    if (unsafeMethods.has(req.method) && origin && origin !== requestOrigin && !allowedOrigins.includes(origin)) {
        res.status(403).json({ success: false, message: 'Request origin is not allowed' });
        return;
    }
    next();
});

// Body parsers
app.use(express.json({ limit: '100mb' }));
app.use(express.urlencoded({ extended: true, limit: '100mb' }));
app.use(cookieParser());

// Request ID middleware (for tracing)
app.use((req: Request, res: Response, next: NextFunction) => {
    const requestId = req.headers['x-request-id'] as string || generateRequestId();
    (req as any).id = requestId;
    res.setHeader('X-Request-ID', requestId);
    next();
});

// Enhanced request logging middleware
app.use((req: Request, res: Response, next: NextFunction) => {
    const startTime = Date.now();
    const requestId = (req as any).id;

    // Log request
    const logData = {
        timestamp: new Date().toISOString(),
        requestId,
        method: req.method,
        path: req.path,
        ip: req.ip,
        userAgent: req.get('user-agent')
    };

    // Capture response
    const originalJson = res.json.bind(res);
    res.json = function (body: any) {
        const duration = Date.now() - startTime;
        console.log(JSON.stringify({
            ...logData,
            status: res.statusCode,
            duration: `${duration}ms`,
            timestamp: new Date().toISOString()
        }));
        return originalJson(body);
    };

    next();
});

// Async error handler utility for routes/controllers
const use = (fn: any) => (req: any, res: any, next: any) =>
    Promise.resolve(fn(req, res, next)).catch(next);

// ============================================================================
// SWAGGER SETUP
// ============================================================================
const swaggerSpec = swaggerJsdoc(swaggerOptions) as Record<string, any>;
delete swaggerSpec.security;
if (swaggerSpec.components) delete swaggerSpec.components.securitySchemes;

const swaggerMethods = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']);
for (const pathItem of Object.values(swaggerSpec.paths ?? {})) {
    if (!pathItem || typeof pathItem !== 'object') continue;
    for (const [method, operation] of Object.entries(pathItem)) {
        if (swaggerMethods.has(method) && operation && typeof operation === 'object') {
            delete (operation as { security?: unknown }).security;
        }
    }
}
app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));

// ============================================================================
// ROUTES
// ============================================================================

// Health check endpoint
app.get('/health', (req: Request, res: Response) => {
    res.status(200).json({
        status: 'OK',
        timestamp: new Date().toISOString(),
        environment: NODE_ENV,
        database: serverConfig.database.environment,
        uptime: process.uptime(),
        memory: process.memoryUsage(),
    });
});

// API info endpoint
app.get('/api', (req: Request, res: Response) => {
    res.status(200).json({
        service: 'R&M Trucking Backend',
        version: '1.0.0',
        timestamp: new Date().toISOString(),
        environment: NODE_ENV,
    });
});

// Register all routes via common route handler
// This automatically mounts all module routes (auth, maintenance, warehouse-form, etc.)
app.use('/api', routes);


mountUploadStaticRoute("/api/uploads/warehouse/freight-image", process.env.FREIGHT_IMAGE_PATH);
mountUploadStaticRoute("/api/uploads/warehouse/bad-freight-image", process.env.BAD_FREIGHT_IMAGE_PATH);
mountUploadStaticRoute("/api/uploads/warehouse/documents", process.env.WAREHOUSE_DOC_PATH);
mountUploadStaticRoute("/api/uploads/shipment/images", process.env.SHIPMENT_IMAGE_PATH);


// SERVE REACT/FRONTEND STATIC BUILD
// Avoid using '*' route patterns (incompatible with path-to-regexp used by Express 5)
// Serve static files and fall back to index.html for client-side routing
// ============================================================================
const DIST_FOLDER = join(process.cwd(), '../frontend');

if (existsSync(DIST_FOLDER)) {
    console.log(`Serving static frontend from: ${DIST_FOLDER}`);
    app.use(express.static(DIST_FOLDER, { maxAge: '1y' }));

    // SPA fallback: only for GET requests that are not API or health checks
    app.use((req: Request, res: Response, next: NextFunction) => {
        if (req.method === 'GET' && !req.path.startsWith('/api') && !req.path.startsWith('/health') && !req.path.startsWith('/api/docs')) {
            const indexPath = join(DIST_FOLDER, 'index.html');
            if (existsSync(indexPath)) {
                return res.sendFile(indexPath);
            }
        }
        next();
    });
} else {
    console.warn(`Frontend build not found at: ${DIST_FOLDER}`);
}

// ============================================================================
// ERROR HANDLERS
// ============================================================================

// 404 handler (must be before error handler)
app.use((req: Request, res: Response) => {
    const requestId = (req as any).id;
    res.status(404).json({
        error: 'Not Found',
        message: `Route ${req.method} ${req.path} not found`,
        requestId,
        timestamp: new Date().toISOString(),
    });
});

// Global error handling middleware (must be last)
app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
    const requestId = (req as any).id;

    console.error(JSON.stringify({
        timestamp: new Date().toISOString(),
        requestId,
        error: err.message,
        stack: serverConfig.isDevelopment ? err.stack : undefined,
        method: req.method,
        path: req.path,
        ip: req.ip
    }, null, 2));

    res.status(500).json({
        error: 'Internal Server Error',
        message: serverConfig.isDevelopment ? err.message : 'An unexpected error occurred',
        requestId,
        timestamp: new Date().toISOString(),
    });
});

// ============================================================================
// UTILITIES
// ============================================================================

/**
 * Generate unique request ID for tracing
 */
function generateRequestId(): string {
    return `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
}

// ============================================================================
// SERVER INITIALIZATION
// ============================================================================

let server: Server | null = null;
let db2PoolInitialized = false;

/**
 * Start server
 */
async function startServer(): Promise<void> {
    try {
        // Initialize DB2 pool
        await initializeDB2Pool();
        db2PoolInitialized = true;
        console.log('DB2 pool initialized');

        if (process.env.ENVIRONMENT === 'prod') {
            await initializeReceiptInvoiceResponseWatcher();
            console.log('Receipt invoice response watcher initialized');
        } else {
            console.log('[Receipt Invoice Response] Watcher disabled: ENVIRONMENT is not prod.');
        }

        // Initialize email event handlers
        setupStatusEventHandlers();
        console.log('Email handlers initialized');

        // Initialize audit log event handlers
        setupAuditLogEventHandlers();
        console.log('Audit log handlers initialized');


        // Schedule warehouse receipt invoice batch job only in the production environment
        if (process.env.ENVIRONMENT === 'prod') {
            const cronSchedule = process.env.WAREHOUSE_RECEIPT_INVOICE_CRON || '0 * * * *';
            if (!cron.validate(cronSchedule)) {
                throw new Error(`Invalid WAREHOUSE_RECEIPT_INVOICE_CRON schedule: ${cronSchedule}`);
            }

            cron.schedule(cronSchedule, async () => {
                try {
                    console.log('[Warehouse Receipt Invoice Cron] Starting batch run');
                    const result = await runWarehouseReceiptInvoiceBatch();
                    console.log('[Warehouse Receipt Invoice Cron] Batch completed');
                    console.log(JSON.stringify(result, null, 2));
                } catch (error) {
                    console.error('[Warehouse Receipt Invoice Cron] Batch failed:', error);
                }
            }, {
                timezone: process.env.WAREHOUSE_RECEIPT_INVOICE_TIMEZONE || 'America/New_York',
            });
            console.log(`[Warehouse Receipt Invoice Cron] Schedule: ${cronSchedule} (${process.env.WAREHOUSE_RECEIPT_INVOICE_TIMEZONE || 'America/New_York'})`);
        } else {
            console.log('[Warehouse Receipt Invoice Cron] Disabled: ENVIRONMENT is not prod.');
        }
    } catch (err) {
        console.error('❌ Failed to initialize server:', err);
        process.exit(1);
    }

    server = app.listen(PORT, () => {
        console.log(`Server started on http://localhost:${PORT} | Env: ${NODE_ENV} | DB: ${serverConfig.database.environment} | Started: ${new Date().toISOString()}`);
        console.log(`Port - ${process.env.PORT} | Database Lib - ${SCHEMA}`)

        //         const htmlBody = `
        // <table width="600" cellpadding="0" cellspacing="0" border="0" style="background-color:#ffffff; border:1px solid #dddddd; font-family:Arial, sans-serif;">
        //   <tr>
        //     <td style="background-color:#1a365d; color:#ffffff; padding:16px 20px; font-size:18px; font-weight:bold;">
        //       Server Started Notification
        //     </td>
        //   </tr>
        //   <tr>
        //     <td style="padding:20px; color:#333333; font-size:14px;">
        //       <p style="margin-top:0;">The application server has started successfully. Details below:</p>
        //       <table width="100%" cellpadding="8" cellspacing="0" border="1" style="border-collapse:collapse; border-color:#e2e8f0;">
        //         <tr>
        //           <td style="background-color:#f8fafc; font-weight:bold; width:35%;">Port</td>
        //           <td>${PORT}</td>
        //         </tr>
        //         <tr>
        //           <td style="background-color:#f8fafc; font-weight:bold;">Environment</td>
        //           <td>${NODE_ENV}</td>
        //         </tr>
        //         <tr>
        //           <td style="background-color:#f8fafc; font-weight:bold;">Database</td>
        //           <td>${serverConfig.database.environment}</td>
        //         </tr>
        //         <tr>
        //           <td style="background-color:#f8fafc; font-weight:bold;">Timestamp</td>
        //           <td>${new Date().toISOString()}</td>
        //         </tr>
        //       </table>
        //       <a href="https://google.com" target="_blank">Visit Google</a>
        //     </td>
        //   </tr>
        // </table>`
        //             .replace(/\s+/g, ' ') // Collapse newlines and extra spaces into a single line
        //             .replace(/'/g, "''")   // Escape any accidental single quotes for IBM i CL commands
        //             .trim();

        //         emitEmail({
        //             to: 'prakash.sa@srinsofttech.com',
        //             receiptNumber: 1654,
        //             status: 'INITIATED',
        //             subject: 'Server Started',
        //             body: htmlBody,
        //             format: 'HTML',
        //         } as any);

    });

    server.on('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE') {
            console.error(`❌ Port ${PORT} is already in use`);
            process.exit(1);
        }
        console.error('❌ Server error:', err.message);
        process.exit(1);
    });
}

/**
 * Graceful shutdown handler
 */
async function gracefulShutdown(signal: string): Promise<void> {
    console.log(`\n📍 ${signal} received - starting graceful shutdown...`);

    if (!server) {
        try {
            await closeReceiptInvoiceResponseWatcher();
        } catch (err) {
            console.error('Error closing receipt invoice response watcher:', err);
        }
        if (db2PoolInitialized) {
            try {
                await closeDB2Pool();
                console.log('✓ DB2 pool closed');
            } catch (err) {
                console.error('Error closing DB2 pool:', err);
            }
        }
        process.exit(0);
    }

    // Set timeout for forceful shutdown (30 seconds)
    const shutdownTimeout = setTimeout(() => {
        console.error('❌ Graceful shutdown timeout - forcing exit');
        process.exit(1);
    }, 30000);

    server.close(async () => {
        clearTimeout(shutdownTimeout);
        console.log('✓ HTTP server closed');

        if (db2PoolInitialized) {
            try {
                await closeReceiptInvoiceResponseWatcher();
            } catch (err) {
                console.error('Error closing receipt invoice response watcher:', err);
            }
            try {
                await closeDB2Pool();
                console.log('✓ DB2 pool closed');
            } catch (err) {
                console.error('Error closing DB2 pool:', err);
            }
        }

        console.log('✓ All resources cleaned up');
        process.exit(0);
    });

    // Close any open connections after timeout
    setTimeout(() => {
        console.error('❌ Forced shutdown - closing all connections');
        process.exit(1);
    }, 35000);
}

// ============================================================================
// PROCESS EVENT HANDLERS
// ============================================================================

// Graceful shutdown on SIGTERM (Docker, Kubernetes)
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

// Graceful shutdown on SIGINT (Ctrl+C)
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// Uncaught exceptions
process.on('uncaughtException', (err: Error) => {
    console.error('❌ Uncaught Exception:', err.message);
    console.error(err.stack);
    process.exit(1);
});

// Unhandled promise rejections
process.on('unhandledRejection', (reason: any, promise: Promise<any>) => {
    console.error('❌ Unhandled Rejection at:', promise);
    console.error('Reason:', reason);
    process.exit(1);
});

// ============================================================================
// START SERVER
// ============================================================================

startServer();

export default app;
