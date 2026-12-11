import { Router } from "express";
import {
    ACCOUNT_TYPES,
    MFA_CHALLENGE_TTL,
    ROLES,
    USER_STATUS,
    getAdminJwtExpiresIn,
    getJwtExpiresIn,
} from "../config/auth.js";
import { requireUser } from "../middleware/currentUser.js";
import { mfaLimiter, passwordResetLimiter, registerLimiter, signInLimiter } from "../middleware/rateLimit.js";
import { AUDIT_ACTIONS, recordAudit } from "../repositories/auditLogs.js";
import { consumeResetToken, createResetToken } from "../repositories/passwordResets.js";
import {
    countActiveAdmins,
    createUser,
    deleteAccount,
    findUserByEmail,
    findUserForLogin,
    findUserById,
    findUserHashById,
    findUserWithMfa,
    recordMfaFailure,
    setPasswordHash,
    toPublicUser,
    updateUser,
    useTotpStep,
} from "../repositories/users.js";
import { toObjectId } from "../utils/listings.js";
import { buildResetLink, sendPasswordResetEmail } from "../utils/mailer.js";
import {
    hashPassword,
    signMfaChallenge,
    signToken,
    validateAdminPassword,
    validatePassword,
    verifyMfaChallenge,
    verifyPassword,
} from "../utils/auth.js";
import { open } from "../utils/secretBox.js";
import { verifyTotp } from "../utils/totp.js";

// /api/auth: registration, login (JWT) and the caller's own profile.
const router = Router();

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NAME_MAX = 100;

// Only these fields are ever read from a body. "role", "status", "id" and the
// like are ignored, so a client cannot grant itself anything.
function validateName(raw) {
    if (typeof raw !== "string" || !raw.trim()) return { error: "Name is required" };
    if (raw.trim().length > NAME_MAX) return { error: `Name must be at most ${NAME_MAX} characters` };
    return { value: raw.trim() };
}

// Optional mobile number, shown to buyers so they can contact a seller.
// undefined = not sent (leave as is); "" or null = remove it.
function validatePhone(raw) {
    if (raw === undefined) return {};
    if (raw === null || (typeof raw === "string" && !raw.trim())) return { value: null };
    if (typeof raw !== "string") return { error: "Enter a valid mobile number" };
    const phone = raw.trim().replace(/\s+/g, " ");
    const digits = phone.replace(/\D/g, "").length;
    if (!/^\+?[0-9 ()-]+$/.test(phone) || digits < 7 || digits > 15) {
        return { error: "Enter a valid mobile number, e.g. +973 3312 3456" };
    }
    return { value: phone };
}

function validateEmail(raw) {
    const email = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (!email || email.length > 254 || !EMAIL_PATTERN.test(email)) return { error: "Enter a valid email address" };
    return { value: email };
}

// POST /api/auth/register  { name, email, password, accountType? }
// Always creates a normal user (role "user"); accountType is "buyer" or "seller".
router.post("/register", registerLimiter, async (req, res) => {
    const body = req.body ?? {};
    const errors = {};

    const name = validateName(body.name);
    if (name.error) errors.name = name.error;

    const email = validateEmail(body.email);
    if (email.error) errors.email = email.error;

    const passwordError = validatePassword(body.password);
    if (passwordError) errors.password = passwordError;

    const phone = validatePhone(body.phone);
    if (phone.error) errors.phone = phone.error;

    const accountType = body.accountType ?? ACCOUNT_TYPES.BUYER;
    if (!Object.values(ACCOUNT_TYPES).includes(accountType)) {
        errors.accountType = `Must be one of: ${Object.values(ACCOUNT_TYPES).join(", ")}`;
    }

    if (Object.keys(errors).length) {
        return res.status(400).json({ error: "Some fields are invalid", details: errors });
    }

    if (await findUserByEmail(email.value)) {
        return res.status(409).json({ error: "An account with that email already exists" });
    }

    try {
        const user = await createUser({
            name: name.value,
            email: email.value,
            passwordHash: await hashPassword(body.password),
            accountType,
            phone: phone.value ?? null,
        });
        res.status(201).json(user);
    } catch (error) {
        if (error?.code === 11000) {
            return res.status(409).json({ error: "An account with that email already exists" });
        }
        throw error;
    }
});

// POST /api/auth/login  { email, password }
//   normal user   -> { token, tokenType, expiresIn, user }
//   administrator -> { mfaRequired: true, mfaToken, expiresIn }, then POST /login/mfa
// Wrong email and wrong password give the same answer.
router.post("/login", signInLimiter, async (req, res) => {
    const { email, password } = req.body ?? {};
    if (typeof email !== "string" || typeof password !== "string" || !email || !password) {
        return res.status(400).json({ error: "Email and password are required" });
    }

    const user = await findUserForLogin(email.trim());
    const passwordOk = await verifyPassword(password, user?.passwordHash);
    if (!user || !passwordOk) return res.status(401).json({ error: "Incorrect email or password" });

    const publicUser = toPublicUser(user);
    if (publicUser.status === USER_STATUS.SUSPENDED) {
        return res.status(403).json({ error: "This account is suspended" });
    }

    // Administrators always need a second factor: the password alone never
    // produces an admin session.
    if (publicUser.role === ROLES.ADMIN) {
        if (!user.mfa?.secret) {
            return res.status(403).json({
                error: "This administrator account has no authenticator app set up. Contact the root administrator.",
                code: "MFA_NOT_ENROLLED",
            });
        }
        return res.json({ mfaRequired: true, mfaToken: signMfaChallenge(user._id), expiresIn: MFA_CHALLENGE_TTL });
    }

    res.json({
        token: signToken(user._id),
        tokenType: "Bearer",
        expiresIn: getJwtExpiresIn(),
        user: publicUser,
    });
});

// POST /api/auth/login/mfa  { mfaToken, code } -> { token, tokenType, expiresIn, user }
// Second step of an administrator sign-in: the 6-digit code from the
// authenticator app. Each code works once; too many wrong codes pause sign-in.
router.post("/login/mfa", mfaLimiter, async (req, res) => {
    const { mfaToken, code } = req.body ?? {};
    const challenge = typeof mfaToken === "string" ? verifyMfaChallenge(mfaToken) : null;
    const _id = toObjectId(challenge?.sub);
    if (!_id) {
        return res.status(401).json({ error: "Your sign-in timed out. Enter your password again.", code: "MFA_CHALLENGE_EXPIRED" });
    }

    const user = await findUserWithMfa(_id);
    const publicUser = user && toPublicUser(user);
    if (!user || publicUser.role !== ROLES.ADMIN || !user.mfa?.secret) {
        return res.status(401).json({ error: "Your sign-in timed out. Enter your password again.", code: "MFA_CHALLENGE_EXPIRED" });
    }
    if (publicUser.status === USER_STATUS.SUSPENDED) return res.status(403).json({ error: "This account is suspended" });

    const lockedFor = user.mfa.lockedUntil ? user.mfa.lockedUntil.getTime() - Date.now() : 0;
    if (lockedFor > 0) {
        const minutes = Math.ceil(lockedFor / 60000);
        return res.status(429).json({ error: `Too many incorrect codes. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.` });
    }

    const secret = open(user.mfa.secret);
    if (!secret) {
        // The stored secret cannot be decrypted (MFA_ENCRYPTION_KEY changed?).
        console.error(`[auth] Cannot decrypt the authenticator secret of admin ${publicUser.email}`);
        return res.status(500).json({ error: "Sign-in is unavailable for this account. Contact the root administrator." });
    }

    const step = verifyTotp(code, secret);
    if (step === null) {
        const lockedUntil = await recordMfaFailure(_id);
        recordAudit({
            action: lockedUntil ? AUDIT_ACTIONS.ADMIN_SIGN_IN_LOCKED : AUDIT_ACTIONS.ADMIN_SIGN_IN_FAILED,
            actor: publicUser,
            target: { type: "user", id: publicUser.id, label: publicUser.email },
            outcome: "failure",
            req,
        });
        return res.status(401).json({ error: "That code is incorrect. Check your authenticator app and try again." });
    }
    if (!(await useTotpStep(_id, step))) {
        return res.status(401).json({ error: "That code was already used. Wait for the next code and try again." });
    }

    recordAudit({
        action: AUDIT_ACTIONS.ADMIN_SIGN_IN,
        actor: publicUser,
        target: { type: "user", id: publicUser.id, label: publicUser.email },
        req,
    });
    const expiresIn = getAdminJwtExpiresIn();
    res.json({
        token: signToken(_id, { amr: ["pwd", "otp"], expiresIn }),
        tokenType: "Bearer",
        expiresIn,
        user: publicUser,
    });
});

// GET /api/auth/me
router.get("/me", requireUser, (req, res) => {
    const { _id, ...user } = req.user;
    res.json(user);
});

// PATCH /api/auth/me  { name?, phone? }  — the only self-editable fields. Role,
// status and account type cannot be changed here (or by anyone but an admin).
router.patch("/me", requireUser, async (req, res) => {
    const body = req.body ?? {};
    if (body.name === undefined && body.phone === undefined) {
        return res.status(400).json({ error: "Nothing to change", details: { name: "Name is required" } });
    }
    const errors = {};
    const changes = {};
    if (body.name !== undefined) {
        const name = validateName(body.name);
        if (name.error) errors.name = name.error;
        else changes.name = name.value;
    }
    const phone = validatePhone(body.phone);
    if (phone.error) errors.phone = phone.error;
    else if (phone.value !== undefined) changes.phone = phone.value;

    if (Object.keys(errors).length) return res.status(400).json({ error: "Some fields are invalid", details: errors });
    res.json(await updateUser(req.user._id, changes));
});

// PATCH /api/auth/me/password  { currentPassword, newPassword }
router.patch("/me/password", requireUser, async (req, res) => {
    const { currentPassword, newPassword } = req.body ?? {};
    if (typeof currentPassword !== "string" || !currentPassword) {
        return res.status(400).json({ error: "Some fields are invalid", details: { currentPassword: "Enter your current password" } });
    }
    // Administrators keep the longer administrator minimum.
    const passwordError = (req.user.role === ROLES.ADMIN ? validateAdminPassword : validatePassword)(newPassword);
    if (passwordError) return res.status(400).json({ error: "Some fields are invalid", details: { newPassword: passwordError } });

    const stored = await findUserHashById(req.user._id);
    if (!(await verifyPassword(currentPassword, stored?.passwordHash))) {
        return res.status(403).json({ error: "Current password is incorrect", details: { currentPassword: "Current password is incorrect" } });
    }
    await setPasswordHash(req.user._id, await hashPassword(newPassword));
    res.json({ message: "Password updated" });
});

// DELETE /api/auth/me  { password }  — closes the caller's own account.
// The last active administrator cannot delete themselves.
router.delete("/me", requireUser, async (req, res) => {
    const password = req.body?.password;
    const stored = await findUserHashById(req.user._id);
    if (typeof password !== "string" || !(await verifyPassword(password, stored?.passwordHash))) {
        return res.status(403).json({ error: "Password is incorrect" });
    }
    if (req.user.isRoot) {
        return res.status(409).json({ error: "The root administrator account cannot be deleted" });
    }
    if (req.user.role === ROLES.ADMIN && (await countActiveAdmins()) <= 1) {
        return res.status(409).json({ error: "You are the last administrator and cannot delete this account" });
    }
    await deleteAccount(req.user._id);
    res.status(204).end();
});

// POST /api/auth/forgot-password  { email }
// Always answers the same way, so it cannot be used to find out which emails
// have accounts. A reset link is only sent to existing, active accounts.
router.post("/forgot-password", passwordResetLimiter, async (req, res) => {
    const email = validateEmail(req.body?.email);
    if (email.error) return res.status(400).json({ error: "Some fields are invalid", details: { email: email.error } });

    const response = { message: "If that email matches an account, a password reset link has been sent." };
    const user = await findUserByEmail(email.value);
    if (user && toPublicUser(user).status !== USER_STATUS.SUSPENDED) {
        const token = await createResetToken(user._id);
        if (token) {
            const link = buildResetLink(token);
            await sendPasswordResetEmail(user.email, link);
            // Development convenience only; never enable in production.
            if (process.env.RESET_LINK_IN_RESPONSE === "true" && process.env.NODE_ENV !== "production") response.resetLink = link;
        }
    }
    res.json(response);
});

// POST /api/auth/reset-password  { token, password }
router.post("/reset-password", passwordResetLimiter, async (req, res) => {
    const { token, password } = req.body ?? {};
    const passwordError = validatePassword(password);
    if (passwordError) return res.status(400).json({ error: "Some fields are invalid", details: { password: passwordError } });
    if (typeof token !== "string" || !token || token.length > 200) {
        return res.status(400).json({ error: "This reset link is invalid or has expired" });
    }

    const userId = await consumeResetToken(token);
    if (!userId) return res.status(400).json({ error: "This reset link is invalid or has expired" });

    // The token is used up either way; an administrator asks for a new link
    // and picks a longer password.
    const account = await findUserById(userId);
    if (account && toPublicUser(account).role === ROLES.ADMIN) {
        const adminError = validateAdminPassword(password);
        if (adminError) return res.status(400).json({ error: `${adminError}. Request a new reset link and try again.`, details: { password: adminError } });
    }

    await setPasswordHash(userId, await hashPassword(password));
    res.json({ message: "Password reset. You can now sign in." });
});

export default router;
