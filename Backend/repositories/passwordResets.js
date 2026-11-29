import { createHash, randomBytes } from "node:crypto";
import { RESET_REQUEST_COOLDOWN_MS, RESET_TOKEN_TTL_MS } from "../config/auth.js";
import { getDB } from "../config/db.js";

// Password reset tokens. Only a SHA-256 hash of the token is stored, so a
// database leak does not hand out working reset links. Tokens expire and can
// be used once; issuing a new one invalidates the older ones.

const resets = () => getDB().collection("passwordResets");

const hashToken = (token) => createHash("sha256").update(token).digest("hex");

export async function ensurePasswordResetIndexes() {
    await resets().createIndex({ tokenHash: 1 }, { unique: true });
    await resets().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }); // MongoDB removes expired rows
}

// Returns the raw token to put in the emailed link, or null when this user
// asked too recently (the caller answers the same way either way).
export async function createResetToken(userId) {
    const now = Date.now();
    const recent = await resets().findOne({
        userId,
        createdAt: { $gt: new Date(now - RESET_REQUEST_COOLDOWN_MS) },
    });
    if (recent) return null;

    await resets().deleteMany({ userId });
    const token = randomBytes(32).toString("base64url");
    await resets().insertOne({
        userId,
        tokenHash: hashToken(token),
        createdAt: new Date(now),
        expiresAt: new Date(now + RESET_TOKEN_TTL_MS),
    });
    return token;
}

// Atomically consumes the token. Returns the user id, or null when the token
// is unknown, expired or already used.
export async function consumeResetToken(token) {
    const doc = await resets().findOneAndDelete({
        tokenHash: hashToken(token),
        expiresAt: { $gt: new Date() },
    });
    return doc?.userId ?? null;
}
