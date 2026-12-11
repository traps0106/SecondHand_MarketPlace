// Creates the root administrator: the one admin account that exists before
// anyone can be invited. Run it once, on a machine that can reach the
// database, with the production environment variables loaded:
//
//   npm run create-root-admin              create the root administrator
//   npm run create-root-admin -- --reset-mfa   replace a lost authenticator
//
// It asks for everything at the terminal (the password is not echoed), so no
// credential is ever written to .env, shell history or the repository. The
// account is only created after a correct code from the authenticator app.
// It refuses to run if a root administrator already exists; a unique index
// in MongoDB enforces the same rule.
import { createInterface } from "node:readline";
import dotenv from "dotenv";
import QRCode from "qrcode";
import { getMfaEncryptionKey } from "../config/auth.js";
import { connectDB, getClient } from "../config/db.js";
import { AUDIT_ACTIONS, ensureAuditLogIndexes, recordAudit } from "../repositories/auditLogs.js";
import {
    createAdminAccount,
    ensureUserIndexes,
    findRootAdmin,
    findUserByEmail,
    replaceMfaSecret,
} from "../repositories/users.js";
import { hashPassword, validateAdminPassword, verifyPassword } from "../utils/auth.js";
import { seal } from "../utils/secretBox.js";
import { buildEnrollment, generateTotpSecret, verifyTotp } from "../utils/totp.js";

dotenv.config({ quiet: true });

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const resetMfa = process.argv.includes("--reset-mfa");

// ---- terminal input ----
// Lines are read through one iterator so piped input (used by the tests) is
// never lost between questions. On a real terminal, hidden answers are not echoed.
const interactive = process.stdin.isTTY;
const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: interactive });
let muted = false;
rl._writeToOutput = (text) => {
    if (!muted) rl.output.write(text);
};
const lines = rl[Symbol.asyncIterator]();

async function ask(question, { hidden = false } = {}) {
    process.stdout.write(question);
    muted = hidden && interactive;
    const { value, done } = await lines.next();
    muted = false;
    if (hidden && interactive) process.stdout.write("\n");
    if (done) throw new Error("Input ended before all questions were answered");
    return value.trim();
}

// Stops the script: caught at the bottom, which prints it and exits with code 1.
function fail(message) {
    throw new Error(message);
}

async function finish(code) {
    rl.close();
    await getClient().close().catch(() => {});
    process.exit(code);
}

// Shows the QR code and asks for a code until one is right (3 tries).
// Returns the TOTP step of the accepted code.
async function enrollAuthenticator(email, secret) {
    const { otpauthUrl, manualKey } = await buildEnrollment(email, secret);
    console.log("\nScan this QR code with your authenticator app (Google Authenticator, Microsoft Authenticator, 1Password...):\n");
    console.log(await QRCode.toString(otpauthUrl, { type: "terminal", small: true }));
    console.log(`Or enter this key by hand: ${manualKey}`);
    console.log(`Setup key (machine-readable): ${secret}\n`);

    for (let attempt = 1; attempt <= 3; attempt++) {
        const step = verifyTotp(await ask("Enter the 6-digit code shown in the app: "), secret);
        if (step !== null) return step;
        console.log(attempt < 3 ? "  That code is incorrect. Try the current code." : "");
    }
    fail("Too many incorrect codes. Nothing was saved; run the script again.");
}

async function createRoot() {
    const existing = await findRootAdmin();
    if (existing) {
        return fail(
            `A root administrator already exists (${existing.email}). There can only be one.\n` +
                `  To replace its authenticator app, run: npm run create-root-admin -- --reset-mfa`
        );
    }

    console.log("Create the root administrator\n");
    const email = (await ask("Email: ")).toLowerCase();
    if (!EMAIL_PATTERN.test(email) || email.length > 254) return fail("That is not a valid email address.");
    if (await findUserByEmail(email)) {
        return fail("An account with that email already exists. Use a separate email for the root administrator.");
    }

    const name = (await ask("Name [Root Administrator]: ")) || "Root Administrator";
    if (name.length > 100) return fail("The name must be at most 100 characters.");

    const password = await ask("Password (12+ characters, not shown): ", { hidden: true });
    const passwordError = validateAdminPassword(password);
    if (passwordError) return fail(passwordError);
    if ((await ask("Repeat the password: ", { hidden: true })) !== password) return fail("The passwords do not match.");

    const secret = generateTotpSecret();
    const step = await enrollAuthenticator(email, secret);

    let admin;
    try {
        admin = await createAdminAccount({
            name,
            email,
            passwordHash: await hashPassword(password),
            mfaSecret: seal(secret),
            lastStep: step,
            isRoot: true,
        });
    } catch (error) {
        if (error?.code === 11000) return fail("A root administrator or an account with that email already exists.");
        throw error;
    }
    await recordAudit({
        action: AUDIT_ACTIONS.ROOT_CREATED,
        actor: admin,
        target: { type: "user", id: admin.id, label: admin.email },
        details: { via: "create-root-admin script" },
    });
    console.log(`\n✓ Root administrator created: ${admin.email} (id ${admin.id})`);
    console.log("  Sign in on the website with this email, your password and a code from the app.");
}

async function resetRootMfa() {
    const root = await findRootAdmin();
    if (!root) return fail("There is no root administrator yet. Run: npm run create-root-admin");

    console.log(`Replace the authenticator app of the root administrator (${root.email})\n`);
    const password = await ask("Root administrator password (not shown): ", { hidden: true });
    if (!(await verifyPassword(password, root.passwordHash))) return fail("Incorrect password. Nothing was changed.");

    const secret = generateTotpSecret();
    const step = await enrollAuthenticator(root.email, secret);
    await replaceMfaSecret(root._id, seal(secret), step);
    await recordAudit({
        action: AUDIT_ACTIONS.ROOT_MFA_RESET,
        actor: root,
        target: { type: "user", id: root._id.toString(), label: root.email },
        details: { via: "create-root-admin script" },
    });
    console.log("\n✓ Authenticator replaced. Codes from the old app no longer work.");
}

try {
    getMfaEncryptionKey(); // fail before asking anything when the key is missing
    await connectDB();
    await ensureUserIndexes();
    await ensureAuditLogIndexes();
    await (resetMfa ? resetRootMfa() : createRoot());
    await finish(0);
} catch (error) {
    console.error(`\n✖ ${error.message}`);
    await finish(1);
}
