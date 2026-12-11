import { Router } from "express";
import { ACCOUNT_TYPES, ROLES, USER_STATUS } from "../config/auth.js";
import { LISTING_STATUS } from "../config/referenceData.js";
import { requireUser } from "../middleware/currentUser.js";
import { requireAdmin, requireRoot } from "../middleware/authorize.js";
import { AUDIT_ACTIONS, listAuditActions, listAuditLogs, recordAudit } from "../repositories/auditLogs.js";
import { getDashboardStats } from "../repositories/stats.js";
import { getRevenueReport } from "../repositories/revenue.js";
import adminInviteRoutes from "./adminInvites.js";
import { countPendingListings, deleteAnyListing, findAllListings, updateAnyListing } from "../repositories/adminListings.js";
import {
    clearMfa,
    countActiveAdmins,
    deleteAccount,
    findUserById,
    listUsersForAdmin,
    toPublicUser,
    updateUser,
} from "../repositories/users.js";
import { hashPassword, validatePassword } from "../utils/auth.js";
import { toObjectId } from "../utils/listings.js";
import { LISTING_FIELDS, validateListing } from "../validators/listing.js";

// /api/admin/*: administrators only (401 without a valid token, 403 for non-admins).
const router = Router();

router.use(requireUser, requireAdmin);

// Inviting administrators is reserved for the root administrator.
router.use("/invites", requireRoot, adminInviteRoutes);

const oneOf = (values) => (raw) => Object.values(values).includes(raw);

router.param("id", (req, res, next, id) => {
    req.targetId = toObjectId(id);
    if (!req.targetId) return res.status(400).json({ error: "Invalid id" });
    next();
});

// ---- Dashboard ----

// GET /api/admin/stats?days=30 — counts and daily series for the dashboard.
router.get("/stats", async (req, res) => {
    const days = Number(req.query.days ?? 30);
    if (![7, 30, 90].includes(days)) return res.status(400).json({ error: "days must be 7, 30 or 90" });
    res.json(await getDashboardStats({ days }));
});

// GET /api/admin/revenue?days=30 — what the marketplace earns from fees and commissions.
router.get("/revenue", async (req, res) => {
    const days = Number(req.query.days ?? 30);
    if (![7, 30, 90].includes(days)) return res.status(400).json({ error: "days must be 7, 30 or 90" });
    res.json(await getRevenueReport({ days }));
});

// ---- Users ----

// GET /api/admin/users?role=user|admin
router.get("/users", async (req, res) => {
    const { role = "" } = req.query;
    if (typeof role !== "string" || (role && !Object.values(ROLES).includes(role))) {
        return res.status(400).json({ error: "role must be \"user\" or \"admin\"" });
    }
    const items = await listUsersForAdmin({ role });
    res.json({ items, total: items.length });
});

// Optional note explaining a suspension, removal or deletion. It is kept only
// in the audit log, not on the account.
const REASON_MAX = 200;
function readReason(raw, errors) {
    if (raw === undefined || raw === null || raw === "") return null;
    if (typeof raw !== "string" || raw.trim().length > REASON_MAX) {
        errors.reason = `Reason must be text of at most ${REASON_MAX} characters`;
        return null;
    }
    return raw.trim() || null;
}

router.get("/users/:id", async (req, res) => {
    const user = await findUserById(req.targetId);
    if (!user) return res.status(404).json({ error: "User not found" });
    res.json(toPublicUser(user));
});

// Who may change whom:
//  - nobody changes the root administrator here (the root-admin script is the only way);
//  - only the root administrator changes or deletes other administrators;
//  - any administrator manages normal users.
function guardTarget(req, target) {
    const t = toPublicUser(target);
    if (t.isRoot) return "The root administrator account cannot be changed here";
    if (t.role === ROLES.ADMIN && !req.user.isRoot) return "Only the root administrator can change other administrators";
    return null;
}

// PATCH /api/admin/users/:id  { name?, role?, accountType?, status?, password? }
// role can only be lowered to "user": new administrators join through an
// invitation (POST /api/admin/invites), never by promotion.
router.patch("/users/:id", async (req, res) => {
    const body = req.body ?? {};
    const changes = {};
    const errors = {};

    if (body.name !== undefined) {
        if (typeof body.name === "string" && body.name.trim() && body.name.trim().length <= 100) {
            changes.name = body.name.trim();
        } else errors.name = "Name must be 1-100 characters";
    }
    if (body.role !== undefined) {
        if (body.role === ROLES.USER) changes.role = ROLES.USER;
        else if (body.role === ROLES.ADMIN) errors.role = "Administrators are added by invitation, not by changing a role";
        else errors.role = `Must be "${ROLES.USER}"`;
    }
    if (body.accountType !== undefined) {
        if (oneOf(ACCOUNT_TYPES)(body.accountType)) changes.accountType = body.accountType;
        else errors.accountType = `Must be one of: ${Object.values(ACCOUNT_TYPES).join(", ")}`;
    }
    if (body.status !== undefined) {
        if (oneOf(USER_STATUS)(body.status)) changes.status = body.status;
        else errors.status = `Must be one of: ${Object.values(USER_STATUS).join(", ")}`;
    }
    const reason = readReason(body.reason, errors);
    if (body.password !== undefined) {
        const passwordError = validatePassword(body.password);
        if (passwordError) errors.password = passwordError;
        else changes.passwordHash = await hashPassword(body.password);
    }

    if (Object.keys(errors).length) {
        return res.status(400).json({ error: "Some fields are invalid", details: errors });
    }
    if (!Object.keys(changes).length) return res.status(400).json({ error: "Nothing to update" });

    const target = await findUserById(req.targetId);
    if (!target) return res.status(404).json({ error: "User not found" });
    const forbidden = guardTarget(req, target);
    if (forbidden) return res.status(403).json({ error: forbidden });

    const demoting = changes.role === ROLES.USER || changes.status === USER_STATUS.SUSPENDED;
    if (demoting && toPublicUser(target).role === ROLES.ADMIN) {
        if (target._id.equals(req.user._id)) {
            return res.status(400).json({ error: "You cannot remove your own admin access" });
        }
        if ((await countActiveAdmins()) <= 1) {
            return res.status(400).json({ error: "At least one active admin must remain" });
        }
    }

    const updated = await updateUser(req.targetId, changes);
    if (changes.role === ROLES.USER && toPublicUser(target).role === ROLES.ADMIN) {
        // A former admin keeps no authenticator; a future invitation sets up a new one.
        await clearMfa(req.targetId);
    }
    recordAudit({
        action: AUDIT_ACTIONS.USER_UPDATED,
        actor: req.user,
        target: { type: "user", id: updated.id, label: updated.email },
        details: {
            fields: Object.keys(changes).map((k) => (k === "passwordHash" ? "password" : k)),
            ...(changes.role && { role: { from: toPublicUser(target).role, to: changes.role } }),
            ...(changes.status && { status: { from: toPublicUser(target).status, to: changes.status } }),
            ...(reason && { reason }),
        },
        req,
    });
    res.json(updated);
});

// DELETE /api/admin/users/:id  { reason? }
// Removes the account with its listings, cart and saved items (orders are kept
// for the other party). The email can then register or be invited again.
router.delete("/users/:id", async (req, res) => {
    const errors = {};
    const reason = readReason(req.body?.reason, errors);
    if (errors.reason) return res.status(400).json({ error: "Some fields are invalid", details: errors });
    if (req.targetId.equals(req.user._id)) {
        return res.status(400).json({ error: "You cannot delete your own account" });
    }
    const target = await findUserById(req.targetId);
    if (!target) return res.status(404).json({ error: "User not found" });
    const forbidden = guardTarget(req, target);
    if (forbidden) return res.status(403).json({ error: forbidden });
    if (toPublicUser(target).role === ROLES.ADMIN && (await countActiveAdmins()) <= 1) {
        return res.status(400).json({ error: "At least one active admin must remain" });
    }
    await deleteAccount(req.targetId);
    recordAudit({
        action: AUDIT_ACTIONS.USER_DELETED,
        actor: req.user,
        target: { type: "user", id: req.targetId.toString(), label: target.email },
        details: { role: toPublicUser(target).role, ...(reason && { reason }) },
        req,
    });
    res.status(204).end();
});

// ---- Listings (all sellers) ----

const STATUSES = new Set(Object.values(LISTING_STATUS));

router.get("/listings", async (req, res) => {
    const { status = "" } = req.query;
    if (typeof status !== "string" || (status && !STATUSES.has(status))) {
        return res.status(400).json({ error: "Unknown status filter" });
    }
    const items = await findAllListings({ status });
    res.json({ items, total: items.length });
});

// GET /api/admin/listings/pending-count — for the "waiting for review" badge.
router.get("/listings/pending-count", async (req, res) => {
    res.json({ pending: await countPendingListings() });
});

// PATCH /api/admin/listings/:id  — listing fields and/or moderation `status`.
router.patch("/listings/:id", async (req, res) => {
    // A body with only `status` (approve/reject) has no listing fields to validate.
    const hasFields = LISTING_FIELDS.some((field) => field in (req.body ?? {}));
    const { value, errors } = hasFields ? validateListing(req.body, { partial: true }) : { value: {}, errors: {} };
    const status = req.body?.status;
    if (status !== undefined) {
        if (typeof status === "string" && STATUSES.has(status)) value.status = status;
        else errors.status = `Must be one of: ${[...STATUSES].join(", ")}`;
    }
    // Rejecting needs a reason: the seller sees it and can fix the listing.
    let reason = null;
    if (value.status === LISTING_STATUS.REJECTED) {
        const raw = req.body?.reason;
        if (typeof raw !== "string" || !raw.trim()) errors.reason = "Tell the seller why the listing is rejected";
        else if (raw.trim().length > 500) errors.reason = "Keep the reason to 500 characters or fewer";
        else reason = raw.trim();
    }
    if (Object.keys(errors).length) {
        return res.status(400).json({ error: "Some fields are invalid", details: errors });
    }
    if (!Object.keys(value).length) return res.status(400).json({ error: "Nothing to update" });

    const listing = await updateAnyListing(req.targetId, value, { moderator: req.user, reason });
    if (!listing) return res.status(404).json({ error: "Listing not found" });
    recordAudit({
        action: AUDIT_ACTIONS.LISTING_MODERATED,
        actor: req.user,
        target: { type: "listing", id: req.targetId.toString(), label: listing.name },
        details: { fields: Object.keys(value), ...(value.status && { status: value.status }), ...(reason && { reason }) },
        req,
    });
    res.json(listing);
});

router.delete("/listings/:id", async (req, res) => {
    if (!(await deleteAnyListing(req.targetId))) return res.status(404).json({ error: "Listing not found" });
    recordAudit({
        action: AUDIT_ACTIONS.LISTING_DELETED,
        actor: req.user,
        target: { type: "listing", id: req.targetId.toString() },
        req,
    });
    res.status(204).end();
});

// ---- Audit logs (read-only) ----

// GET /api/admin/audit-logs?action=&page=1&limit=25
router.get("/audit-logs", async (req, res) => {
    const { action = "", page = "1", limit = "25" } = req.query;
    const pageNum = Number(page);
    const limitNum = Number(limit);
    // Action names are plain identifiers (new "invite.sent" style and older "USER_REGISTERED" style).
    if (typeof action !== "string" || (action && !/^[A-Za-z_.]{1,64}$/.test(action))) {
        return res.status(400).json({ error: "Unknown action filter" });
    }
    if (!Number.isInteger(pageNum) || pageNum < 1 || !Number.isInteger(limitNum) || limitNum < 1 || limitNum > 100) {
        return res.status(400).json({ error: "page must be 1 or more and limit 1-100" });
    }
    res.json(await listAuditLogs({ action, page: pageNum, limit: limitNum }));
});

// GET /api/admin/audit-logs/actions — every action name present, for filtering.
router.get("/audit-logs/actions", async (req, res) => {
    res.json({ items: (await listAuditActions()).sort() });
});

export default router;
