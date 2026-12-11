import { Router } from "express";
import { ObjectId } from "mongodb";
import { getAdminJwtExpiresIn } from "../config/auth.js";
import { getClient } from "../config/db.js";
import { inviteAcceptLimiter } from "../middleware/rateLimit.js";
import {
    findUsableInvite,
    markInviteAccepted,
    recordInviteOtpFailure,
    setPendingMfaSecret,
} from "../repositories/adminInvites.js";
import { AUDIT_ACTIONS, recordAudit } from "../repositories/auditLogs.js";
import { createAdminAccount, findUserByEmail } from "../repositories/users.js";
import { hashPassword, signToken, validateAdminPassword } from "../utils/auth.js";
import { open, seal } from "../utils/secretBox.js";
import { buildEnrollment, generateTotpSecret, verifyTotp } from "../utils/totp.js";

// /api/invites: public endpoints behind the invitation link.
//
//   1. POST /lookup  { token }                         -> which email was invited
//   2. POST /enroll  { token }                         -> authenticator QR code + key
//   3. POST /accept  { token, name, password, code }   -> account created, signed in
//
// The token is always sent in the body (never in a URL), and every invalid,
// expired, used or revoked link gets the same answer.
const router = Router();
router.use(inviteAcceptLimiter);

const INVALID = { error: "This invitation link is invalid, has expired or was already used.", code: "INVITE_INVALID" };

async function loadInvite(req, res, next) {
    req.invite = await findUsableInvite(req.body?.token);
    if (!req.invite) return res.status(400).json(INVALID);
    next();
}

router.post("/lookup", loadInvite, (req, res) => {
    res.json({ email: req.invite.email, expiresAt: req.invite.expiresAt });
});

// Creates a fresh authenticator secret each time it is called (for example
// after a page reload); only the latest one can be confirmed.
router.post("/enroll", loadInvite, async (req, res) => {
    const secret = generateTotpSecret();
    await setPendingMfaSecret(req.invite._id, seal(secret));
    res.json({ email: req.invite.email, ...(await buildEnrollment(req.invite.email, secret)) });
});

class InviteGone extends Error {}

router.post("/accept", loadInvite, async (req, res) => {
    const { invite } = req;
    const body = req.body ?? {};
    const errors = {};

    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || name.length > 100) errors.name = "Enter your name (up to 100 characters)";
    const passwordError = validateAdminPassword(body.password);
    if (passwordError) errors.password = passwordError;
    if (Object.keys(errors).length) return res.status(400).json({ error: "Some fields are invalid", details: errors });

    const secret = open(invite.pendingMfaSecret);
    if (!secret) {
        return res.status(409).json({ error: "Set up your authenticator app first.", code: "ENROLL_FIRST" });
    }

    // The account is only created after a correct code, which proves the
    // authenticator app was set up with this secret.
    const step = verifyTotp(body.code, secret);
    if (step === null) {
        const locked = await recordInviteOtpFailure(invite._id);
        if (locked) {
            recordAudit({
                action: AUDIT_ACTIONS.INVITE_LOCKED,
                target: { type: "invite", id: invite._id.toString(), label: invite.email },
                outcome: "failure",
                req,
            });
            return res.status(400).json({
                error: "Too many incorrect codes. This invitation is now locked; ask the root administrator for a new one.",
                code: "INVITE_INVALID",
            });
        }
        return res.status(400).json({
            error: "That code is incorrect. Check your authenticator app and try again.",
            details: { code: "Incorrect code" },
        });
    }

    if (await findUserByEmail(invite.email)) {
        return res.status(409).json({ error: "An account with this email already exists. Ask the root administrator for help." });
    }

    let user;
    const session = getClient().startSession();
    try {
        await session.withTransaction(async () => {
            user = await createAdminAccount(
                {
                    name,
                    email: invite.email,
                    passwordHash: await hashPassword(body.password),
                    mfaSecret: seal(secret),
                    lastStep: step,
                },
                { session }
            );
            if (!(await markInviteAccepted(invite._id, new ObjectId(user.id), { session }))) throw new InviteGone();
        });
    } catch (error) {
        if (error instanceof InviteGone) return res.status(400).json(INVALID);
        if (error?.code === 11000) return res.status(409).json({ error: "An account with this email already exists." });
        throw error;
    } finally {
        await session.endSession();
    }

    recordAudit({
        action: AUDIT_ACTIONS.INVITE_ACCEPTED,
        actor: user,
        target: { type: "invite", id: invite._id.toString(), label: invite.email },
        details: { invitedBy: invite.invitedByEmail },
        req,
    });

    // The new admin just proved both factors, so they are signed straight in.
    const expiresIn = getAdminJwtExpiresIn();
    res.status(201).json({
        token: signToken(user.id, { amr: ["pwd", "otp"], expiresIn }),
        tokenType: "Bearer",
        expiresIn,
        user,
    });
});

export default router;
