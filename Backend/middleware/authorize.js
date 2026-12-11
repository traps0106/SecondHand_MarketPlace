import { ROLES } from "../config/auth.js";
import { findListingOwner } from "../repositories/adminListings.js";
import { AUDIT_ACTIONS, recordAudit } from "../repositories/auditLogs.js";

// Use after requireUser. Allows only the listed roles, otherwise 403.
export const requireRole =
    (...roles) =>
    (req, res, next) => {
        if (!req.user) return res.status(401).json({ error: "Sign in to continue" });
        if (!roles.includes(req.user.role)) {
            return res.status(403).json({ error: "You do not have permission to do this" });
        }
        next();
    };

// Admin endpoints need the admin role AND a session that passed the
// authenticator-code step. A password-only token (for example one issued
// before the account became an admin) is refused.
export function requireAdmin(req, res, next) {
    if (!req.user) return res.status(401).json({ error: "Sign in to continue" });
    if (req.user.role !== ROLES.ADMIN) {
        recordAudit({
            action: AUDIT_ACTIONS.ADMIN_ACCESS_DENIED,
            actor: req.user,
            target: { type: "route", label: `${req.method} ${req.baseUrl}${req.path}` },
            outcome: "denied",
            req,
        });
        return res.status(403).json({ error: "You do not have permission to do this" });
    }
    if (!req.auth?.amr?.includes("otp")) {
        return res.status(401).json({ error: "Sign in again with your authenticator code", code: "MFA_REQUIRED" });
    }
    next();
}

// Use after requireUser on buying and selling routes. Administrator accounts
// are staff accounts: they can browse the marketplace but never buy, sell or
// save items, so their privileges and a shopping account never mix.
export function forbidAdmins(req, res, next) {
    if (req.user?.role === ROLES.ADMIN) {
        return res.status(403).json({
            error: "Administrator accounts can't buy or sell. Use a separate marketplace account.",
            code: "ADMIN_NOT_ALLOWED",
        });
    }
    next();
}

// Use after requireAdmin. Only the root administrator passes.
export function requireRoot(req, res, next) {
    if (!req.user?.isRoot) return res.status(403).json({ error: "Only the root administrator can do this" });
    next();
}

// Use after requireUser and a router.param that sets req.listingId.
// Lets the request through only for the listing's seller or an admin:
// unknown listing -> 404, someone else's listing -> 403.
export async function requireListingOwnerOrAdmin(req, res, next) {
    const sellerId = await findListingOwner(req.listingId);
    if (!sellerId) return res.status(404).json({ error: "Listing not found" });

    const isOwner = sellerId.equals(req.user._id);
    if (!isOwner && req.user.role !== ROLES.ADMIN) {
        return res.status(403).json({ error: "You can only change your own listings" });
    }
    next();
}
