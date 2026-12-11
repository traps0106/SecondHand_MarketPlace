// Authentication settings. Secrets come from the environment only.

export const ROLES = Object.freeze({ USER: "user", ADMIN: "admin" });
export const ACCOUNT_TYPES = Object.freeze({ BUYER: "buyer", SELLER: "seller" });
export const USER_STATUS = Object.freeze({ ACTIVE: "active", SUSPENDED: "suspended" });

export const BCRYPT_ROUNDS = Number(process.env.BCRYPT_ROUNDS) || 12;
export const JWT_ISSUER = "secondhand-marketplace";

// Read lazily so dotenv has loaded; a missing secret fails loudly at startup.
export function getJwtSecret() {
    const secret = process.env.JWT_SECRET;
    if (!secret || secret.length < 32) {
        throw new Error("JWT_SECRET must be set to a random string of at least 32 characters");
    }
    return secret;
}

export const getJwtExpiresIn = () => process.env.JWT_EXPIRES_IN || "1h";

// Password policy: length only, no composition rules (NIST SP 800-63B).
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

// Password reset links are single-use and short-lived.
export const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;
export const RESET_REQUEST_COOLDOWN_MS = 60 * 1000;

// ---- Administrators ----
// Admins sign in with a password plus a TOTP code from an authenticator app,
// get shorter sessions, and need longer passwords than normal users.
export const getAdminJwtExpiresIn = () => process.env.ADMIN_JWT_EXPIRES_IN || "15m";
export const ADMIN_PASSWORD_MIN_LENGTH = 12;

// Shown as the account name in authenticator apps.
export const getMfaIssuer = () => process.env.MFA_ISSUER || "Parts Market";

// The short-lived token that links the password step to the code step.
export const MFA_CHALLENGE_TTL = "5m";
// Wrong codes in a row before an admin's sign-in is paused.
export const MFA_MAX_FAILED_ATTEMPTS = 5;
export const MFA_LOCK_MS = 15 * 60 * 1000;

// Admin invitations: single-use links that expire, locked after too many wrong codes.
export const INVITE_TTL_MS = 48 * 60 * 60 * 1000;
export const INVITE_MAX_OTP_ATTEMPTS = 5;

// 32-byte key that encrypts TOTP secrets at rest (AES-256-GCM).
// A database leak alone then does not hand out working authenticator secrets.
export function getMfaEncryptionKey() {
    const raw = process.env.MFA_ENCRYPTION_KEY ?? "";
    const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
    if (key.length !== 32) {
        throw new Error("MFA_ENCRYPTION_KEY must be 32 random bytes, as 64 hex characters or base64");
    }
    return key;
}
