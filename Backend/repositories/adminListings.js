import { getDB } from "../config/db.js";
import { LISTING_STATUS } from "../config/referenceData.js";
import { removeFromCarts, toListingDocument, toSellerListing } from "./sellerListings.js";

// Listing access that is not limited to one seller: ownership checks and the
// admin endpoints. Seller routes keep using sellerListings.js.

const listings = () => getDB().collection("listings");

const toAdminListing = (doc) => ({
    ...toSellerListing(doc),
    sellerId: doc.sellerId?.toString() ?? null,
    seller: doc.seller ? { name: doc.seller.name ?? "", email: doc.seller.email ?? "" } : null,
    moderatedAt: doc.moderatedAt ?? null,
    moderatedBy: doc.moderatedByEmail ?? null,
});

export async function findListingOwner(_id) {
    const doc = await listings().findOne({ _id }, { projection: { sellerId: 1 } });
    return doc?.sellerId ?? null;
}

// Every listing with its seller's name and email, newest first.
export async function findAllListings({ status } = {}) {
    const docs = await listings()
        .aggregate([
            { $match: status ? { status } : {} },
            { $sort: { createdAt: -1 } },
            {
                $lookup: {
                    from: "users",
                    localField: "sellerId",
                    foreignField: "_id",
                    as: "seller",
                    pipeline: [{ $project: { name: 1, email: 1 } }],
                },
            },
            { $set: { seller: { $first: "$seller" } } },
        ])
        .toArray();
    return docs.map(toAdminListing);
}

export const countPendingListings = () => listings().countDocuments({ status: LISTING_STATUS.PENDING });

// `input` holds validated listing fields and optionally `status` (moderation).
// A rejection stores the reason for the seller; any other decision clears it.
export async function updateAnyListing(_id, input, { moderator, reason } = {}) {
    const { status, ...fields } = input;
    const set = { ...toListingDocument(fields), updatedAt: new Date() };
    const unset = {};
    if (status) {
        set.status = status;
        set.moderatedAt = new Date();
        set.moderatedByEmail = moderator?.email ?? null;
        if (status === LISTING_STATUS.REJECTED) set.moderationNote = reason;
        else unset.moderationNote = "";
    }
    const doc = await listings().findOneAndUpdate(
        { _id },
        { $set: set, ...(Object.keys(unset).length && { $unset: unset }) },
        { returnDocument: "after" }
    );
    return doc ? toAdminListing(doc) : null;
}

export async function deleteAnyListing(_id) {
    const { deletedCount } = await listings().deleteOne({ _id });
    if (!deletedCount) return false;
    await removeFromCarts(_id);
    return true;
}
