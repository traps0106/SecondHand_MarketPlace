import { Decimal128 } from "mongodb";
import { getClient, getDB } from "../config/db.js";

// Purchases. Stock lives in listings.quantity; orders use the existing `orders`
// document shape: { buyerId, sellerId, items: [{ listingId, title, quantity, unitPrice }],
// totalAmount, status, statusHistory, createdAt } with Decimal128 money.
// One order is created per seller, so each seller fulfils only their own parts.

const listings = () => getDB().collection("listings");
const orders = () => getDB().collection("orders");

// A purchase the buyer cannot complete (missing listing, not enough stock, ...).
// `status` is the HTTP status the route should answer with.
export class PurchaseError extends Error {
    constructor(status, message) {
        super(message);
        this.name = "PurchaseError";
        this.status = status;
    }
}

export const ORDER_STATUS = Object.freeze({
    PENDING: "pending", // shown to users as "Processing"
    SHIPPED: "shipped",
    COMPLETED: "completed",
    CANCELLED: "cancelled",
});

// Orders start "pending" (the seller has not fulfilled them yet); no payment is taken.
export const NEW_ORDER_STATUS = ORDER_STATUS.PENDING;

// Who may move an order from one status to the next. A cancellation puts the
// stock back on the listings.
const TRANSITIONS = {
    seller: {
        [ORDER_STATUS.PENDING]: [ORDER_STATUS.SHIPPED, ORDER_STATUS.CANCELLED],
        [ORDER_STATUS.SHIPPED]: [ORDER_STATUS.COMPLETED, ORDER_STATUS.CANCELLED],
    },
    buyer: {
        [ORDER_STATUS.PENDING]: [ORDER_STATUS.CANCELLED],
        [ORDER_STATUS.SHIPPED]: [ORDER_STATUS.COMPLETED], // "I received it"
    },
};

const TRANSACTION_OPTIONS = {
    readConcern: { level: "snapshot" },
    writeConcern: { w: "majority" },
    readPreference: "primary",
};
const TRANSACTION_TIMEOUT_MS = 15_000;

const toMilli = (decimal) => Math.round(Number(decimal.toString()) * 1000);
const fromMilli = (milli) => Decimal128.fromString((milli / 1000).toFixed(3));

// `names` maps user id -> display name (never email) for buyer / seller.
export function toOrder(doc, names = new Map()) {
    const nameOf = (id) => (id ? names.get(id.toString()) ?? null : null);
    return {
        id: doc._id.toString(),
        buyerId: doc.buyerId.toString(),
        buyer: nameOf(doc.buyerId),
        sellerId: doc.sellerId?.toString() ?? null,
        seller: nameOf(doc.sellerId),
        items: doc.items.map((item) => ({
            listingId: item.listingId.toString(),
            title: item.title,
            quantity: item.quantity,
            unitPrice: Number(item.unitPrice.toString()),
            lineTotal: toMilli(item.unitPrice) * item.quantity / 1000,
        })),
        totalAmount: Number(doc.totalAmount.toString()),
        status: doc.status,
        // Orders created before tracking existed only have their creation time.
        history: (doc.statusHistory ?? [{ status: ORDER_STATUS.PENDING, at: doc.createdAt }]).map((h) => ({
            status: h.status,
            at: h.at,
        })),
        createdAt: doc.createdAt,
    };
}

// Turns order documents into API orders, adding buyer and seller names.
async function withNames(docs) {
    const ids = new Map();
    for (const d of docs) {
        ids.set(d.buyerId.toString(), d.buyerId);
        if (d.sellerId) ids.set(d.sellerId.toString(), d.sellerId);
    }
    const users = ids.size
        ? await getDB().collection("users").find({ _id: { $in: [...ids.values()] } }, { projection: { name: 1 } }).toArray()
        : [];
    const names = new Map(users.map((u) => [u._id.toString(), u.name]));
    return docs.map((d) => toOrder(d, names));
}

// Buys `lines` ([{ listingId: ObjectId, quantity }], one line per listing) for
// `buyerId` as ONE all-or-nothing transaction. Returns one order per seller.
//
//   1. for each line, atomically decrement stock only if the listing is active
//      and still has enough: findOneAndUpdate({ _id, status: "active",
//      quantity: { $gte: n } }, { $inc: { quantity: -n } })
//   2. insert the orders
//   3. commit
//
// Any failure aborts the transaction, so stock is never reduced without an
// order and an order never exists without the stock being taken.
//
// Concurrency: the conditional update is atomic per document, so two buyers can
// never both take the last unit. When two transactions touch the same listing at
// once, MongoDB aborts one with a TransientTransactionError (write conflict);
// session.withTransaction retries it from the start, where it now sees the
// reduced stock and is rejected with a PurchaseError. Commit results that are
// unknown are retried by withTransaction as well.
export async function placeOrder(buyerId, lines) {
    const session = getClient().startSession();
    try {
        const created = await session.withTransaction(async () => {
            const bySeller = new Map(); // sellerId string -> { sellerId, items, totalMilli }

            for (const { listingId, quantity } of lines) {
                const listing = await listings().findOneAndUpdate(
                    { _id: listingId, status: "active", quantity: { $gte: quantity } },
                    { $inc: { quantity: -quantity }, $set: { updatedAt: new Date() } },
                    { session, returnDocument: "after" }
                );

                if (!listing) {
                    // Work out why, for a useful message (read inside the same snapshot).
                    const current = await listings().findOne({ _id: listingId }, { session });
                    if (!current || current.status !== "active") {
                        throw new PurchaseError(404, "Listing not found or no longer available");
                    }
                    throw new PurchaseError(
                        409,
                        current.quantity > 0
                            ? `Only ${current.quantity} of "${current.title}" left`
                            : `"${current.title}" is no longer available`
                    );
                }
                if (listing.sellerId.equals(buyerId)) {
                    throw new PurchaseError(403, "You cannot buy your own listing");
                }

                const key = listing.sellerId.toString();
                if (!bySeller.has(key)) bySeller.set(key, { sellerId: listing.sellerId, items: [], totalMilli: 0 });
                const group = bySeller.get(key);
                group.items.push({ listingId, title: listing.title, quantity, unitPrice: listing.price });
                group.totalMilli += toMilli(listing.price) * quantity;
            }

            const now = new Date();
            const docs = [];
            for (const { sellerId, items, totalMilli } of bySeller.values()) {
                const doc = {
                    buyerId,
                    sellerId,
                    items,
                    totalAmount: fromMilli(totalMilli),
                    status: NEW_ORDER_STATUS,
                    statusHistory: [{ status: NEW_ORDER_STATUS, at: now }],
                    createdAt: now,
                };
                const { insertedId } = await orders().insertOne(doc, { session });
                docs.push({ ...doc, _id: insertedId });
            }
            return docs;
        }, { ...TRANSACTION_OPTIONS, timeoutMS: TRANSACTION_TIMEOUT_MS });

        return withNames(created);
    } finally {
        await session.endSession();
    }
}

export async function findOrdersByBuyer(buyerId) {
    const docs = await orders().find({ buyerId }).sort({ createdAt: -1 }).toArray();
    return withNames(docs);
}

// Orders for this seller's parts, newest first.
export async function findOrdersBySeller(sellerId) {
    const docs = await orders().find({ sellerId }).sort({ createdAt: -1 }).toArray();
    return withNames(docs);
}

// One order, visible only to its buyer or its seller (anyone else gets null, i.e. 404).
export async function findOrderForParty(userId, _id) {
    const doc = await orders().findOne({ _id, $or: [{ buyerId: userId }, { sellerId: userId }] });
    return doc ? (await withNames([doc]))[0] : null;
}

// Moves an order to `next` when the caller (buyer or seller of that order) may
// do so from its current status. A cancellation returns the stock in the same
// transaction. Throws PurchaseError (404 / 403 / 409) when it cannot.
export async function changeOrderStatus(userId, _id, next) {
    const session = getClient().startSession();
    try {
        await session.withTransaction(async () => {
            const order = await orders().findOne(
                { _id, $or: [{ buyerId: userId }, { sellerId: userId }] },
                { session }
            );
            if (!order) throw new PurchaseError(404, "Order not found");

            const party = order.sellerId?.equals(userId) ? "seller" : "buyer";
            if (!(TRANSITIONS[party][order.status] ?? []).includes(next)) {
                throw new PurchaseError(
                    409,
                    `A ${order.status} order cannot be changed to ${next} by the ${party}`
                );
            }

            // Conditional on the status just read, so two simultaneous changes cannot both apply.
            const { matchedCount } = await orders().updateOne(
                { _id, status: order.status },
                { $set: { status: next }, $push: { statusHistory: { status: next, at: new Date() } } },
                { session }
            );
            if (!matchedCount) throw new PurchaseError(409, "This order was just changed. Reload and try again.");

            if (next === ORDER_STATUS.CANCELLED) {
                for (const item of order.items) {
                    await listings().updateOne(
                        { _id: item.listingId },
                        { $inc: { quantity: item.quantity }, $set: { updatedAt: new Date() } },
                        { session }
                    );
                }
            }
        }, { ...TRANSACTION_OPTIONS, timeoutMS: TRANSACTION_TIMEOUT_MS });
    } finally {
        await session.endSession();
    }
    return findOrderForParty(userId, _id);
}

// An index with the same keys may already exist under another name (e.g.
// "buyer_order_history"); MongoDB reports that as code 85/86, which means the
// index we want is already there, so it is not an error.
const createIndexIfMissing = (spec) =>
    orders().createIndex(spec).catch((err) => {
        if (err?.code !== 85 && err?.code !== 86) throw err;
    });

export function ensureOrderIndexes() {
    return Promise.all([
        createIndexIfMissing({ buyerId: 1, createdAt: -1 }),
        createIndexIfMissing({ sellerId: 1, createdAt: -1 }),
    ]);
}
