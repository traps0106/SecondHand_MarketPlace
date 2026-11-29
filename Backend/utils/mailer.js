import nodemailer from "nodemailer";

// Delivers the password reset link.
//
// With SMTP_HOST set (see .env.example) a real email is sent. Without it the
// link is only written to the server log, which is enough for local development.

let transport;
function getTransport() {
    if (!process.env.SMTP_HOST) return null;
    transport ??= nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT) || 587,
        secure: Number(process.env.SMTP_PORT) === 465,
        auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
    return transport;
}

export async function sendPasswordResetEmail(email, link) {
    const mail = getTransport();
    if (!mail) {
        console.log(`[mail] SMTP is not configured, so no email was sent. Reset link for ${email}: ${link}`);
        return;
    }

    try {
        await mail.sendMail({
            from: process.env.MAIL_FROM || process.env.SMTP_USER,
            to: email,
            subject: "Reset your Parts Market password",
            text:
                `Someone asked to reset the password for this account.\n\n` +
                `Open this link to choose a new password (it works once and expires in 30 minutes):\n${link}\n\n` +
                `If this wasn't you, ignore this email. Your password stays the same.`,
        });
        console.log(`[mail] Password reset email sent to ${email}`);
    } catch (err) {
        // Never let a mail failure reveal whether the account exists: log it and carry on.
        console.error("[mail] Could not send the reset email:", err.message);
    }
}

export function buildResetLink(token) {
    const origin = process.env.CLIENT_ORIGIN || "http://localhost:5173";
    return `${origin}/forgot-password?token=${encodeURIComponent(token)}`;
}
