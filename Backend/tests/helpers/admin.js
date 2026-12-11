// Test helpers for administrator accounts. Import dynamically, after the test
// file has set its environment variables.
import { authenticator } from "otplib";
import { getDB } from "../../config/db.js";
import { createAdminAccount } from "../../repositories/users.js";
import { hashPassword } from "../../utils/auth.js";
import { seal } from "../../utils/secretBox.js";
import { generateTotpSecret } from "../../utils/totp.js";

// Inserts an administrator with an enrolled authenticator; returns it with its TOTP secret.
export async function insertAdmin({ name = "Admin", email, password, isRoot = false }) {
    const secret = generateTotpSecret();
    const user = await createAdminAccount({
        name,
        email,
        passwordHash: await hashPassword(password),
        mfaSecret: seal(secret),
        lastStep: 0,
        isRoot,
    });
    return { ...user, secret };
}

export const totp = (secret) => authenticator.generate(secret);

// Codes are single-use per 30-second step; tests that sign in several times
// within one step clear the record of used codes first.
export const forgetUsedCodes = (email) =>
    getDB().collection("users").updateOne({ email }, { $set: { "mfa.lastStep": 0 } });

// Full two-step admin sign-in; returns the session token.
export async function adminLogin(call, email, password, secret) {
    await forgetUsedCodes(email);
    const first = await call("POST", "/api/auth/login", { body: { email, password } });
    const second = await call("POST", "/api/auth/login/mfa", { body: { mfaToken: first.body.mfaToken, code: totp(secret) } });
    if (second.status !== 200) throw new Error(`admin sign-in failed: ${second.status} ${JSON.stringify(second.body)}`);
    return second.body.token;
}
