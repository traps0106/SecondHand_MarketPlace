import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { getMfaEncryptionKey } from "../config/auth.js";

// Authenticated encryption (AES-256-GCM) for small secrets stored in MongoDB,
// such as TOTP keys. Format: "v1.<iv>.<tag>.<ciphertext>", each part base64url.

export function seal(plaintext) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", getMfaEncryptionKey(), iv);
    const data = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    return ["v1", iv, cipher.getAuthTag(), data].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
}

// Returns the plaintext, or null when the value is missing, tampered with or
// was sealed with another key.
export function open(sealed) {
    if (typeof sealed !== "string") return null;
    const [version, iv, tag, data] = sealed.split(".");
    if (version !== "v1" || !iv || !tag || !data) return null;
    try {
        const decipher = createDecipheriv("aes-256-gcm", getMfaEncryptionKey(), Buffer.from(iv, "base64url"));
        decipher.setAuthTag(Buffer.from(tag, "base64url"));
        return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
    } catch {
        return null;
    }
}
