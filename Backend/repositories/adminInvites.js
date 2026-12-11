import { createHash, randomBytes } from "node:crypto";
import { INVITE_MAX_OTP_ATTEMPTS, INVITE_TTL_MS } from "../config/auth.js";
import { getDB } from "../config/db.js";

// Administrator invitations. Only a SHA-256 hash of each link token is stored,
// so a database leak does not hand out working invitations. An invitation is
// tied to one email address, works once, expires, and is locked after too
// many wrong authenticator codes.

const invites = () => getDB().collection("adminInvites");

export const INVITE_STATUS = Object.freeze({
    PENDING: "pending",
    ACCEPTED: "accepted",
    REVOKED: "revoked",
});

// How long finished or expired invitations stay listed before MongoDB removes them.
const KEEP_AFTER_EXPIRY_MS = 30 * 24 * 60 * 60 * 1000;

const hashToken = (token) => createHash("sha256").update(token).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");

export async function ensureAdminInviteIndexes() {
    await invites().createIndex({ tokenHash: 1 }, { unique: true });
    // One open invitation per email address.
    await invites().createIndex(
        { email: 1 },
        { unique: true, partialFilterExpression: { status: INVITE_STATUS.PENDING }, name: "one_pending_invite_per_email" }
    );
    await invites().createIndex({ purgeAt: 1 }, { expireAfterSeconds: 0 });
    await invites().createIndex({ createdAt: -1 });
}

// What the admin portal shows. Pending invitations past their expiry read as "expired".
export function toInviteSummary(doc) {
    const expired = doc.status === INVITE_STATUS.PENDING && doc.expiresAt <= new Date();
    return {
        id: doc._id.toString(),
        email: doc.email,
        status: expired ? "expired" : doc.status,
        invitedBy: doc.invitedByEmail,
        createdAt: doc.createdAt,
        expiresAt: doc.expiresAt,
        acceptedAt: doc.acceptedAt ?? null,
        revokedAt: doc.revokedAt ?? null,
        revokedReason: doc.revokedReason ?? null,
    };
}

const freshTokenFields = () => {
    const token = newToken();
    const now = Date.now();
    return {
        token,
        fields: {
            tokenHash: hashToken(token),
            expiresAt: new Date(now + INVITE_TTL_MS),
            purgeAt: new Date(now + INVITE_TTL_MS + KEEP_AFTER_EXPIRY_MS),
            otpAttempts: 0,
        },
    };
};

// Creates an invitation and returns { token, invite }. An older open
// invitation for the same email is revoked first, so only the newest link works.
export async function createInvite({ email, invitedBy }) {
    await invites().updateMany(
        { email, status: INVITE_STATUS.PENDING },
        { $set: { status: INVITE_STATUS.REVOKED, revokedAt: new Date(), revokedReason: "replaced" }, $unset: { pendingMfaSecret: "" } }
    );
    const { token, fields } = freshTokenFields();
    const doc = {
        email,
        status: INVITE_STATUS.PENDING,
        invitedBy: invitedBy._id,
        invitedByEmail: invitedBy.email,
        createdAt: new Date(),
        ...fields,
    };
    const { insertedId } = await invites().insertOne(doc);
    return { token, invite: toInviteSummary({ ...doc, _id: insertedId }) };
}

export const listInvites = (limit = 100) =>
    invites().find({}).sort({ createdAt: -1 }).limit(limit).toArray().then((docs) => docs.map(toInviteSummary));

export const findInviteById = (_id) => invites().findOne({ _id });

// Issues a new link (and a new expiry) for an invitation that is still open or
// has expired. The old link stops working.
export async function reissueInvite(_id) {
    const { token, fields } = freshTokenFields();
    const doc = await invites().findOneAndUpdate(
        { _id, status: INVITE_STATUS.PENDING },
        { $set: { ...fields, reissuedAt: new Date() }, $unset: { pendingMfaSecret: "" } },
        { returnDocument: "after" }
    );
    return doc ? { token, invite: toInviteSummary(doc) } : null;
}

export async function revokeInvite(_id, reason = "revoked") {
    const doc = await invites().findOneAndUpdate(
        { _id, status: INVITE_STATUS.PENDING },
        { $set: { status: INVITE_STATUS.REVOKED, revokedAt: new Date(), revokedReason: reason }, $unset: { pendingMfaSecret: "" } },
        { returnDocument: "after" }
    );
    return doc ? toInviteSummary(doc) : null;
}

// The invitation a link points to, only while it can still be used.
export function findUsableInvite(token) {
    if (typeof token !== "string" || token.length < 20 || token.length > 100) return Promise.resolve(null);
    return invites().findOne({
        tokenHash: hashToken(token),
        status: INVITE_STATUS.PENDING,
        expiresAt: { $gt: new Date() },
    });
}

// Stores the (encrypted) authenticator secret shown to the invitee until they
// confirm it with a code.
export const setPendingMfaSecret = (_id, sealedSecret) =>
    invites().updateOne({ _id, status: INVITE_STATUS.PENDING }, { $set: { pendingMfaSecret: sealedSecret } });

// Counts a wrong code. Returns true when this attempt used up the last one
// and the invitation was locked.
export async function recordInviteOtpFailure(_id) {
    const doc = await invites().findOneAndUpdate(
        { _id, status: INVITE_STATUS.PENDING },
        { $inc: { otpAttempts: 1 } },
        { returnDocument: "after" }
    );
    if (!doc || doc.otpAttempts < INVITE_MAX_OTP_ATTEMPTS) return false;
    await revokeInvite(_id, "too_many_attempts");
    return true;
}

// Marks the invitation used. Only succeeds once, and only while it is still
// open, so two simultaneous acceptances cannot both create an account.
export async function markInviteAccepted(_id, userId, { session } = {}) {
    const { modifiedCount } = await invites().updateOne(
        { _id, status: INVITE_STATUS.PENDING, expiresAt: { $gt: new Date() } },
        {
            $set: { status: INVITE_STATUS.ACCEPTED, acceptedAt: new Date(), acceptedUserId: userId },
            $unset: { pendingMfaSecret: "" },
        },
        { session }
    );
    return modifiedCount === 1;
}
