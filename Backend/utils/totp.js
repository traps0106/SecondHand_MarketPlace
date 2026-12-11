import { authenticator } from "otplib";
import QRCode from "qrcode";
import { getMfaIssuer } from "../config/auth.js";

// Time-based one-time passwords (RFC 6238): 6 digits, 30-second steps, SHA-1,
// which is what Google Authenticator, Microsoft Authenticator, Authy and
// password managers expect. One step either side is accepted for clock drift.
authenticator.options = { digits: 6, step: 30, window: 1 };

const STEP_SECONDS = 30;

export const generateTotpSecret = () => authenticator.generateSecret(20); // 160-bit, base32

// Everything an enrolment screen needs: the otpauth:// URI, a QR code of it,
// and the key grouped in fours for typing in by hand.
export async function buildEnrollment(email, secret) {
    const otpauthUrl = authenticator.keyuri(email, getMfaIssuer(), secret);
    return {
        otpauthUrl,
        qrDataUrl: await QRCode.toDataURL(otpauthUrl, { margin: 1, width: 220 }),
        manualKey: secret.match(/.{1,4}/g).join(" "),
    };
}

export const normalizeCode = (code) => (typeof code === "string" ? code.replace(/\s+/g, "") : "");

// Returns the time step the code belongs to (used to refuse replays), or null
// when the code is wrong. The comparison inside otplib is constant-time.
export function verifyTotp(code, secret) {
    const token = normalizeCode(code);
    if (!/^\d{6}$/.test(token) || !secret) return null;
    const delta = authenticator.checkDelta(token, secret);
    if (delta === null) return null;
    return Math.floor(Date.now() / 1000 / STEP_SECONDS) + delta;
}
