export const swaggerOptions = {
    definition: {
        openapi: '3.0.0',
        info: {
            title: 'R&M Trucking - Warehouse Application - Backend API',
            version: '1.0.0',
            description: 'API documentation for R&M Trucking Backend',
        },
    },
    apis: [__dirname + '/../swagger/*.yaml'],
};