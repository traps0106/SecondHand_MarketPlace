import { Router } from "express";
import { inviteSendLimiter } from "../middleware/rateLimit.js";
import {
    createInvite,
    findInviteById,
    listInvites,
    reissueInvite,
    revokeInvite,
} from "../repositories/adminInvites.js";
import { AUDIT_ACTIONS, recordAudit } from "../repositories/auditLogs.js";
import { findUserByEmail } from "../repositories/users.js";
import { toObjectId } from "../utils/listings.js";
import { buildInviteLink, sendAdminInviteEmail } from "../utils/mailer.js";

// /api/admin/invites: the root administrator invites new administrators.
// Mounted inside the admin router behind requireUser, requireAdmin and requireRoot.
const router = Router();

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Development convenience only: puts the link in the response so it can be
// opened without an email server. Ignored in production.
const exposeLink = () => process.env.INVITE_LINK_IN_RESPONSE === "true" && process.env.NODE_ENV !== "production";

async function send(req, res, status, { token, invite }) {
    const link = buildInviteLink(token);
    const emailed = await sendAdminInviteEmail(invite.email, link, req.user.name);
    res.status(status).json({ invite, emailed, ...(exposeLink() && { inviteLink: link }) });
}

router.get("/", async (req, res) => {
    const items = await listInvites();
    res.json({ items, total: items.length });
});

// POST /api/admin/invites  { email }
router.post("/", inviteSendLimiter, async (req, res) => {
    const raw = req.body?.email;
    const email = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (!email || email.length > 254 || !EMAIL_PATTERN.test(email)) {
        return res.status(400).json({ error: "Some fields are invalid", details: { email: "Enter a valid email address" } });
    }
    // Administrators get their own account; an existing marketplace account is
    // never turned into an admin.
    if (await findUserByEmail(email)) {
        return res.status(409).json({
            error: "An account with that email already exists. Invite a different address for the administrator account.",
            details: { email: "Already registered" },
        });
    }

    let created;
    try {
        created = await createInvite({ email, invitedBy: req.user });
    } catch (error) {
        if (error?.code === 11000) return res.status(409).json({ error: "An invitation for that email was just sent. Refresh and try again." });
        throw error;
    }
    recordAudit({
        action: AUDIT_ACTIONS.INVITE_SENT,
        actor: req.user,
        target: { type: "invite", id: created.invite.id, label: email },
        req,
    });
    await send(req, res, 201, created);
});

router.param("inviteId", async (req, res, next, id) => {
    const _id = toObjectId(id);
    const invite = _id && (await findInviteById(_id));
    if (!invite) return res.status(404).json({ error: "Invitation not found" });
    req.invite = invite;
    next();
});

// POST /api/admin/invites/:inviteId/resend — new link and new expiry; the old link stops working.
router.post("/:inviteId/resend", inviteSendLimiter, async (req, res) => {
    const reissued = await reissueInvite(req.invite._id);
    if (!reissued) return res.status(409).json({ error: "Only open or expired invitations can be resent" });
    recordAudit({
        action: AUDIT_ACTIONS.INVITE_RESENT,
        actor: req.user,
        target: { type: "invite", id: reissued.invite.id, label: reissued.invite.email },
        req,
    });
    await send(req, res, 200, reissued);
});

// DELETE /api/admin/invites/:inviteId — revoke; the link stops working at once.
router.delete("/:inviteId", async (req, res) => {
    const revoked = await revokeInvite(req.invite._id);
    if (!revoked) return res.status(409).json({ error: "This invitation was already used or revoked" });
    recordAudit({
        action: AUDIT_ACTIONS.INVITE_REVOKED,
        actor: req.user,
        target: { type: "invite", id: revoked.id, label: revoked.email },
        req,
    });
    res.json(revoked);
});

export default router;
