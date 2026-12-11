import bcrypt from "bcryptjs";
import { createHash, createHmac } from "node:crypto";
import jwt from "jsonwebtoken";
import {
    ADMIN_PASSWORD_MIN_LENGTH,
    BCRYPT_ROUNDS,
    JWT_ISSUER,
    MFA_CHALLENGE_TTL,
    PASSWORD_MAX_LENGTH,
    PASSWORD_MIN_LENGTH,
    getJwtExpiresIn,
    getJwtSecret,
} from "../config/auth.js";

// bcrypt silently ignores everything after 72 bytes. To accept long passphrases
// and any Unicode (whose characters take several bytes each), the password is
// NFKC-normalised and SHA-256 hashed to a fixed-size string before bcrypt.
const prehash = (password) => createHash("sha256").update(password.normalize("NFKC")).digest("base64");

export const hashPassword = (password) => bcrypt.hash(prehash(password), BCRYPT_ROUNDS);

// Compared against when the account does not exist, so response time does not
// reveal which emails are registered.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", BCRYPT_ROUNDS);

export async function verifyPassword(password, hash) {
    // Legacy seed rows hold placeholders such as "MOCK_HASH_001"; those never match.
    const isBcrypt = typeof hash === "string" && hash.startsWith("$2");
    const target = isBcrypt ? hash : DUMMY_HASH;
    if (await bcrypt.compare(prehash(password), target)) return isBcrypt;

    // Hashes written before pre-hashing was added used the raw password (<= 72 bytes).
    // (Also run for unknown accounts, against the dummy hash, to keep timing equal.)
    if (Buffer.byteLength(password) <= 72 && (await bcrypt.compare(password, target))) return isBcrypt;
    return false;
}

// The token carries only the user id and how the user proved who they are
// ("amr": ["pwd"], or ["pwd", "otp"] after an authenticator code). Role and
// status are read from the database on every request, so promotions,
// demotions and suspensions apply immediately and a token can never grant
// more than the account has.
export function signToken(userId, { amr = ["pwd"], expiresIn = getJwtExpiresIn() } = {}) {
    return jwt.sign({ amr }, getJwtSecret(), {
        subject: userId.toString(),
        issuer: JWT_ISSUER,
        expiresIn,
        algorithm: "HS256",
    });
}

// Returns the payload, or null for any invalid, expired or tampered token.
export function verifyToken(token) {
    try {
        return jwt.verify(token, getJwtSecret(), { issuer: JWT_ISSUER, algorithms: ["HS256"] });
    } catch {
        return null;
    }
}

// The "password accepted, now enter your code" token. It is signed with a key
// derived for this purpose only, so it can never be used as a sign-in token
// (and a sign-in token can never be used here).
const mfaChallengeKey = () => createHmac("sha256", getJwtSecret()).update("mfa-challenge").digest();

export const signMfaChallenge = (userId) =>
    jwt.sign({}, mfaChallengeKey(), {
        subject: userId.toString(),
        issuer: JWT_ISSUER,
        audience: "mfa-challenge",
        expiresIn: MFA_CHALLENGE_TTL,
        algorithm: "HS256",
    });

export function verifyMfaChallenge(token) {
    try {
        return jwt.verify(token, mfaChallengeKey(), {
            issuer: JWT_ISSUER,
            audience: "mfa-challenge",
            algorithms: ["HS256"],
        });
    } catch {
        return null;
    }
}

// Returns an error message, or null when the password is acceptable.
// Follows current NIST guidance: a minimum length and a generous maximum, and
// no composition rules. Every character is allowed (printable ASCII, spaces,
// Unicode), so a long passphrase of ordinary words is fine.
export function validatePassword(password) {
    if (typeof password !== "string" || !password) return "Password is required";
    if ([...password].length < PASSWORD_MIN_LENGTH) return `Use at least ${PASSWORD_MIN_LENGTH} characters`;
    if ([...password].length > PASSWORD_MAX_LENGTH) return `Use at most ${PASSWORD_MAX_LENGTH} characters`;
    return null;
}

// Administrator passwords need more length; everything else is the same policy.
export function validateAdminPassword(password) {
    const error = validatePassword(password);
    if (error) return error;
    if ([...password].length < ADMIN_PASSWORD_MIN_LENGTH) return `Administrator passwords need at least ${ADMIN_PASSWORD_MIN_LENGTH} characters`;
    return null;
}
