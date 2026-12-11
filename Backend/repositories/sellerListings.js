import { Decimal128 } from "mongodb";
import { LISTING_STATUS } from "../config/referenceData.js";
import { getDB } from "../config/db.js";

// Data access for a seller's own listings. Every query is scoped by sellerId,
// so a seller can never read or change another seller's documents.
// This is the only module that knows how listings are stored in MongoDB.

const listings = () => getDB().collection("listings");

export function ensureSellerListingIndexes() {
    return Promise.all([
        listings().createIndex({ sellerId: 1, createdAt: -1 }),
        // The public catalogue: active listings, newest first.
        listings().createIndex({ status: 1, createdAt: -1 }),
    ]);
}

// Stored document -> API shape (the same field names the UI uses for parts).
export function toSellerListing(doc) {
    return {
        id: doc._id.toString(),
        name: doc.title,
        category: doc.category,
        condition: doc.condition,
        make: doc.vehicleMake,
        model: doc.vehicleModel,
        year: doc.vehicleYear,
        price: Number(doc.price?.toString() ?? 0), // Decimal128 in storage
        quantity: doc.quantity,
        status: doc.status,
        description: doc.description ?? "",
        partNumber: doc.partNumber ?? "",
        imageUrl: doc.imageUrl ?? "",
        // Why a moderator rejected the listing; shown to the seller until it is resubmitted.
        moderationNote: doc.status === "rejected" ? doc.moderationNote ?? "" : "",
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt ?? doc.createdAt,
    };
}

// API field -> stored field. Validated input is mapped through this, so the
// storage schema can change without touching routes or the UI.
const STORAGE_FIELDS = {
    name: "title",
    category: "category",
    condition: "condition",
    make: "vehicleMake",
    model: "vehicleModel",
    year: "vehicleYear",
    price: "price",
    quantity: "quantity",
    description: "description",
    partNumber: "partNumber",
    imageUrl: "imageUrl", // set by the server after an upload, never read from the client
};

export function toListingDocument(input) {
    const doc = {};
    for (const [field, value] of Object.entries(input)) {
        const key = STORAGE_FIELDS[field];
        if (!key) continue;
        doc[key] = field === "price" ? Decimal128.fromString(value) : value;
    }
    return doc;
}

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export async function findSellerListings(sellerId, { search, status } = {}) {
    const filter = { sellerId };
    if (status) filter.status = status;
    if (search) {
        const pattern = new RegExp(escapeRegex(search), "i");
        filter.$or = [
            { title: pattern },
            { vehicleMake: pattern },
            { vehicleModel: pattern },
            { partNumber: pattern },
        ];
    }

    const docs = await listings().find(filter).sort({ createdAt: -1 }).toArray();
    return docs.map(toSellerListing);
}

export async function findSellerListing(sellerId, _id) {
    const doc = await listings().findOne({ _id, sellerId });
    return doc ? toSellerListing(doc) : null;
}

// New listings always start in review; sellers cannot publish directly.
export async function createSellerListing(sellerId, input) {
    const now = new Date();
    const doc = {
        ...toListingDocument(input),
        sellerId,
        status: LISTING_STATUS.PENDING,
        createdAt: now,
        updatedAt: now,
    };
    const { insertedId } = await listings().insertOne(doc);
    return toSellerListing({ ...doc, _id: insertedId });
}

// Fields a seller can change without the listing going back to review.
const NO_REVIEW_FIELDS = new Set(["quantity"]);

// A sold listing: approved, and every unit has been bought. Secondhand parts
// are not restocked, so a sold listing is final and can no longer be edited.
// (Sellers can't set the stock to 0 themselves, so 0 only comes from sales.
// Cancelling an order puts the stock back, which puts the part back on sale.)
const SOLD_FILTER = { status: LISTING_STATUS.ACTIVE, quantity: { $lt: 1 } };

export async function isListingSold(_id) {
    return (await listings().countDocuments({ _id, ...SOLD_FILTER }, { limit: 1 })) > 0;
}

// Partial update of the seller's own listing. Editing what buyers see
// (title, price, vehicle, ...) sends the listing back to moderation.
// Returns the updated listing, or null when it is not the seller's or is sold.
export async function updateSellerListing(sellerId, _id, input) {
    const set = { ...toListingDocument(input), updatedAt: new Date() };
    const needsReview = Object.keys(input).some((field) => !NO_REVIEW_FIELDS.has(field));
    if (needsReview) set.status = LISTING_STATUS.PENDING;

    // The sold check is part of the update itself, so a sale that lands at the
    // same moment can't be followed by an edit.
    const doc = await listings().findOneAndUpdate(
        { _id, sellerId, $nor: [SOLD_FILTER] },
        { $set: set },
        { returnDocument: "after" }
    );
    return doc ? toSellerListing(doc) : null;
}

// Deletes the seller's own listing and removes it from every cart.
// Returns false when the listing does not exist or belongs to someone else.
export async function deleteSellerListing(sellerId, _id) {
    const { deletedCount } = await listings().deleteOne({ _id, sellerId });
    if (!deletedCount) return false;

    await removeFromCarts(_id);
    return true;
}

export function removeFromCarts(listingId) {
    return getDB().collection("carts").updateMany(
        { "items.listingId": listingId },
        { $pull: { items: { listingId } }, $set: { updatedAt: new Date() } }
    );
}
