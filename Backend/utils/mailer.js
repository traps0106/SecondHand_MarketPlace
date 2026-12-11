import nodemailer from "nodemailer";

// Sends the app's emails (password resets, administrator invitations).
//
// With SMTP_HOST set (see .env.example) a real email is sent. Without it the
// link is only written to the server log, which is enough for local
// development. In production use a transactional email provider (Resend,
// Postmark, SendGrid, Brevo, Amazon SES) on your own domain with SPF, DKIM and
// DMARC set up, so these emails are not filtered as spam.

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

const clientOrigin = () => process.env.CLIENT_ORIGIN || "http://localhost:5173";

// Returns true when the email was handed to the mail server.
async function deliver({ to, subject, text, logLabel, link }) {
    const mail = getTransport();
    if (!mail) {
        console.log(`[mail] SMTP is not configured, so no email was sent. ${logLabel} for ${to}: ${link}`);
        return false;
    }
    try {
        await mail.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, text });
        console.log(`[mail] ${logLabel} email sent to ${to}`);
        return true;
    } catch (err) {
        console.error(`[mail] Could not send the ${logLabel.toLowerCase()} email:`, err.message);
        return false;
    }
}

export async function sendPasswordResetEmail(email, link) {
    // Never let a mail failure reveal whether the account exists: the caller
    // answers the same way whatever happens here.
    await deliver({
        to: email,
        subject: "Reset your Parts Market password",
        text:
            `Someone asked to reset the password for this account.\n\n` +
            `Open this link to choose a new password (it works once and expires in 30 minutes):\n${link}\n\n` +
            `If this wasn't you, ignore this email. Your password stays the same.`,
        logLabel: "Reset link",
        link,
    });
}

export function buildResetLink(token) {
    return `${clientOrigin()}/forgot-password?token=${encodeURIComponent(token)}`;
}

export const sendAdminInviteEmail = (email, link, invitedByName) =>
    deliver({
        to: email,
        subject: "You're invited to be a Parts Market administrator",
        text:
            `${invitedByName} invited you to become an administrator of Parts Market.\n\n` +
            `Open this link to set up your account (it works once and expires in 48 hours):\n${link}\n\n` +
            `You will need an authenticator app on your phone, such as Google Authenticator, ` +
            `Microsoft Authenticator or 1Password.\n\n` +
            `If you weren't expecting this, ignore this email and no account will be created.`,
        logLabel: "Admin invite link",
        link,
    });

// The token goes after "#", which browsers never send to servers, so it does
// not end up in web server or proxy logs.
export function buildInviteLink(token) {
    return `${clientOrigin()}/accept-invite#token=${encodeURIComponent(token)}`;
}
