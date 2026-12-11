import dotenv from "dotenv";
import app from "./app.js";
import { connectDB, getDB } from "./config/db.js";
import { getJwtSecret, getMfaEncryptionKey } from "./config/auth.js";
import { ensureAdminInviteIndexes } from "./repositories/adminInvites.js";
import { ensureAuditLogIndexes } from "./repositories/auditLogs.js";
import { ensureUserIndexes } from "./repositories/users.js";
import { ensureOrderIndexes } from "./repositories/orders.js";
import { ensurePasswordResetIndexes } from "./repositories/passwordResets.js";
import { ensureWishlistIndexes } from "./repositories/wishlist.js";
import { ensureReviewIndexes } from "./repositories/reviews.js";
import { ensureSellerListingIndexes } from "./repositories/sellerListings.js";

dotenv.config();

const PORT = process.env.PORT || 5000;


async function startServer() {
    try {
        getJwtSecret(); // fail fast when JWT_SECRET is missing or too short
        getMfaEncryptionKey(); // ...or MFA_ENCRYPTION_KEY is missing or malformed
        await connectDB();

        await getDB().collection("carts").createIndex({ userId: 1 }, { unique: true });
        await ensureSellerListingIndexes();
        await ensureOrderIndexes();
        await ensureWishlistIndexes();
        await ensureReviewIndexes();
        await ensurePasswordResetIndexes();
        await ensureUserIndexes();
        await ensureAdminInviteIndexes();
        await ensureAuditLogIndexes();

        app.listen(PORT, () => {
            console.log(`Server running on port ${PORT}`);
        });
    } catch (error) {
        console.error("Failed to start server:", error);
        process.exit(1);
    }
}

startServer();
