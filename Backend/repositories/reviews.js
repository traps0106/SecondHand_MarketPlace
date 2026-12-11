import { getClient, getDB } from "../config/db.js";
import { ORDER_STATUS, advanceSimulatedOrders } from "./orders.js";
import { ratingOf, roleOf } from "./users.js";
import { ROLES } from "../config/auth.js";

// Buyers' reviews of sellers. One review per completed order:
// { orderId (unique), sellerId, buyerId, rating 1-5, comment, createdAt }.
// The seller's running total is kept on their user document as
// rating: { sum, count }, updated in the same transaction as the insert.

const reviews = () => getDB().collection("reviews");
const orders = () => getDB().collection("orders");
const users = () => getDB().collection("users");

export const RATING_MIN = 1;
export const RATING_MAX = 5;
export const COMMENT_MAX = 1000;

export class ReviewError extends Error {
    constructor(status, message) {
        super(message);
        this.name = "ReviewError";
        this.status = status;
    }
}

export const ensureReviewIndexes = () =>
    Promise.all([
        reviews().createIndex({ orderId: 1 }, { unique: true }),
        reviews().createIndex({ sellerId: 1, createdAt: -1 }),
    ]);

const TRANSACTION_OPTIONS = {
    readConcern: { level: "snapshot" },
    writeConcern: { w: "majority" },
    readPreference: "primary",
    timeoutMS: 15_000,
};

// The buyer of a completed order rates its seller. Throws ReviewError
// (404 not their order, 409 not completed yet or already reviewed).
export async function reviewOrder(buyerId, orderId, { rating, comment }) {
    await advanceSimulatedOrders({ _id: orderId }); // the simulated delivery may just be due
    const session = getClient().startSession();
    try {
        await session.withTransaction(async () => {
            const order = await orders().findOne({ _id: orderId, buyerId }, { session });
            if (!order) throw new ReviewError(404, "Order not found");
            if (order.status !== ORDER_STATUS.COMPLETED) {
                throw new ReviewError(409, "You can rate the seller once the order is completed");
            }
            if (!order.sellerId) throw new ReviewError(409, "This order has no seller to rate");
            if (await reviews().findOne({ orderId }, { session, projection: { _id: 1 } })) {
                throw new ReviewError(409, "You have already reviewed this order");
            }

            try {
                await reviews().insertOne(
                    { orderId, sellerId: order.sellerId, buyerId, rating, comment, createdAt: new Date() },
                    { session }
                );
            } catch (err) {
                if (err?.code === 11000) throw new ReviewError(409, "You have already reviewed this order");
                throw err;
            }
            await users().updateOne(
                { _id: order.sellerId },
                { $inc: { "rating.sum": rating, "rating.count": 1 } },
                { session }
            );
        }, TRANSACTION_OPTIONS);
    } finally {
        await session.endSession();
    }
}

// orderId string -> { rating, comment, createdAt } for the given orders.
export async function findReviewsForOrders(orderIds) {
    if (!orderIds.length) return new Map();
    const docs = await reviews()
        .find({ orderId: { $in: orderIds } }, { projection: { orderId: 1, rating: 1, comment: 1, createdAt: 1 } })
        .toArray();
    return new Map(docs.map((d) => [d.orderId.toString(), { rating: d.rating, comment: d.comment, createdAt: d.createdAt }]));
}

// A seller's public profile: name, rating and their latest reviews. Contact
// details (email, and mobile number when they gave one) only when
// `withContact` (the caller is signed in). null for an unknown user or an admin.
export async function getSellerProfile(sellerId, { withContact = false, limit = 20 } = {}) {
    const seller = await users().findOne(
        { _id: sellerId },
        { projection: { name: 1, email: 1, phone: 1, role: 1, rating: 1 } }
    );
    if (!seller || roleOf(seller) === ROLES.ADMIN) return null;

    const latest = await reviews().find({ sellerId }).sort({ createdAt: -1 }).limit(limit).toArray();
    const buyerIds = [...new Map(latest.map((r) => [r.buyerId.toString(), r.buyerId])).values()];
    const buyers = buyerIds.length
        ? await users().find({ _id: { $in: buyerIds } }, { projection: { name: 1 } }).toArray()
        : [];
    const names = new Map(buyers.map((u) => [u._id.toString(), u.name]));

    return {
        id: seller._id.toString(),
        name: seller.name,
        rating: ratingOf(seller),
        contact: withContact ? { email: seller.email, phone: seller.phone ?? null } : null,
        reviews: latest.map((r) => ({
            id: r._id.toString(),
            rating: r.rating,
            comment: r.comment,
            buyer: names.get(r.buyerId.toString()) ?? "Former customer",
            createdAt: r.createdAt,
        })),
    };
}
