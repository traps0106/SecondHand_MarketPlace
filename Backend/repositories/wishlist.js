import { getDB } from "../config/db.js";
import { findParts } from "../utils/listings.js";

// Saved items. One document per user: { userId: ObjectId, items: [{ listingId, addedAt }] }.
// Parts are joined in live, so price and stock are always current.

const wishlists = () => getDB().collection("wishlists");

export const ensureWishlistIndexes = () => wishlists().createIndex({ userId: 1 }, { unique: true });

export async function getWishlist(userId) {
    const doc = await wishlists().findOne({ userId });
    const saved = doc?.items ?? [];
    if (!saved.length) return { items: [], total: 0 };

    // Include every status so a part that was taken down shows as unavailable instead of vanishing.
    const parts = await findParts({ _id: { $in: saved.map((i) => i.listingId) } });
    const byId = new Map(parts.map((p) => [p.id, p]));
    const items = saved
        .map((i) => ({ part: byId.get(i.listingId.toString()), addedAt: i.addedAt }))
        .filter((i) => i.part) // listing was deleted
        .sort((a, b) => b.addedAt - a.addedAt);
    return { items, total: items.length };
}

export async function getWishlistIds(userId) {
    const doc = await wishlists().findOne({ userId });
    return (doc?.items ?? []).map((i) => i.listingId.toString());
}

export async function addToWishlist(userId, listingId) {
    // Add only when not already saved, so repeating the request changes nothing.
    await wishlists().updateOne({ userId }, { $setOnInsert: { items: [] } }, { upsert: true });
    await wishlists().updateOne(
        { userId, "items.listingId": { $ne: listingId } },
        { $push: { items: { listingId, addedAt: new Date() } } }
    );
}

export async function removeFromWishlist(userId, listingId) {
    await wishlists().updateOne({ userId }, { $pull: { items: { listingId } } });
}
