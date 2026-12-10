/**
 * Email Service Utility
 * Centralized email sending with database procedure integration
 */

import { db, SCHEMA } from '../../config/db2';
import { EmailTask } from '../types/status-events';
import { generateEmailTemplate, generatePasswordResetEmailTemplate } from './email-templates';

export { generateEmailTemplate } from './email-templates';

export interface EmailDeliveryResult {
    sent: boolean;
    message?: string;
    provider?: string;
}

// Email configuration
const FROM_EMAIL = process.env.EMAIL_FROM || process.env.SMTP_FROM || 'CFSAIREXPORT@RMTRUCKING.COM';

/**
 * Call database email procedure
 * Low-level function that executes the email stored procedure
 */
export async function callEmailProcedure(
    to: string,
    subject: string,
    body: string,
    attachmentPath?: string
): Promise<any> {
    const connection = await db();
    try {
        const from = FROM_EMAIL;
        const params = [
            from,
            to,
            subject,
            body,
            attachmentPath || ' ',
            ' ' // Additional parameter if needed
        ];

        const result = await connection.callProcedure(null, SCHEMA, 'SNDMULMAIT', params);

        console.info('Email sent successfully:', { to, subject });
        return result;
    } catch (error) {
        console.error('❌ Email delivery failed:', {
            to,
            subject,
            error: error instanceof Error ? error.message : String(error)
        });
        throw error;
    } finally {
        await connection.close();
    }
}

export async function sendEmail(
    to: string,
    subject: string,
    body: string,
    attachmentPath?: string,
): Promise<EmailDeliveryResult> {
    if (!to?.trim() || !subject?.trim() || !body?.trim()) {
        throw new Error('Recipient, subject, and body are required');
    }
    if (!isValidEmail(to.trim())) {
        throw new Error('A valid recipient email address is required');
    }

    await callEmailProcedure(to.trim(), subject, body, attachmentPath);
    return {
        sent: true,
        provider: 'db2-email-procedure',
        message: `Email sent to ${to.trim()}`,
    };
}

export async function sendPasswordResetOtpEmail(
    email: string,
    otp: string,
    expiryMinutes: number,
): Promise<EmailDeliveryResult> {
    if (!otp) throw new Error('Email address and OTP are required');
    const { subject, body } = generatePasswordResetEmailTemplate(otp, expiryMinutes);
    const result = await sendEmail(email, subject, body);
    return { ...result, message: 'Password reset code sent' };
}

/**
 * Send status update email
 * High-level function with full support for custom templates
 */
export async function sendStatusUpdateEmail(
    task: EmailTask,
    // Optional overrides for custom email content
    emailOverrides?: {
        subject?: string;
        body?: string;
    }
): Promise<any> {
    try {
        const recipient = task.to;

        // Validate email recipient is provided
        if (!recipient) {
            console.warn(`⚠️  No email recipient provided for receipt #${task.receiptNumber}`);
            return null;
        }

        // Validate email format
        if (!isValidEmail(recipient)) {
            console.error(`❌ Invalid email format: ${recipient}`);
            throw new Error(`Invalid email format: ${recipient}`);
        }

        // Convert BigInt to number if needed
        const receiptNumber = typeof task.receiptNumber === 'bigint' ? Number(task.receiptNumber) : task.receiptNumber;

        // Generate email template
        const { subject: generatedSubject, body } = generateEmailTemplate(
            receiptNumber,
            task.status || undefined,
            task.message,
            emailOverrides?.subject || task.subject,
            emailOverrides?.body || task.body
        );
        const shipper = task.shipper?.trim();
        const subject = shipper ? `${generatedSubject} - Shipper: ${shipper}` : generatedSubject;

        // Check attachment
        if (task.hasAttachment && !task.attachmentPath) {
            console.warn(
                `⚠️  Attachment requested for receipt #${task.receiptNumber} but no path provided`
            );
            return null;
        }

        // Send email via procedure
        return await callEmailProcedure(recipient, subject, body, task.attachmentPath);
    } catch (error) {
        console.error('❌ Failed to send status update email:', error);
        throw error;
    }
}

/**
 * Simple email validator
 */
function isValidEmail(email: string): boolean {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
}

/**
 * Validate email task
 */
export function validateEmailTask(task: Partial<EmailTask>): task is EmailTask {
    if (!task.receiptNumber || task.receiptNumber <= 0) {
        console.error('❌ Invalid recipient: receiptNumber is required');
        return false;
    }
    return true;
}

/**
 * Format email for logging
 */
export function formatEmailLog(task: EmailTask): string {
    return `[Receipt #${task.receiptNumber}] To: ${task.to}, Status: ${task.status}, HasAttachment: ${task.hasAttachment}`;
}
