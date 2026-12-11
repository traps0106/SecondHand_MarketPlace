import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { after, before, describe, test } from "node:test";
import dotenv from "dotenv";
import jwt from "jsonwebtoken";
import { authenticator } from "otplib";

// Root administrator, two-step admin sign-in and admin invitations, against a
// throw-away "<DB_NAME>_test" database that is dropped at the end.
dotenv.config({ quiet: true });
const TEST_DB = `${process.env.DB_NAME || "marketplace"}_test`;
process.env.DB_NAME = TEST_DB;
process.env.JWT_SECRET = "test-secret-test-secret-test-secret-123456";
process.env.PAYPAL_CLIENT_ID = ""; // these tests use the simulated order flow, whatever .env says
process.env.MFA_ENCRYPTION_KEY = "0".repeat(64); // test-only key
process.env.RATE_LIMIT_DISABLED = "true";
process.env.BCRYPT_ROUNDS = "4";
process.env.ORDER_SIMULATION = "false"; // orders stay where the test puts them
process.env.INVITE_LINK_IN_RESPONSE = "true";

const { default: app } = await import("../app.js");
const { connectDB, getDB } = await import("../config/db.js");
const { ensureAdminInviteIndexes } = await import("../repositories/adminInvites.js");
const { ensureUserIndexes } = await import("../repositories/users.js");
const { ensureAuditLogIndexes } = await import("../repositories/auditLogs.js");
const { forgetUsedCodes, insertAdmin, totp } = await import("./helpers/admin.js");

const ROOT = { email: "root@example.com", password: "root-password-long-enough", name: "Root" };
const USER_PASSWORD = "correct-horse-battery";
const ADMIN_PASSWORD = "new-admin-password-123";

let server;
let base;
const state = {};

async function call(method, path, { token, body } = {}) {
    const res = await fetch(base + path, {
        method,
        headers: {
            ...(body !== undefined && { "Content-Type": "application/json" }),
            ...(token && { Authorization: `Bearer ${token}` }),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
}

// Runs the root-admin script, typing `answers` line by line. When `answerCode`
// is set, the authenticator code is computed from the key the script prints.
function runRootScript(args, answers, { answerCode = true, code } = {}) {
    return new Promise((resolve) => {
        const child = spawn("node", ["scripts/createRootAdmin.js", ...args], { env: process.env });
        let out = "";
        let secret = null;
        child.stdout.on("data", (chunk) => {
            out += chunk;
            const match = !secret && out.match(/Setup key \(machine-readable\): (\w+)/);
            if (match) {
                secret = match[1];
                if (answerCode) child.stdin.write(`${code ?? authenticator.generate(secret)}\n`);
            }
        });
        child.stderr.on("data", (chunk) => (out += chunk));
        child.on("close", (exitCode) => resolve({ exitCode, out, secret }));
        child.stdin.write(answers.map((a) => `${a}\n`).join(""));
        if (!answerCode) child.stdin.end();
    });
}

async function signInAdmin(email, password, secret) {
    await forgetUsedCodes(email);
    const first = await call("POST", "/api/auth/login", { body: { email, password } });
    assert.equal(first.status, 200);
    const second = await call("POST", "/api/auth/login/mfa", { body: { mfaToken: first.body.mfaToken, code: totp(secret) } });
    assert.equal(second.status, 200, JSON.stringify(second.body));
    return second.body.token;
}

const tokenFrom = (inviteLink) => decodeURIComponent(new URL(inviteLink).hash.replace("#token=", ""));

before(async () => {
    assert.ok(TEST_DB.endsWith("_test"));
    await connectDB();
    await getDB().dropDatabase();
    await ensureUserIndexes();
    await ensureAdminInviteIndexes();
    // Like the team database: the timestamp index already exists under its own name.
    await getDB().collection("audit_logs").createIndex({ timestamp: -1 }, { name: "audit_timestamp" });
    await ensureAuditLogIndexes(); // must not fail on that
    server = app.listen(0);
    base = `http://127.0.0.1:${server.address().port}`;

    await call("POST", "/api/auth/register", { body: { name: "Uma", email: "uma@example.com", password: USER_PASSWORD } });
    state.userToken = (await call("POST", "/api/auth/login", { body: { email: "uma@example.com", password: USER_PASSWORD } })).body.token;
});

after(async () => {
    await new Promise((resolve) => server.close(resolve));
    assert.ok(getDB().databaseName.endsWith("_test"));
    await getDB().dropDatabase();
    process.exit(0);
});

describe("root administrator script", () => {
    test("rejects a short password and mismatched passwords without creating anything", async () => {
        const short = await runRootScript([], [ROOT.email, ROOT.name, "short"], { answerCode: false });
        assert.equal(short.exitCode, 1);
        const mismatch = await runRootScript([], [ROOT.email, ROOT.name, ROOT.password, "something-else-entirely"], { answerCode: false });
        assert.equal(mismatch.exitCode, 1);
        assert.equal(await getDB().collection("users").countDocuments({ isRoot: true }), 0);
    });

    test("does not create the account when the authenticator code is wrong", async () => {
        const res = await runRootScript([], [ROOT.email, ROOT.name, ROOT.password, ROOT.password, "000000", "000000"], { code: "000000" });
        assert.equal(res.exitCode, 1);
        assert.match(res.out, /Too many incorrect codes/);
        assert.equal(await getDB().collection("users").countDocuments({ isRoot: true }), 0);
    });

    test("creates the root admin after a correct code; password and secret are not stored in the clear", async () => {
        const res = await runRootScript([], [ROOT.email, ROOT.name, ROOT.password, ROOT.password]);
        assert.equal(res.exitCode, 0, res.out);
        state.rootSecret = res.secret;

        const stored = await getDB().collection("users").findOne({ email: ROOT.email });
        assert.equal(stored.role, "admin");
        assert.equal(stored.isRoot, true);
        assert.match(stored.passwordHash, /^\$2[aby]\$/);
        assert.ok(stored.mfa.secret.startsWith("v1."));
        assert.ok(!stored.mfa.secret.includes(res.secret));
    });

    test("refuses to create a second root admin", async () => {
        const res = await runRootScript([], ["other@example.com"], { answerCode: false });
        assert.equal(res.exitCode, 1);
        assert.match(res.out, /already exists/);
        assert.equal(await getDB().collection("users").countDocuments({ isRoot: true }), 1);
        // The database refuses a second root as well.
        await assert.rejects(getDB().collection("users").insertOne({ email: "x@example.com", isRoot: true }), { code: 11000 });
    });

    test("--reset-mfa needs the root password, then replaces the authenticator", async () => {
        const wrong = await runRootScript(["--reset-mfa"], ["not-the-password"], { answerCode: false });
        assert.equal(wrong.exitCode, 1);

        const res = await runRootScript(["--reset-mfa"], [ROOT.password]);
        assert.equal(res.exitCode, 0, res.out);
        assert.notEqual(res.secret, state.rootSecret);

        // The old authenticator no longer works.
        await forgetUsedCodes(ROOT.email);
        const first = await call("POST", "/api/auth/login", { body: { email: ROOT.email, password: ROOT.password } });
        const old = await call("POST", "/api/auth/login/mfa", { body: { mfaToken: first.body.mfaToken, code: totp(state.rootSecret) } });
        assert.equal(old.status, 401);
        state.rootSecret = res.secret;
    });
});

describe("two-step administrator sign-in", () => {
    test("the password alone gives a code challenge, not a session", async () => {
        const res = await call("POST", "/api/auth/login", { body: { email: ROOT.email, password: ROOT.password } });
        assert.equal(res.status, 200);
        assert.equal(res.body.mfaRequired, true);
        assert.ok(res.body.mfaToken);
        assert.equal(res.body.token, undefined);
        // The challenge token is not a session token.
        assert.equal((await call("GET", "/api/auth/me", { token: res.body.mfaToken })).status, 401);
        state.challenge = res.body.mfaToken;
    });

    test("a correct code signs in; the same code cannot be used twice", async () => {
        await getDB().collection("users").updateOne({ email: ROOT.email }, { $set: { "mfa.failedAttempts": 0 } });
        await forgetUsedCodes(ROOT.email);
        const code = totp(state.rootSecret);
        const ok = await call("POST", "/api/auth/login/mfa", { body: { mfaToken: state.challenge, code } });
        assert.equal(ok.status, 200);
        assert.equal(ok.body.user.isRoot, true);
        assert.deepEqual(jwt.decode(ok.body.token).amr, ["pwd", "otp"]);
        state.rootToken = ok.body.token;

        const replay = await call("POST", "/api/auth/login/mfa", { body: { mfaToken: state.challenge, code } });
        assert.equal(replay.status, 401);
        assert.match(replay.body.error, /already used/);
    });

    test("expired, forged or session tokens are refused as challenges", async () => {
        const code = totp(state.rootSecret);
        for (const mfaToken of [undefined, "nope", state.rootToken]) {
            const res = await call("POST", "/api/auth/login/mfa", { body: { mfaToken, code } });
            assert.equal(res.status, 401);
        }
    });

    test("a password-only token for an admin account cannot use admin endpoints", async () => {
        const rootId = jwt.decode(state.rootToken).sub;
        const pwdOnly = jwt.sign({ amr: ["pwd"] }, process.env.JWT_SECRET, { subject: rootId, issuer: "secondhand-marketplace" });
        const res = await call("GET", "/api/admin/users", { token: pwdOnly });
        assert.equal(res.status, 401);
        assert.equal(res.body.code, "MFA_REQUIRED");
    });

    test("five wrong codes pause sign-in, even with a correct code afterwards", async () => {
        const temp = await insertAdmin({ email: "temp-admin@example.com", password: ADMIN_PASSWORD });
        const challenge = (await call("POST", "/api/auth/login", { body: { email: temp.email, password: ADMIN_PASSWORD } })).body.mfaToken;
        for (let i = 0; i < 5; i++) {
            assert.equal((await call("POST", "/api/auth/login/mfa", { body: { mfaToken: challenge, code: "000000" } })).status, 401);
        }
        const locked = await call("POST", "/api/auth/login/mfa", { body: { mfaToken: challenge, code: totp(temp.secret) } });
        assert.equal(locked.status, 429);
        await getDB().collection("users").deleteOne({ email: temp.email });
    });

    test("an admin without an authenticator cannot sign in", async () => {
        await getDB().collection("users").insertOne({
            name: "Legacy admin",
            email: "legacy-admin@example.com",
            passwordHash: (await getDB().collection("users").findOne({ email: ROOT.email })).passwordHash,
            role: "admin",
            status: "active",
            createdAt: new Date(),
        });
        const res = await call("POST", "/api/auth/login", { body: { email: "legacy-admin@example.com", password: ROOT.password } });
        assert.equal(res.status, 403);
        assert.equal(res.body.code, "MFA_NOT_ENROLLED");
        await getDB().collection("users").deleteOne({ email: "legacy-admin@example.com" });
    });

    test("normal users still sign in with just a password", async () => {
        const res = await call("POST", "/api/auth/login", { body: { email: "uma@example.com", password: USER_PASSWORD } });
        assert.equal(res.status, 200);
        assert.ok(res.body.token);
        assert.equal(res.body.mfaRequired, undefined);
    });
});

describe("admin invitations", () => {
    test("only the root administrator can invite", async () => {
        assert.equal((await call("POST", "/api/admin/invites", { body: { email: "a@example.com" } })).status, 401);
        assert.equal((await call("POST", "/api/admin/invites", { token: state.userToken, body: { email: "a@example.com" } })).status, 403);

        const other = await insertAdmin({ email: "other-admin@example.com", password: ADMIN_PASSWORD });
        state.otherAdmin = other;
        state.otherAdminToken = await signInAdmin(other.email, ADMIN_PASSWORD, other.secret);
        const res = await call("POST", "/api/admin/invites", { token: state.otherAdminToken, body: { email: "a@example.com" } });
        assert.equal(res.status, 403);
        assert.equal((await call("GET", "/api/admin/invites", { token: state.otherAdminToken })).status, 403);
    });

    test("validates the email and refuses addresses that already have an account", async () => {
        assert.equal((await call("POST", "/api/admin/invites", { token: state.rootToken, body: { email: "nope" } })).status, 400);
        assert.equal((await call("POST", "/api/admin/invites", { token: state.rootToken, body: { email: { $gt: "" } } })).status, 400);
        assert.equal((await call("POST", "/api/admin/invites", { token: state.rootToken, body: { email: "UMA@example.com" } })).status, 409);
    });

    test("root sends an invitation; only a hash of the link token is stored", async () => {
        const res = await call("POST", "/api/admin/invites", { token: state.rootToken, body: { email: "New.Admin@Example.com" } });
        assert.equal(res.status, 201);
        assert.equal(res.body.invite.email, "new.admin@example.com");
        assert.equal(res.body.invite.status, "pending");
        assert.match(res.body.inviteLink, /\/accept-invite#token=/);
        state.invite = res.body.invite;
        state.inviteToken = tokenFrom(res.body.inviteLink);

        const stored = await getDB().collection("adminInvites").findOne({ email: "new.admin@example.com" });
        assert.notEqual(stored.tokenHash, state.inviteToken);
        assert.ok(!JSON.stringify(stored).includes(state.inviteToken));

        const list = await call("GET", "/api/admin/invites", { token: state.rootToken });
        assert.ok(list.body.items.some((i) => i.id === state.invite.id));
    });

    test("a bad link gets the same answer as an unknown one", async () => {
        for (const token of [undefined, "short", "x".repeat(43), (state.inviteToken[0] === "A" ? "B" : "A") + state.inviteToken.slice(1)]) {
            const res = await call("POST", "/api/invites/lookup", { body: { token } });
            assert.equal(res.status, 400);
            assert.equal(res.body.code, "INVITE_INVALID");
        }
        const ok = await call("POST", "/api/invites/lookup", { body: { token: state.inviteToken } });
        assert.equal(ok.status, 200);
        assert.equal(ok.body.email, "new.admin@example.com");
    });

    test("the account cannot be created before the authenticator is set up", async () => {
        const res = await call("POST", "/api/invites/accept", {
            body: { token: state.inviteToken, name: "New Admin", password: ADMIN_PASSWORD, code: "123456" },
        });
        assert.equal(res.status, 409);
        assert.equal(res.body.code, "ENROLL_FIRST");
    });

    test("enrolment returns a QR code and key; a wrong code creates nothing", async () => {
        const enroll = await call("POST", "/api/invites/enroll", { body: { token: state.inviteToken } });
        assert.equal(enroll.status, 200);
        assert.match(enroll.body.qrDataUrl, /^data:image\/png;base64,/);
        assert.match(enroll.body.otpauthUrl, /^otpauth:\/\/totp\//);
        state.newSecret = enroll.body.manualKey.replace(/\s/g, "");

        const weak = await call("POST", "/api/invites/accept", {
            body: { token: state.inviteToken, name: "New Admin", password: "short-pass", code: totp(state.newSecret) },
        });
        assert.equal(weak.status, 400);
        assert.ok(weak.body.details.password);

        const wrong = await call("POST", "/api/invites/accept", {
            body: { token: state.inviteToken, name: "New Admin", password: ADMIN_PASSWORD, code: "000000" },
        });
        assert.equal(wrong.status, 400);
        assert.equal(await getDB().collection("users").countDocuments({ email: "new.admin@example.com" }), 0);
    });

    test("a correct code creates the admin, signs them in, and uses up the link", async () => {
        const res = await call("POST", "/api/invites/accept", {
            body: { token: state.inviteToken, name: "New Admin", password: ADMIN_PASSWORD, code: totp(state.newSecret), role: "user", isRoot: true },
        });
        assert.equal(res.status, 201, JSON.stringify(res.body));
        assert.equal(res.body.user.role, "admin");
        assert.equal(res.body.user.isRoot, false);
        assert.deepEqual(jwt.decode(res.body.token).amr, ["pwd", "otp"]);
        assert.equal((await call("GET", "/api/admin/users", { token: res.body.token })).status, 200);
        state.newAdminId = res.body.user.id;

        const again = await call("POST", "/api/invites/lookup", { body: { token: state.inviteToken } });
        assert.equal(again.status, 400);
        const list = await call("GET", "/api/admin/invites", { token: state.rootToken });
        assert.equal(list.body.items.find((i) => i.id === state.invite.id).status, "accepted");

        // The new admin signs in later with password + code like everyone else.
        await signInAdmin("new.admin@example.com", ADMIN_PASSWORD, state.newSecret);
    });

    test("resending replaces the link; revoking kills it", async () => {
        const sent = await call("POST", "/api/admin/invites", { token: state.rootToken, body: { email: "third@example.com" } });
        const firstToken = tokenFrom(sent.body.inviteLink);

        const resent = await call("POST", `/api/admin/invites/${sent.body.invite.id}/resend`, { token: state.rootToken });
        assert.equal(resent.status, 200);
        const secondToken = tokenFrom(resent.body.inviteLink);
        assert.equal((await call("POST", "/api/invites/lookup", { body: { token: firstToken } })).status, 400);
        assert.equal((await call("POST", "/api/invites/lookup", { body: { token: secondToken } })).status, 200);

        const revoked = await call("DELETE", `/api/admin/invites/${sent.body.invite.id}`, { token: state.rootToken });
        assert.equal(revoked.status, 200);
        assert.equal(revoked.body.status, "revoked");
        assert.equal((await call("POST", "/api/invites/lookup", { body: { token: secondToken } })).status, 400);
        assert.equal((await call("DELETE", `/api/admin/invites/${sent.body.invite.id}`, { token: state.rootToken })).status, 409);
    });

    test("expired links stop working", async () => {
        const sent = await call("POST", "/api/admin/invites", { token: state.rootToken, body: { email: "late@example.com" } });
        await getDB().collection("adminInvites").updateOne({ email: "late@example.com", status: "pending" }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
        assert.equal((await call("POST", "/api/invites/lookup", { body: { token: tokenFrom(sent.body.inviteLink) } })).status, 400);
        const list = await call("GET", "/api/admin/invites", { token: state.rootToken });
        assert.equal(list.body.items.find((i) => i.email === "late@example.com").status, "expired");
    });

    test("five wrong codes lock the invitation", async () => {
        const sent = await call("POST", "/api/admin/invites", { token: state.rootToken, body: { email: "guess@example.com" } });
        const token = tokenFrom(sent.body.inviteLink);
        const secret = (await call("POST", "/api/invites/enroll", { body: { token } })).body.manualKey.replace(/\s/g, "");
        const body = { token, name: "Guesser", password: ADMIN_PASSWORD, code: "000000" };
        for (let i = 0; i < 4; i++) assert.equal((await call("POST", "/api/invites/accept", { body })).status, 400);
        const last = await call("POST", "/api/invites/accept", { body });
        assert.match(last.body.error, /locked/);
        const late = await call("POST", "/api/invites/accept", { body: { ...body, code: totp(secret) } });
        assert.equal(late.body.code, "INVITE_INVALID");
        assert.equal(await getDB().collection("users").countDocuments({ email: "guess@example.com" }), 0);
    });
});

describe("protecting administrator accounts", () => {
    test("a non-root admin cannot change, suspend or delete another admin", async () => {
        const t = state.otherAdminToken;
        assert.equal((await call("PATCH", `/api/admin/users/${state.newAdminId}`, { token: t, body: { status: "suspended" } })).status, 403);
        assert.equal((await call("DELETE", `/api/admin/users/${state.newAdminId}`, { token: t })).status, 403);
    });

    test("nobody can change or delete the root administrator through the API", async () => {
        const rootId = jwt.decode(state.rootToken).sub;
        for (const token of [state.otherAdminToken, state.rootToken]) {
            assert.equal((await call("PATCH", `/api/admin/users/${rootId}`, { token, body: { status: "suspended" } })).status, 403);
        }
        assert.equal((await call("DELETE", `/api/admin/users/${rootId}`, { token: state.otherAdminToken })).status, 403);
    });

    test("root can demote an admin, who loses admin access and their authenticator at once", async () => {
        const res = await call("PATCH", `/api/admin/users/${state.otherAdmin.id}`, { token: state.rootToken, body: { role: "user" } });
        assert.equal(res.status, 200);
        assert.equal(res.body.role, "user");
        assert.equal((await call("GET", "/api/admin/users", { token: state.otherAdminToken })).status, 403);
        const stored = await getDB().collection("users").findOne({ email: state.otherAdmin.email });
        assert.equal(stored.mfa, undefined);
    });
});

describe("administrator passwords", () => {
    test("changing an admin password keeps the 12-character minimum", async () => {
        const short = await call("PATCH", "/api/auth/me/password", {
            token: state.rootToken,
            body: { currentPassword: ROOT.password, newPassword: "only-9-ch" },
        });
        assert.equal(short.status, 400);
        assert.match(short.body.details.newPassword, /12/);
    });
});

describe("user management", () => {
    test("the user list shows roles, the root flag and whether admins have an authenticator", async () => {
        const res = await call("GET", "/api/admin/users", { token: state.rootToken });
        assert.equal(res.status, 200);
        const root = res.body.items.find((u) => u.email === ROOT.email);
        assert.equal(root.isRoot, true);
        assert.equal(root.authenticator, true);
        const user = res.body.items.find((u) => u.email === "uma@example.com");
        assert.equal(user.authenticator, undefined);
        assert.ok(!/passwordHash|"secret"|lastStep/.test(JSON.stringify(res.body)));
    });

    test("suspending with a reason keeps the reason in the audit log only", async () => {
        const uma = (await call("GET", "/api/admin/users", { token: state.rootToken })).body.items.find((u) => u.email === "uma@example.com");
        const tooLong = await call("PATCH", `/api/admin/users/${uma.id}`, { token: state.rootToken, body: { status: "suspended", reason: "x".repeat(201) } });
        assert.equal(tooLong.status, 400);

        const res = await call("PATCH", `/api/admin/users/${uma.id}`, { token: state.rootToken, body: { status: "suspended", reason: "Spam listings" } });
        assert.equal(res.status, 200);
        assert.equal(res.body.status, "suspended");
        const stored = await getDB().collection("users").findOne({ email: "uma@example.com" });
        assert.equal(stored.reason, undefined);
        const log = await call("GET", "/api/admin/audit-logs?action=user.updated", { token: state.rootToken });
        assert.equal(log.body.items[0].details.reason, "Spam listings");

        const back = await call("PATCH", `/api/admin/users/${uma.id}`, { token: state.rootToken, body: { status: "active" } });
        assert.equal(back.body.status, "active");
    });

    test("demo flow: root removes an admin, then the same email can be invited again", async () => {
        const del = await call("DELETE", `/api/admin/users/${state.newAdminId}`, { token: state.rootToken, body: { reason: "Demo reset" } });
        assert.equal(del.status, 204);
        assert.equal(await getDB().collection("users").countDocuments({ email: "new.admin@example.com" }), 0);

        const again = await call("POST", "/api/admin/invites", { token: state.rootToken, body: { email: "new.admin@example.com" } });
        assert.equal(again.status, 201);
        const token = tokenFrom(again.body.inviteLink);
        const secret = (await call("POST", "/api/invites/enroll", { body: { token } })).body.manualKey.replace(/\s/g, "");
        const accepted = await call("POST", "/api/invites/accept", { body: { token, name: "New Admin again", password: ADMIN_PASSWORD, code: totp(secret) } });
        assert.equal(accepted.status, 201);
        assert.equal(accepted.body.user.role, "admin");

        const log = await call("GET", "/api/admin/audit-logs?action=user.deleted", { token: state.rootToken });
        assert.equal(log.body.items[0].details.reason, "Demo reset");
    });
});

describe("audit log", () => {
    test("records sign-ins, invitations and denied access, readable by admins only", async () => {
        const res = await call("GET", "/api/admin/audit-logs?limit=100", { token: state.rootToken });
        assert.equal(res.status, 200);
        const actions = new Set(res.body.items.map((e) => e.action));
        for (const action of [
            "root.created",
            "root.mfa_reset",
            "auth.admin_sign_in",
            "auth.admin_code_rejected",
            "auth.admin_sign_in_locked",
            "auth.admin_access_denied",
            "invite.sent",
            "invite.resent",
            "invite.revoked",
            "invite.accepted",
            "invite.locked",
            "user.updated",
        ]) {
            assert.ok(actions.has(action), `missing ${action}`);
        }
        assert.ok(!JSON.stringify(res.body).match(/passwordHash|tokenHash|"secret"/));

        const filtered = await call("GET", "/api/admin/audit-logs?action=invite.sent", { token: state.rootToken });
        assert.ok(filtered.body.items.every((e) => e.action === "invite.sent"));
        assert.equal((await call("GET", "/api/admin/audit-logs?action=%24where", { token: state.rootToken })).status, 400);
        assert.equal((await call("GET", "/api/admin/audit-logs", { token: state.userToken })).status, 403);
    });

    test("older entries in the team's format are listed too, with the actor looked up", async () => {
        const root = await getDB().collection("users").findOne({ email: ROOT.email });
        await getDB().collection("audit_logs").insertOne({
            actorId: root._id,
            action: "USER_REGISTERED",
            entityType: "user",
            entityId: root._id,
            timestamp: new Date(0),
        });
        const res = await call("GET", "/api/admin/audit-logs?action=USER_REGISTERED", { token: state.rootToken });
        assert.equal(res.status, 200);
        const [entry] = res.body.items;
        assert.equal(entry.actor.email, ROOT.email);
        assert.equal(entry.target.type, "user");
        assert.equal(entry.outcome, "success");
        const actions = await call("GET", "/api/admin/audit-logs/actions", { token: state.rootToken });
        assert.ok(actions.body.items.includes("USER_REGISTERED") && actions.body.items.includes("invite.sent"));
    });

    test("security headers are set", async () => {
        const res = await call("GET", "/api/meta");
        assert.equal(res.headers.get("x-content-type-options"), "nosniff");
        assert.equal(res.headers.get("x-powered-by"), null);
    });
});
