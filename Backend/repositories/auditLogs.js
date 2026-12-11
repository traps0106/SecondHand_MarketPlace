import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";

// Append-only record of security-relevant actions: admin sign-ins,
// invitations, role and status changes, moderation. Nothing in the API edits
// or deletes these entries.
//
// Stored in the team's existing `audit_logs` collection, using its fields
// (actorId, action, entityType, entityId, timestamp) plus a few extra ones
// (outcome, actor, entityLabel, details, ip, userAgent). Older entries that only
// have the original fields are read the same way.

const logs = () => getDB().collection("audit_logs");

export const AUDIT_ACTIONS = Object.freeze({
    ROOT_CREATED: "root.created",
    ROOT_MFA_RESET: "root.mfa_reset",
    ADMIN_SIGN_IN: "auth.admin_sign_in",
    ADMIN_SIGN_IN_FAILED: "auth.admin_code_rejected",
    ADMIN_SIGN_IN_LOCKED: "auth.admin_sign_in_locked",
    ADMIN_ACCESS_DENIED: "auth.admin_access_denied",
    INVITE_SENT: "invite.sent",
    INVITE_RESENT: "invite.resent",
    INVITE_REVOKED: "invite.revoked",
    INVITE_LOCKED: "invite.locked",
    INVITE_ACCEPTED: "invite.accepted",
    USER_UPDATED: "user.updated",
    USER_DELETED: "user.deleted",
    LISTING_MODERATED: "listing.moderated",
    LISTING_DELETED: "listing.deleted",
});

// The team database already has { timestamp: -1 } as "audit_timestamp".
// MongoDB reports an index that exists under another name as code 85/86:
// the index we want is already there, so that is not an error.
const createIndexIfMissing = (spec) =>
    logs().createIndex(spec).catch((err) => {
        if (err?.code !== 85 && err?.code !== 86) throw err;
    });

export async function ensureAuditLogIndexes() {
    await createIndexIfMissing({ timestamp: -1 });
    await createIndexIfMissing({ action: 1, timestamp: -1 });
}

const asObjectId = (id) => {
    if (id instanceof ObjectId) return id;
    return typeof id === "string" && ObjectId.isValid(id) && id.length === 24 ? new ObjectId(id) : null;
};

// Never throws: losing an audit entry must not fail the request it describes,
// but the failure is logged.
export async function recordAudit({ action, actor = null, target = null, outcome = "success", details = null, req = null }) {
    try {
        await logs().insertOne({
            timestamp: new Date(),
            action,
            outcome,
            actorId: asObjectId(actor?._id ?? actor?.id),
            actor: actor ? { email: actor.email, role: actor.role } : null,
            entityType: target?.type ?? null,
            entityId: asObjectId(target?.id) ?? target?.id ?? null,
            entityLabel: target?.label ?? null,
            details,
            ip: req?.ip ?? null,
            userAgent: req?.get?.("user-agent")?.slice(0, 200) ?? null,
        });
    } catch (error) {
        console.error("[audit] Could not record", action, error.message);
    }
}

// Old entries name only the actor's id; their email and role are looked up.
async function actorsById(docs) {
    const ids = [...new Set(docs.filter((d) => d.actorId && !d.actor?.email).map((d) => d.actorId.toString()))];
    if (!ids.length) return new Map();
    const users = await getDB()
        .collection("users")
        .find({ _id: { $in: ids.map((id) => new ObjectId(id)) } }, { projection: { email: 1, role: 1 } })
        .toArray();
    return new Map(users.map((u) => [u._id.toString(), { email: u.email, role: u.role }]));
}

export async function listAuditLogs({ action, page = 1, limit = 25 }) {
    const filter = action ? { action } : {};
    const [docs, total] = await Promise.all([
        logs().find(filter).sort({ timestamp: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
        logs().countDocuments(filter),
    ]);
    const known = await actorsById(docs);

    const items = docs.map((d) => {
        const actorId = d.actorId?.toString() ?? null;
        const actor = d.actor?.email ? d.actor : known.get(actorId);
        return {
            id: d._id.toString(),
            at: d.timestamp ?? d._id.getTimestamp(),
            action: d.action,
            outcome: d.outcome ?? "success",
            actor: actorId || actor ? { id: actorId, email: actor?.email ?? null, role: actor?.role ?? null } : null,
            target: d.entityType || d.entityId
                ? { type: d.entityType ?? null, id: d.entityId?.toString() ?? null, label: d.entityLabel ?? null }
                : null,
            details: d.details ?? null,
            ip: d.ip ?? null,
            userAgent: d.userAgent ?? null,
        };
    });
    return { items, total, page, pages: Math.max(1, Math.ceil(total / limit)) };
}

// Every action that appears in the log, for the page's filter.
export const listAuditActions = () => logs().distinct("action");
