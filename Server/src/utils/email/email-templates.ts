import { ReceiptStatusType } from '../types/status-events';

interface EmailTemplateResult {
    subject: string;
    body: string;
}

interface StatusEmailTemplate {
    subject: (receiptNumber: number) => string;
    body: (receiptNumber: number, message?: string) => string;
}

const STATUS_EMAIL_TEMPLATES: Record<ReceiptStatusType, StatusEmailTemplate> = {
    INITIATED: {
        subject: (receiptNumber) => `Warehouse Receipt #${receiptNumber} Initiated`,
        body: (receiptNumber) => [
            '<div style="width:100%;max-width:480px;margin:0 auto;border:1px solid #dbdbdb;border-top:4px solid #aa2222;border-radius:7px;background-color:#ffffff;font-family:Arial,sans-serif;color:#000000de;">',
            '<div style="padding:14px 22px;border-bottom:1px solid #dbdbdb;border-radius:6px 6px 0 0;background-color:#aa2222;text-align:center;font-size:11px;font-weight:bold;letter-spacing:1px;color:#ffffff;">R&amp;M TRUCKING &nbsp;|&nbsp; WAREHOUSE UPDATE</div>',
            '<div style="padding:26px 22px;text-align:center;">',
            '<div style="margin-bottom:8px;font-size:22px;font-weight:bold;color:#111111;">Warehouse receipt created</div>',
            '<div style="margin-bottom:20px;font-size:14px;line-height:1.5;color:#808080;">Your receipt is now in our system. We will keep you updated as it progresses.</div>',
            '<div style="margin-bottom:18px;padding:17px 12px;border:1px solid #dbdbdb;border-radius:6px;background-color:#f5f5f5;">',
            '<div style="margin-bottom:7px;font-size:10px;font-weight:bold;letter-spacing:1px;color:#8a8a8a;">RECEIPT NUMBER</div>',
            `<div style="font-size:26px;font-weight:bold;color:#1976d2;">#${receiptNumber}</div>`,
            '</div>',
            '<div style="margin-bottom:18px;padding:13px;border:1px solid #54ad72;border-radius:6px;background-color:#eef6ef;">',
            '<div style="margin-bottom:5px;font-size:10px;font-weight:bold;letter-spacing:1px;color:#1f7a3a;">CURRENT STATUS</div>',
            '<div style="font-size:15px;font-weight:bold;color:#1f7a3a;">INITIATED</div>',
            '</div>',
            '<div style="padding-top:14px;border-top:1px solid #dbdbdb;font-size:11px;color:#8a8a8a;">Thank you for choosing R&amp;M Trucking.</div>',
            '</div>',
            '</div>',
        ].join(''),
    },
    ON_HAND: {
        subject: (receiptNumber) => `Warehouse Receipt #${receiptNumber} - On Hand`,
        body: (receiptNumber) => [
            '<div style="width:100%;max-width:480px;margin:0 auto;border:1px solid #dbdbdb;border-top:4px solid #aa2222;border-radius:7px;background-color:#ffffff;font-family:Arial,sans-serif;color:#000000de;">',
            '<div style="padding:14px 22px;border-bottom:1px solid #dbdbdb;border-radius:6px 6px 0 0;background-color:#aa2222;text-align:center;font-size:11px;font-weight:bold;letter-spacing:1px;color:#ffffff;">R&amp;M TRUCKING &nbsp;|&nbsp; WAREHOUSE UPDATE</div>',
            '<div style="padding:26px 22px;text-align:center;">',
            '<div style="margin-bottom:8px;font-size:22px;font-weight:bold;color:#111111;">Your receipt is on hand</div>',
            '<div style="margin-bottom:20px;font-size:14px;line-height:1.5;color:#808080;">Your shipment has arrived at the warehouse and is ready for the next step.</div>',
            '<div style="margin-bottom:18px;padding:17px 12px;border:1px solid #dbdbdb;border-radius:6px;background-color:#f5f5f5;">',
            '<div style="margin-bottom:7px;font-size:10px;font-weight:bold;letter-spacing:1px;color:#8a8a8a;">RECEIPT NUMBER</div>',
            `<div style="font-size:26px;font-weight:bold;color:#1976d2;">#${receiptNumber}</div>`,
            '</div>',
            '<div style="margin-bottom:18px;padding:13px;border:1px solid #54ad72;border-radius:6px;background-color:#eef6ef;">',
            '<div style="margin-bottom:5px;font-size:10px;font-weight:bold;letter-spacing:1px;color:#1f7a3a;">CURRENT STATUS</div>',
            '<div style="font-size:15px;font-weight:bold;color:#1f7a3a;">NOW ON HAND</div>',
            '</div>',
            '<div style="padding-top:14px;border-top:1px solid #dbdbdb;font-size:11px;color:#8a8a8a;">We appreciate your business.</div>',
            '</div>',
            '</div>',
        ].join(''),
    },
    SHIPPED: {
        subject: (receiptNumber) => `Warehouse Receipt #${receiptNumber} - Shipped`,
        body: (receiptNumber) => [
            '<div style="width:100%;max-width:480px;margin:0 auto;border:1px solid #dbdbdb;border-top:4px solid #aa2222;border-radius:7px;background-color:#ffffff;font-family:Arial,sans-serif;color:#000000de;">',
            '<div style="padding:14px 22px;border-bottom:1px solid #dbdbdb;border-radius:6px 6px 0 0;background-color:#aa2222;text-align:center;font-size:11px;font-weight:bold;letter-spacing:1px;color:#ffffff;">R&amp;M TRUCKING &nbsp;|&nbsp; SHIPPING UPDATE</div>',
            '<div style="padding:26px 22px;text-align:center;">',
            '<div style="margin-bottom:8px;font-size:22px;font-weight:bold;color:#111111;">Your shipment is on its way</div>',
            '<div style="margin-bottom:20px;font-size:14px;line-height:1.5;color:#808080;">Your receipt has shipped. Tracking details will be shared when available.</div>',
            '<div style="margin-bottom:18px;padding:17px 12px;border:1px solid #dbdbdb;border-radius:6px;background-color:#f5f5f5;">',
            '<div style="margin-bottom:7px;font-size:10px;font-weight:bold;letter-spacing:1px;color:#8a8a8a;">RECEIPT NUMBER</div>',
            `<div style="font-size:26px;font-weight:bold;color:#1976d2;">#${receiptNumber}</div>`,
            '</div>',
            '<div style="margin-bottom:18px;padding:13px;border:1px solid #1976d2;border-radius:6px;background-color:#ffffff;">',
            '<div style="margin-bottom:5px;font-size:10px;font-weight:bold;letter-spacing:1px;color:#808080;">CURRENT STATUS</div>',
            '<div style="font-size:15px;font-weight:bold;color:#1976d2;">SHIPPED</div>',
            '</div>',
            '<div style="padding-top:14px;border-top:1px solid #dbdbdb;font-size:11px;color:#8a8a8a;">Thank you for choosing R&amp;M Trucking.</div>',
            '</div>',
            '</div>',
        ].join(''),
    },
    DISCARDED: {
        subject: (receiptNumber) => `Warehouse Receipt #${receiptNumber} - Archived`,
        body: (receiptNumber) => [
            '<div style="width:100%;max-width:480px;margin:0 auto;border:1px solid #dbdbdb;border-top:4px solid #aa2222;border-radius:7px;background-color:#ffffff;font-family:Arial,sans-serif;color:#000000de;">',
            '<div style="padding:14px 22px;border-bottom:1px solid #dbdbdb;border-radius:6px 6px 0 0;background-color:#aa2222;text-align:center;font-size:11px;font-weight:bold;letter-spacing:1px;color:#ffffff;">R&amp;M TRUCKING &nbsp;|&nbsp; WAREHOUSE UPDATE</div>',
            '<div style="padding:26px 22px;text-align:center;">',
            '<div style="margin-bottom:8px;font-size:22px;font-weight:bold;color:#111111;">Receipt archived</div>',
            '<div style="margin-bottom:20px;font-size:14px;line-height:1.5;color:#808080;">This receipt has been archived. Contact our team if you have questions.</div>',
            '<div style="margin-bottom:18px;padding:17px 12px;border:1px solid #dbdbdb;border-radius:6px;background-color:#f5f5f5;">',
            '<div style="margin-bottom:7px;font-size:10px;font-weight:bold;letter-spacing:1px;color:#8a8a8a;">RECEIPT NUMBER</div>',
            `<div style="font-size:26px;font-weight:bold;color:#1976d2;">#${receiptNumber}</div>`,
            '</div>',
            '<div style="margin-bottom:18px;padding:13px;border:1px solid #e0e0e0;border-radius:6px;background-color:#e0e0e0;">',
            '<div style="margin-bottom:5px;font-size:10px;font-weight:bold;letter-spacing:1px;color:#808080;">CURRENT STATUS</div>',
            '<div style="font-size:15px;font-weight:bold;color:#111111;">ARCHIVED</div>',
            '</div>',
            '<div style="padding-top:14px;border-top:1px solid #dbdbdb;font-size:11px;color:#8a8a8a;">R&amp;M Trucking Warehouse</div>',
            '</div>',
            '</div>',
        ].join(''),
    },
    REJECTED: {
        subject: (receiptNumber) => `Warehouse Receipt #${receiptNumber} - Rejected`,
        body: (receiptNumber, message) => [
            '<div style="width:100%;max-width:480px;margin:0 auto;border:1px solid #dbdbdb;border-top:4px solid #aa2222;border-radius:7px;background-color:#ffffff;font-family:Arial,sans-serif;color:#000000de;">',
            '<div style="padding:14px 22px;border-bottom:1px solid #dbdbdb;border-radius:6px 6px 0 0;background-color:#aa2222;text-align:center;font-size:11px;font-weight:bold;letter-spacing:1px;color:#ffffff;">R&amp;M TRUCKING &nbsp;|&nbsp; ACTION REQUIRED</div>',
            '<div style="padding:26px 22px;text-align:center;">',
            '<div style="margin-bottom:8px;font-size:22px;font-weight:bold;color:#111111;">Receipt needs attention</div>',
            '<div style="margin-bottom:20px;font-size:14px;line-height:1.5;color:#808080;">This receipt could not be accepted. Review the details below or contact our team.</div>',
            '<div style="margin-bottom:18px;padding:17px 12px;border:1px solid #dbdbdb;border-radius:6px;background-color:#f5f5f5;">',
            '<div style="margin-bottom:7px;font-size:10px;font-weight:bold;letter-spacing:1px;color:#8a8a8a;">RECEIPT NUMBER</div>',
            `<div style="font-size:26px;font-weight:bold;color:#1976d2;">#${receiptNumber}</div>`,
            '</div>',
            '<div style="margin-bottom:18px;padding:13px;border:1px solid #aa2222;border-radius:6px;background-color:#ffdde2;">',
            '<div style="margin-bottom:5px;font-size:10px;font-weight:bold;letter-spacing:1px;color:#aa2222;">CURRENT STATUS</div>',
            '<div style="font-size:15px;font-weight:bold;color:#aa2222;">REJECTED</div>',
            '</div>',
            '<div style="margin-bottom:18px;padding:13px;border:1px solid #dbdbdb;border-radius:6px;background-color:#ffffff;text-align:left;">',
            '<div style="margin-bottom:6px;font-size:10px;font-weight:bold;letter-spacing:1px;color:#8a8a8a;">REJECTION DETAILS</div>',
            `<div style="font-size:13px;line-height:1.5;color:#000000de;">${message ? escapeHtml(message).replace(/\r?\n/g, '<br>') : 'Please contact our team for assistance.'}</div>`,
            '</div>',
            '<div style="padding-top:14px;border-top:1px solid #dbdbdb;font-size:11px;color:#8a8a8a;">R&amp;M Trucking Support</div>',
            '</div>',
            '</div>',
        ].join(''),
    },
    ACCEPTED: {
        subject: (receiptNumber) => `Warehouse Receipt #${receiptNumber} - Accepted`,
        body: (receiptNumber) => [
            '<div style="width:100%;max-width:480px;margin:0 auto;border:1px solid #dbdbdb;border-top:4px solid #aa2222;border-radius:7px;background-color:#ffffff;font-family:Arial,sans-serif;color:#000000de;">',
            '<div style="padding:14px 22px;border-bottom:1px solid #dbdbdb;border-radius:6px 6px 0 0;background-color:#aa2222;text-align:center;font-size:11px;font-weight:bold;letter-spacing:1px;color:#ffffff;">R&amp;M TRUCKING &nbsp;|&nbsp; WAREHOUSE UPDATE</div>',
            '<div style="padding:26px 22px;text-align:center;">',
            '<div style="margin-bottom:8px;font-size:22px;font-weight:bold;color:#111111;">Receipt accepted</div>',
            '<div style="margin-bottom:20px;font-size:14px;line-height:1.5;color:#808080;">Your receipt has been accepted. Thank you for your business.</div>',
            '<div style="margin-bottom:18px;padding:17px 12px;border:1px solid #dbdbdb;border-radius:6px;background-color:#f5f5f5;">',
            '<div style="margin-bottom:7px;font-size:10px;font-weight:bold;letter-spacing:1px;color:#8a8a8a;">RECEIPT NUMBER</div>',
            `<div style="font-size:26px;font-weight:bold;color:#1976d2;">#${receiptNumber}</div>`,
            '</div>',
            '<div style="margin-bottom:18px;padding:13px;border:1px solid #54ad72;border-radius:6px;background-color:#eef6ef;">',
            '<div style="margin-bottom:5px;font-size:10px;font-weight:bold;letter-spacing:1px;color:#1f7a3a;">CURRENT STATUS</div>',
            '<div style="font-size:15px;font-weight:bold;color:#1f7a3a;">ACCEPTED</div>',
            '</div>',
            '<div style="padding-top:14px;border-top:1px solid #dbdbdb;font-size:11px;color:#8a8a8a;">R&amp;M Trucking Warehouse</div>',
            '</div>',
            '</div>',
        ].join(''),
    },
    PREPARED: {
        subject: (receiptNumber) => `Warehouse Receipt #${receiptNumber} - Prepared`,
        body: (receiptNumber) => [
            '<div style="width:100%;max-width:480px;margin:0 auto;border:1px solid #dbdbdb;border-top:4px solid #aa2222;border-radius:7px;background-color:#ffffff;font-family:Arial,sans-serif;color:#000000de;">',
            '<div style="padding:14px 22px;border-bottom:1px solid #dbdbdb;border-radius:6px 6px 0 0;background-color:#aa2222;text-align:center;font-size:11px;font-weight:bold;letter-spacing:1px;color:#ffffff;">R&amp;M TRUCKING &nbsp;|&nbsp; WAREHOUSE UPDATE</div>',
            '<div style="padding:26px 22px;text-align:center;">',
            '<div style="margin-bottom:8px;font-size:22px;font-weight:bold;color:#111111;">Your receipt is prepared</div>',
            '<div style="margin-bottom:20px;font-size:14px;line-height:1.5;color:#808080;">Your receipt is ready for the next steps.</div>',
            '<div style="margin-bottom:18px;padding:17px 12px;border:1px solid #dbdbdb;border-radius:6px;background-color:#f5f5f5;">',
            '<div style="margin-bottom:7px;font-size:10px;font-weight:bold;letter-spacing:1px;color:#8a8a8a;">RECEIPT NUMBER</div>',
            `<div style="font-size:26px;font-weight:bold;color:#1976d2;">#${receiptNumber}</div>`,
            '</div>',
            '<div style="margin-bottom:18px;padding:13px;border:1px solid #e5ae00;border-radius:6px;background-color:#ffffff;">',
            '<div style="margin-bottom:5px;font-size:10px;font-weight:bold;letter-spacing:1px;color:#8a8a8a;">CURRENT STATUS</div>',
            '<div style="font-size:15px;font-weight:bold;color:#e5ae00;">PREPARED</div>',
            '</div>',
            '<div style="padding-top:14px;border-top:1px solid #dbdbdb;font-size:11px;color:#8a8a8a;">Thank you for choosing R&amp;M Trucking.</div>',
            '</div>',
            '</div>',
        ].join(''),
    },
    SCANNED: {
        subject: (receiptNumber) => `Warehouse Receipt #${receiptNumber} - Scanned`,
        body: (receiptNumber) => [
            '<div style="width:100%;max-width:480px;margin:0 auto;border:1px solid #dbdbdb;border-top:4px solid #aa2222;border-radius:7px;background-color:#ffffff;font-family:Arial,sans-serif;color:#000000de;">',
            '<div style="padding:14px 22px;border-bottom:1px solid #dbdbdb;border-radius:6px 6px 0 0;background-color:#aa2222;text-align:center;font-size:11px;font-weight:bold;letter-spacing:1px;color:#ffffff;">R&amp;M TRUCKING &nbsp;|&nbsp; WAREHOUSE UPDATE</div>',
            '<div style="padding:26px 22px;text-align:center;">',
            '<div style="margin-bottom:8px;font-size:22px;font-weight:bold;color:#111111;">Receipt scan complete</div>',
            '<div style="margin-bottom:20px;font-size:14px;line-height:1.5;color:#808080;">Your receipt has been scanned and added to our system.</div>',
            '<div style="margin-bottom:18px;padding:17px 12px;border:1px solid #dbdbdb;border-radius:6px;background-color:#f5f5f5;">',
            '<div style="margin-bottom:7px;font-size:10px;font-weight:bold;letter-spacing:1px;color:#8a8a8a;">RECEIPT NUMBER</div>',
            `<div style="font-size:26px;font-weight:bold;color:#1976d2;">#${receiptNumber}</div>`,
            '</div>',
            '<div style="margin-bottom:18px;padding:13px;border:1px solid #1976d2;border-radius:6px;background-color:#ffffff;">',
            '<div style="margin-bottom:5px;font-size:10px;font-weight:bold;letter-spacing:1px;color:#808080;">CURRENT STATUS</div>',
            '<div style="font-size:15px;font-weight:bold;color:#1976d2;">SCANNED</div>',
            '</div>',
            '<div style="padding-top:14px;border-top:1px solid #dbdbdb;font-size:11px;color:#8a8a8a;">R&amp;M Trucking Warehouse</div>',
            '</div>',
            '</div>',
        ].join(''),
    },
};

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function renderTextContentAsHtml(text: string): string {
    return text
        .split(/\n{2,}/)
        .map((paragraph) => escapeHtml(paragraph).replace(/\n/g, '<br>'))
        .join('<br><br>');
}

export function renderHtmlEmail(title: string, contentHtml: string): string {
    return `<b style="font-family:Arial,sans-serif;font-size:12px;color:#087f72;">R&amp;M TRUCKING</b><br><br><b style="font-family:Arial,sans-serif;font-size:22px;color:#173f35;">${escapeHtml(title)}</b><br><b style="font-family:Arial,sans-serif;font-size:12px;color:#b96b20;">CUSTOMER NOTIFICATION</b><br><br><b style="color:#d28a3b;">--------------------------------------------------</b><br><br>${contentHtml}<br><br><b style="font-family:Arial,sans-serif;font-size:13px;color:#173f35;">Thank you for choosing R&amp;M Trucking.</b><br><b style="font-family:Arial,sans-serif;font-size:11px;color:#68756f;">This is an automated notification.</b>`;
}

function renderTextEmail(title: string, text: string): string {
    return renderHtmlEmail(title, renderTextContentAsHtml(text));
}

function renderCustomEmailBody(title: string, body: string): string {
    const bodyMatch = body.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
    if (bodyMatch) return bodyMatch[1].trim();

    const snippet = body
        .replace(/^\s*<!doctype[^>]*>/i, '')
        .replace(/<head\b[^>]*>[\s\S]*?<\/head>/i, '')
        .replace(/<\/?(?:html|body)\b[^>]*>/gi, '')
        .trim();

    if (/<[a-z][\s\S]*>/i.test(snippet)) return snippet;
    return renderTextEmail(title, body);
}

export function generateEmailTemplate(
    receiptNumber: number | bigint,
    status?: ReceiptStatusType,
    message?: string,
    subjectOverride?: string,
    bodyOverride?: string,
): EmailTemplateResult {
    const numericReceiptNumber = typeof receiptNumber === 'bigint' ? Number(receiptNumber) : receiptNumber;
    const statusTemplate = status ? STATUS_EMAIL_TEMPLATES[status] : undefined;
    const defaultSubject = statusTemplate
        ? statusTemplate.subject(numericReceiptNumber)
        : `Warehouse Receipt #${numericReceiptNumber} Update`;
    const subject = subjectOverride || defaultSubject;
    const body = statusTemplate
        ? statusTemplate.body(numericReceiptNumber, message)
        : renderTextEmail(subject, `Dear Customer,\n\nYour Warehouse Receipt #${numericReceiptNumber} has been updated.\n\nThank you.`);

    return {
        subject,
        body: bodyOverride
            ? renderCustomEmailBody(subject, bodyOverride)
            : body,
    };
}

export function generatePasswordResetEmailTemplate(otp: string, expiryMinutes: number): EmailTemplateResult {
    const subject = 'Password reset code';

    return {
        subject,
        body: [
            '<div style="width:100%;max-width:480px;margin:0 auto;box-sizing:border-box;border:1px solid #dbdbdb;border-top:4px solid #aa2222;border-radius:7px;background-color:#ffffff;font-family:Arial,sans-serif;color:#000000de;">',
            '<div style="padding:14px 22px;border-bottom:1px solid #dbdbdb;border-radius:6px 6px 0 0;background-color:#aa2222;text-align:center;font-size:11px;font-weight:bold;letter-spacing:1px;color:#ffffff;">R&amp;M TRUCKING &nbsp;|&nbsp; ACCOUNT SECURITY</div>',
            '<div style="padding:28px 24px 24px;text-align:center;">',
            '<div style="margin-bottom:10px;font-size:24px;font-weight:bold;color:#111111;">Verify your password reset</div>',
            '<div style="margin-bottom:24px;font-size:14px;line-height:1.6;color:#808080;">We received a request to reset your password.<br>Enter the one-time code below to continue.</div>',
            '<div style="margin-bottom:20px;padding:20px 14px;border:1px solid #54ad72;border-radius:7px;background-color:#eef6ef;">',
            '<div style="margin-bottom:10px;font-size:10px;font-weight:bold;letter-spacing:1px;color:#1f7a3a;">YOUR VERIFICATION CODE</div>',
            `<div style="font-size:32px;font-weight:bold;letter-spacing:7px;color:#1f7a3a;white-space:nowrap;user-select:all;-webkit-user-select:all;">${escapeHtml(otp)}</div>`,
            '</div>',
            `<div style="display:inline-block;margin-bottom:20px;padding:8px 14px;border:1px solid #dbdbdb;border-radius:16px;background-color:#ffffff;font-size:12px;color:#000000de;">Code expires in <b style="color:#1976d2;">${expiryMinutes} minutes</b></div>`,
            '<div style="margin-bottom:20px;padding:13px 14px;border:1px solid #ffdde2;border-radius:6px;background-color:#ffdde2;font-size:12px;line-height:1.5;color:#aa2222;"><b>Security note</b><br>If you did not request this reset, disregard this email. Never share your code.</div>',
            '<div style="padding-top:16px;border-top:1px solid #dbdbdb;font-size:11px;line-height:1.5;color:#8a8a8a;">R&amp;M Trucking Account Security</div>',
            '</div>',
            '</div>',
        ].join(''),
    };
}