import { ACCOUNT_TYPES, MFA_LOCK_MS, MFA_MAX_FAILED_ATTEMPTS, ROLES, USER_STATUS } from "../config/auth.js";
import { getDB } from "../config/db.js";

const users = () => getDB().collection("users");

const CASE_INSENSITIVE = { locale: "en", strength: 2 };

// Fields that are safe to send to clients. passwordHash and mfa (the encrypted
// authenticator secret) are excluded from every projection except the ones
// sign-in uses.
const PUBLIC_FIELDS = { name: 1, email: 1, phone: 1, role: 1, accountType: 1, status: 1, isRoot: 1, createdAt: 1, rating: 1 };

export async function ensureUserIndexes() {
    // At most one root administrator can ever exist.
    await users().createIndex(
        { isRoot: 1 },
        { unique: true, partialFilterExpression: { isRoot: true }, name: "one_root_admin" }
    );
}

// Authorization role (admin | user) and account type (buyer | seller) are
// separate fields. Older records stored the account type in `role`
// ("buyer" | "seller" | "admin"); both shapes are read here, so no migration is needed.
export const roleOf = (doc) => (doc.role === ROLES.ADMIN ? ROLES.ADMIN : ROLES.USER);

export function accountTypeOf(doc) {
    if (Object.values(ACCOUNT_TYPES).includes(doc.accountType)) return doc.accountType;
    return doc.role === ACCOUNT_TYPES.SELLER ? ACCOUNT_TYPES.SELLER : ACCOUNT_TYPES.BUYER;
}

// A user's seller rating from buyers' reviews: { average (1 decimal), count }.
// Kept as a running { sum, count } on the user document, so it can be shown next
// to a name without reading every review. Administrators never have one (null).
export function ratingOf(doc) {
    if (!doc || roleOf(doc) === ROLES.ADMIN) return null;
    const count = doc.rating?.count ?? 0;
    return { average: count ? Math.round((doc.rating.sum / count) * 10) / 10 : null, count };
}

export function toPublicUser(doc) {
    return {
        id: doc._id.toString(),
        name: doc.name,
        email: doc.email,
        phone: doc.phone ?? null,
        role: roleOf(doc),
        accountType: accountTypeOf(doc),
        status: doc.status ?? USER_STATUS.ACTIVE,
        isRoot: doc.isRoot === true,
        createdAt: doc.createdAt,
        rating: ratingOf(doc),
    };
}

// Case-insensitive match, so "Seller@Example.com" finds "seller@example.com".
export const findUserByEmail = (email) =>
    users().findOne({ email }, { projection: PUBLIC_FIELDS, collation: CASE_INSENSITIVE });

// Includes passwordHash and mfa. Only sign-in uses this.
export const findUserForLogin = (email) =>
    users().findOne(
        { email },
        { projection: { ...PUBLIC_FIELDS, passwordHash: 1, mfa: 1 }, collation: CASE_INSENSITIVE }
    );

export const findUserWithMfa = (_id) => users().findOne({ _id }, { projection: { ...PUBLIC_FIELDS, mfa: 1 } });

export const findRootAdmin = () => users().findOne({ isRoot: true }, { projection: { ...PUBLIC_FIELDS, passwordHash: 1 } });

export const findUserById = (_id) => users().findOne({ _id }, { projection: PUBLIC_FIELDS });

export const listUsers = () =>
    users().find({}, { projection: PUBLIC_FIELDS }).sort({ createdAt: -1 }).toArray();

// What the admin portal shows about an account: the public fields plus, for
// administrators, whether an authenticator app is set up (never the secret).
export function toAdminView(doc) {
    const user = toPublicUser(doc);
    return user.role === ROLES.ADMIN ? { ...user, authenticator: Boolean(doc.mfa?.enrolledAt) } : user;
}

// role "user" lists marketplace accounts (buyers and sellers, including older
// records that stored the account type in `role`); role "admin" lists staff,
// each with who invited them.
export async function listUsersForAdmin({ role } = {}) {
    const filter = role === ROLES.ADMIN ? { role: ROLES.ADMIN } : role === ROLES.USER ? { role: { $ne: ROLES.ADMIN } } : {};
    const docs = await users()
        .find(filter, { projection: { ...PUBLIC_FIELDS, "mfa.enrolledAt": 1 } })
        .sort({ isRoot: -1, createdAt: -1 })
        .toArray();
    const admins = docs.filter((d) => roleOf(d) === ROLES.ADMIN && !d.isRoot).map((d) => d._id);
    const invites = admins.length
        ? await getDB()
              .collection("adminInvites")
              .find({ acceptedUserId: { $in: admins } }, { projection: { acceptedUserId: 1, invitedByEmail: 1, acceptedAt: 1 } })
              .toArray()
        : [];
    const invitedBy = new Map(invites.map((i) => [i.acceptedUserId.toString(), i]));
    return docs.map((doc) => {
        const view = toAdminView(doc);
        const invite = invitedBy.get(view.id);
        return invite ? { ...view, invitedBy: invite.invitedByEmail, joinedAdminsAt: invite.acceptedAt } : view;
    });
}

export const countActiveAdmins = () =>
    users().countDocuments({ role: ROLES.ADMIN, status: { $ne: USER_STATUS.SUSPENDED } });

// Registration always creates a normal user; the role is never taken from a client.
export async function createUser({ name, email, passwordHash, accountType, phone = null }) {
    const doc = {
        name,
        email,
        ...(phone && { phone }),
        passwordHash,
        role: ROLES.USER,
        accountType,
        status: USER_STATUS.ACTIVE,
        createdAt: new Date(),
    };
    const { insertedId } = await users().insertOne(doc);
    return toPublicUser({ ...doc, _id: insertedId });
}

// Applies already-validated changes. accountType is always written alongside,
// so a legacy record (account type stored in `role`) keeps it when its role changes.
export async function updateUser(_id, changes) {
    const current = await findUserById(_id);
    if (!current) return null;
    const set = { accountType: accountTypeOf(current), ...changes, updatedAt: new Date() };
    const doc = await users().findOneAndUpdate(
        { _id },
        { $set: set },
        { returnDocument: "after", projection: PUBLIC_FIELDS }
    );
    return doc ? toPublicUser(doc) : null;
}

export async function deleteUser(_id) {
    const { deletedCount } = await users().deleteOne({ _id });
    return deletedCount > 0;
}

// Creates an administrator with an authenticator already enrolled. Used by
// the root-admin script and by invitation acceptance (inside a transaction);
// nothing else creates admins. `lastStep` is the TOTP step just used to prove
// enrolment, so that same code cannot be replayed to sign in.
export async function createAdminAccount({ name, email, passwordHash, mfaSecret, lastStep, isRoot = false }, { session } = {}) {
    const now = new Date();
    const doc = {
        name,
        email,
        passwordHash,
        role: ROLES.ADMIN,
        accountType: ACCOUNT_TYPES.BUYER,
        status: USER_STATUS.ACTIVE,
        mfa: { secret: mfaSecret, enrolledAt: now, lastStep, failedAttempts: 0 },
        createdAt: now,
        ...(isRoot && { isRoot: true }),
    };
    const { insertedId } = await users().insertOne(doc, { session });
    return toPublicUser({ ...doc, _id: insertedId });
}

// Replaces an admin's authenticator (root-admin script, --reset-mfa).
export const replaceMfaSecret = (_id, mfaSecret, lastStep) =>
    users().updateOne(
        { _id },
        { $set: { mfa: { secret: mfaSecret, enrolledAt: new Date(), lastStep, failedAttempts: 0 }, updatedAt: new Date() } }
    );

export const clearMfa = (_id) => users().updateOne({ _id }, { $unset: { mfa: "" } });

// Records a correct code. Fails (returns false) when this step or a later one
// was already used, so a code that was seen once cannot be replayed.
export async function useTotpStep(_id, step) {
    const { modifiedCount } = await users().updateOne(
        { _id, $or: [{ "mfa.lastStep": { $lt: step } }, { "mfa.lastStep": { $exists: false } }] },
        { $set: { "mfa.lastStep": step, "mfa.failedAttempts": 0 }, $unset: { "mfa.lockedUntil": "" } }
    );
    return modifiedCount === 1;
}

// Counts a wrong code; after too many in a row the account's code step is
// paused for a while. Returns the lock expiry when this attempt caused a lock.
export async function recordMfaFailure(_id) {
    const doc = await users().findOneAndUpdate(
        { _id },
        { $inc: { "mfa.failedAttempts": 1 } },
        { returnDocument: "after", projection: { "mfa.failedAttempts": 1 } }
    );
    if ((doc?.mfa?.failedAttempts ?? 0) < MFA_MAX_FAILED_ATTEMPTS) return null;
    const lockedUntil = new Date(Date.now() + MFA_LOCK_MS);
    await users().updateOne({ _id }, { $set: { "mfa.lockedUntil": lockedUntil, "mfa.failedAttempts": 0 } });
    return lockedUntil;
}

// Includes passwordHash. Used to re-check the current password before it is
// changed or the account is deleted.
export const findUserHashById = (_id) =>
    users().findOne({ _id }, { projection: { passwordHash: 1 } });

export const setPasswordHash = (_id, passwordHash) =>
    users().updateOne({ _id }, { $set: { passwordHash, updatedAt: new Date() } });

// Removes everything that belongs only to the account. Orders are kept: the
// other party in each order still needs the record.
export async function deleteAccount(_id) {
    const db = getDB();
    await Promise.all([
        db.collection("listings").deleteMany({ sellerId: _id }),
        db.collection("carts").deleteMany({ userId: _id.toString() }),
        db.collection("wishlists").deleteMany({ userId: _id }),
        db.collection("passwordResets").deleteMany({ userId: _id }),
    ]);
    return deleteUser(_id);
}
