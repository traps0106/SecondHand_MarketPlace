import { rateLimit } from "express-rate-limit";

// Per-IP limits on endpoints that guess at secrets (passwords, codes, links)
// or send email. Counts are kept in memory, which is right for one server
// process; with several instances, give them a shared store (e.g.
// rate-limit-mongo) so the limits apply across all of them.
//
// RATE_LIMIT_DISABLED=true turns them off for the automated tests only.
const limiter = (windowMinutes, limit, message) =>
    rateLimit({
        windowMs: windowMinutes * 60 * 1000,
        limit,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        skip: () => process.env.RATE_LIMIT_DISABLED === "true",
        handler: (req, res) => res.status(429).json({ error: message }),
    });

const TOO_MANY = "Too many attempts. Wait a few minutes and try again.";

export const signInLimiter = limiter(15, 20, TOO_MANY);
export const mfaLimiter = limiter(15, 10, TOO_MANY);
export const registerLimiter = limiter(60, 10, "Too many accounts created from this network. Try again later.");
export const passwordResetLimiter = limiter(15, 5, TOO_MANY);
export const inviteAcceptLimiter = limiter(15, 30, TOO_MANY);
export const inviteSendLimiter = limiter(60, 20, "Too many invitations sent. Try again later.");
