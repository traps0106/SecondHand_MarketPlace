import { randomUUID } from "node:crypto";
import { Decimal128 } from "mongodb";
import { getClient, getDB } from "../config/db.js";
import { getSellerCommissionRate, getServiceFeeRate } from "../config/payments.js";
import { findReviewsForOrders } from "./reviews.js";
import { ratingOf } from "./users.js";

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
    AWAITING_PAYMENT: "awaiting_payment", // stock held while the buyer pays at PayPal
    PENDING: "pending", // paid (or simulated); shown to users as "Processing"
    SHIPPED: "shipped",
    COMPLETED: "completed",
    CANCELLED: "cancelled",
});

// Without online payments, orders start "pending" (the seller has not fulfilled
// them yet) and no payment is taken. With PayPal they start "awaiting_payment".
export const NEW_ORDER_STATUS = ORDER_STATUS.PENDING;

// Where an order's online payment stands (order.payment.status).
export const PAYMENT_STATUS = Object.freeze({
    AWAITING: "awaiting", // created, buyer not finished at PayPal yet
    CAPTURED: "captured", // money taken
    ABANDONED: "abandoned", // buyer cancelled before paying
    EXPIRED: "expired", // the stock hold ran out before payment
    REFUNDED: "refunded", // paid, then cancelled and refunded
});

// Who may move an order from one status to the next. A cancellation puts the
// stock back on the listings.
const TRANSITIONS = {
    seller: {
        [ORDER_STATUS.PENDING]: [ORDER_STATUS.SHIPPED, ORDER_STATUS.CANCELLED],
        [ORDER_STATUS.SHIPPED]: [ORDER_STATUS.COMPLETED, ORDER_STATUS.CANCELLED],
    },
    buyer: {
        [ORDER_STATUS.AWAITING_PAYMENT]: [ORDER_STATUS.CANCELLED],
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

// Simulated fulfilment. There is no real courier, so orders move on by themselves:
// "pending" becomes "shipped" ORDER_SIM_SHIP_SECONDS after it became pending (when
// it was placed, or when its PayPal payment was taken), and a
// shipped order becomes "completed" (delivered) ORDER_SIM_DELIVER_SECONDS after it
// shipped. A seller can still ship earlier by hand, and the buyer can still cancel
// while it is pending. Set ORDER_SIMULATION=false to turn it off.
// Read at call time so tests can change it.
export function simulationSettings() {
    const seconds = (name, fallback) => {
        const n = Number(process.env[name]);
        return Number.isFinite(n) && n >= 0 ? n : fallback;
    };
    return {
        enabled: process.env.ORDER_SIMULATION !== "false",
        shipMs: seconds("ORDER_SIM_SHIP_SECONDS", 20) * 1000,
        deliverMs: seconds("ORDER_SIM_DELIVER_SECONDS", 20) * 1000,
    };
}

// When the latest status was reached (orders created before tracking only have createdAt).
const LAST_AT = { $ifNull: [{ $last: "$statusHistory.at" }, "$createdAt"] };
const HISTORY = { $ifNull: ["$statusHistory", [{ status: ORDER_STATUS.PENDING, at: "$createdAt" }]] };

// Applies every simulated step that is due for the orders matching `filter`.
// Each step is stamped with the time it was due, not the time this ran, so the
// tracking timeline reads the same whenever it is looked at. The updates are
// conditional on the current status, so a seller's or buyer's own change at the
// same moment simply wins and the simulation leaves that order alone.
export async function advanceSimulatedOrders(filter = {}, now = new Date()) {
    const { enabled, shipMs, deliverMs } = simulationSettings();
    if (!enabled) return;

    await orders().updateMany(
        { ...filter, status: ORDER_STATUS.PENDING, $expr: { $lte: [{ $add: [LAST_AT, shipMs] }, now] } },
        [{
            $set: {
                status: ORDER_STATUS.SHIPPED,
                statusHistory: { $concatArrays: [HISTORY, [{ status: ORDER_STATUS.SHIPPED, at: { $add: [LAST_AT, shipMs] }, simulated: true }]] },
            },
        }]
    );
    await orders().updateMany(
        { ...filter, status: ORDER_STATUS.SHIPPED, $expr: { $lte: [{ $add: [LAST_AT, deliverMs] }, now] } },
        [{
            $set: {
                status: ORDER_STATUS.COMPLETED,
                statusHistory: { $concatArrays: [HISTORY, [{ status: ORDER_STATUS.COMPLETED, at: { $add: [LAST_AT, deliverMs] }, simulated: true }]] },
            },
        }]
    );
}

// When the simulation will move this order on next, or null if it will not.
function nextSimulatedStep(doc) {
    const { enabled, shipMs, deliverMs } = simulationSettings();
    if (!enabled) return null;
    const history = doc.statusHistory ?? [];
    const since = history.length ? history[history.length - 1].at : doc.createdAt; // when the current status began
    if (doc.status === ORDER_STATUS.PENDING) {
        return { status: ORDER_STATUS.SHIPPED, at: new Date(since.getTime() + shipMs) };
    }
    if (doc.status === ORDER_STATUS.SHIPPED) {
        return { status: ORDER_STATUS.COMPLETED, at: new Date(since.getTime() + deliverMs) };
    }
    return null;
}

const toMilli = (decimal) => Math.round(Number(decimal.toString()) * 1000);
const fromMilli = (milli) => Decimal128.fromString((milli / 1000).toFixed(3));

// `people` maps user id -> { name, email, phone, role, rating } for buyer / seller.
// `viewerId` is who will see it: only the order's buyer gets the seller's
// contact details (to get in touch); nobody else gets any email address.
export function toOrder(doc, people = new Map(), reviews = new Map(), viewerId = null) {
    const person = (id) => (id ? people.get(id.toString()) ?? null : null);
    const buyer = person(doc.buyerId);
    const seller = person(doc.sellerId);
    return {
        id: doc._id.toString(),
        buyerId: doc.buyerId.toString(),
        buyer: buyer?.name ?? null,
        buyerRating: ratingOf(buyer),
        sellerId: doc.sellerId?.toString() ?? null,
        seller: seller?.name ?? null,
        sellerRating: ratingOf(seller),
        sellerContact: seller && viewerId && doc.buyerId.equals(viewerId)
            ? { email: seller.email, phone: seller.phone ?? null }
            : null,
        // The buyer's rating of the seller for this order, once given.
        review: reviews.get(doc._id.toString()) ?? null,
        items: doc.items.map((item) => ({
            listingId: item.listingId.toString(),
            title: item.title,
            quantity: item.quantity,
            unitPrice: Number(item.unitPrice.toString()),
            lineTotal: toMilli(item.unitPrice) * item.quantity / 1000,
        })),
        // totalAmount is the item total. The buyer pays it plus the marketplace's
        // service fee; the seller receives it minus the marketplace's commission.
        // (Orders from before fees have neither.)
        totalAmount: Number(doc.totalAmount.toString()),
        serviceFee: doc.serviceFee ? Number(doc.serviceFee.toString()) : 0,
        serviceFeeRate: doc.serviceFeeRate ?? 0,
        buyerTotal: (toMilli(doc.totalAmount) + (doc.serviceFee ? toMilli(doc.serviceFee) : 0)) / 1000,
        // Only the order's seller sees what they pay and earn.
        ...(viewerId && doc.sellerId?.equals(viewerId) && {
            sellerCommission: doc.sellerCommission ? Number(doc.sellerCommission.toString()) : 0,
            sellerCommissionRate: doc.sellerCommissionRate ?? 0,
            sellerEarnings: (toMilli(doc.totalAmount) - (doc.sellerCommission ? toMilli(doc.sellerCommission) : 0)) / 1000,
        }),
        status: doc.status,
        payment: doc.payment ? toPayment(doc.payment) : null,
        // Orders created before tracking existed only have their creation time.
        history: (doc.statusHistory ?? [{ status: ORDER_STATUS.PENDING, at: doc.createdAt }]).map((h) => ({
            status: h.status,
            at: h.at,
        })),
        // Simulated fulfilment: what happens next, and when (null once finished).
        nextStep: nextSimulatedStep(doc),
        createdAt: doc.createdAt,
    };
}

// What the API shows about a payment (never PayPal's raw response).
const toPayment = (p) => ({
    provider: p.provider,
    status: p.status,
    checkoutId: p.checkoutId ?? null,
    amountUsd: p.amountUsd ?? null,
    holdUntil: p.holdUntil ?? null,
    paypalOrderId: p.paypalOrderId ?? null,
    captureId: p.captureId ?? null,
    capturedAt: p.capturedAt ?? null,
    refundId: p.refundId ?? null,
    refundedAt: p.refundedAt ?? null,
});

// Turns order documents into API orders, adding buyer and seller details and reviews.
async function withNames(docs, viewerId) {
    const ids = new Map();
    for (const d of docs) {
        ids.set(d.buyerId.toString(), d.buyerId);
        if (d.sellerId) ids.set(d.sellerId.toString(), d.sellerId);
    }
    const [users, reviews] = await Promise.all([
        ids.size
            ? getDB().collection("users")
                .find({ _id: { $in: [...ids.values()] } }, { projection: { name: 1, email: 1, phone: 1, role: 1, rating: 1 } })
                .toArray()
            : [],
        findReviewsForOrders(docs.filter((d) => d.status === ORDER_STATUS.COMPLETED).map((d) => d._id)),
    ]);
    const people = new Map(users.map((u) => [u._id.toString(), u]));
    return docs.map((d) => toOrder(d, people, reviews, viewerId));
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
//
// With `payment` ({ provider, holdUntil }) the orders start "awaiting_payment",
// share one checkoutId, and keep the stock only until holdUntil.
export async function placeOrder(buyerId, lines, { payment } = {}) {
    const checkoutId = payment ? randomUUID() : null;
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
            const feeRate = getServiceFeeRate();
            const commissionRate = getSellerCommissionRate();
            for (const { sellerId, items, totalMilli } of bySeller.values()) {
                const status = payment ? ORDER_STATUS.AWAITING_PAYMENT : NEW_ORDER_STATUS;
                const doc = {
                    buyerId,
                    sellerId,
                    items,
                    totalAmount: fromMilli(totalMilli),
                    serviceFee: fromMilli(Math.round(totalMilli * feeRate)),
                    serviceFeeRate: feeRate,
                    sellerCommission: fromMilli(Math.round(totalMilli * commissionRate)),
                    sellerCommissionRate: commissionRate,
                    status,
                    statusHistory: [{ status, at: now }],
                    createdAt: now,
                    ...(payment && {
                        payment: {
                            provider: payment.provider,
                            status: PAYMENT_STATUS.AWAITING,
                            checkoutId,
                            holdUntil: payment.holdUntil,
                        },
                    }),
                };
                const { insertedId } = await orders().insertOne(doc, { session });
                docs.push({ ...doc, _id: insertedId });
            }
            return docs;
        }, { ...TRANSACTION_OPTIONS, timeoutMS: TRANSACTION_TIMEOUT_MS });

        return withNames(created, buyerId);
    } finally {
        await session.endSession();
    }
}

export async function findOrdersByBuyer(buyerId) {
    await advanceSimulatedOrders({ buyerId });
    const docs = await orders().find({ buyerId }).sort({ createdAt: -1 }).toArray();
    return withNames(docs, buyerId);
}

// Orders for this seller's parts, newest first. Checkouts that were never paid
// (still awaiting, abandoned or expired) are not the seller's business.
export async function findOrdersBySeller(sellerId) {
    await advanceSimulatedOrders({ sellerId });
    const docs = await orders()
        .find({
            sellerId,
            status: { $ne: ORDER_STATUS.AWAITING_PAYMENT },
            "payment.status": { $nin: [PAYMENT_STATUS.ABANDONED, PAYMENT_STATUS.EXPIRED] },
        })
        .sort({ createdAt: -1 })
        .toArray();
    return withNames(docs, sellerId);
}

// One order, visible only to its buyer or its seller (anyone else gets null, i.e. 404).
export async function findOrderForParty(userId, _id) {
    await advanceSimulatedOrders({ _id });
    const doc = await orders().findOne({
        _id,
        $or: [{ buyerId: userId }, { sellerId: userId, status: { $ne: ORDER_STATUS.AWAITING_PAYMENT } }],
    });
    return doc ? (await withNames([doc], userId))[0] : null;
}

// Moves an order to `next` when the caller (buyer or seller of that order) may
// do so from its current status. A cancellation returns the stock in the same
// transaction. Throws PurchaseError (404 / 403 / 409) when it cannot.
//
// `refund` ({ refundId }) records a PayPal refund made for a paid order that is
// being cancelled; cancelling an unpaid checkout marks its payment abandoned.
export async function changeOrderStatus(userId, _id, next, { refund } = {}) {
    // Catch up first, so a buyer cannot cancel an order the courier already has.
    await advanceSimulatedOrders({ _id });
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

            const paymentUpdate = {};
            if (next === ORDER_STATUS.CANCELLED && order.payment) {
                if (order.payment.status === PAYMENT_STATUS.CAPTURED) {
                    if (!refund) throw new PurchaseError(409, "This paid order must be refunded before it is cancelled");
                    paymentUpdate["payment.status"] = PAYMENT_STATUS.REFUNDED;
                    paymentUpdate["payment.refundId"] = refund.refundId;
                    paymentUpdate["payment.refundedAt"] = new Date();
                } else if (order.payment.status === PAYMENT_STATUS.AWAITING) {
                    paymentUpdate["payment.status"] = PAYMENT_STATUS.ABANDONED;
                }
            }

            // Conditional on the status just read, so two simultaneous changes cannot both apply.
            const { matchedCount } = await orders().updateOne(
                { _id, status: order.status },
                { $set: { status: next, ...paymentUpdate }, $push: { statusHistory: { status: next, at: new Date() } } },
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

// The raw order (with its payment details) for the buyer or seller, used to
// decide whether a cancellation needs a refund.
export const findOrderDocForParty = (userId, _id) =>
    orders().findOne({ _id, $or: [{ buyerId: userId }, { sellerId: userId }] });

// ---- Checkouts paid online (one checkout = the orders of one purchase) ----

const checkoutFilter = (checkoutId, buyerId) => ({ "payment.checkoutId": checkoutId, ...(buyerId && { buyerId }) });

export const findCheckoutDocs = (checkoutId, buyerId) =>
    orders().find(checkoutFilter(checkoutId, buyerId)).sort({ _id: 1 }).toArray();

// Stores the PayPal order id and each order's share of the dollar amount.
export async function attachPayPalOrder(checkoutId, paypalOrderId, usdByOrderId) {
    await orders().bulkWrite(
        [...usdByOrderId].map(([id, amountUsd]) => ({
            updateOne: {
                filter: { _id: id, "payment.checkoutId": checkoutId },
                update: { $set: { "payment.paypalOrderId": paypalOrderId, "payment.amountUsd": amountUsd } },
            },
        }))
    );
}

// Marks every order of the checkout paid. Only orders still awaiting payment
// change, so a repeated call is harmless. Returns the number updated.
export async function markCheckoutPaid(checkoutId, { captureId, payerEmail }) {
    const now = new Date();
    const { modifiedCount } = await orders().updateMany(
        { "payment.checkoutId": checkoutId, status: ORDER_STATUS.AWAITING_PAYMENT },
        {
            $set: {
                status: ORDER_STATUS.PENDING,
                "payment.status": PAYMENT_STATUS.CAPTURED,
                "payment.captureId": captureId,
                "payment.payerEmail": payerEmail ?? null,
                "payment.capturedAt": now,
            },
            $push: { statusHistory: { status: ORDER_STATUS.PENDING, at: now } },
        }
    );
    return modifiedCount;
}

// Cancels the unpaid orders of a checkout and puts their stock back, in one
// transaction. `reason` is PAYMENT_STATUS.ABANDONED or EXPIRED.
export async function releaseCheckout(checkoutId, reason) {
    const session = getClient().startSession();
    try {
        return await session.withTransaction(async () => {
            const docs = await orders()
                .find({ "payment.checkoutId": checkoutId, status: ORDER_STATUS.AWAITING_PAYMENT }, { session })
                .toArray();
            const now = new Date();
            for (const order of docs) {
                const { matchedCount } = await orders().updateOne(
                    { _id: order._id, status: ORDER_STATUS.AWAITING_PAYMENT },
                    {
                        $set: { status: ORDER_STATUS.CANCELLED, "payment.status": reason },
                        $push: { statusHistory: { status: ORDER_STATUS.CANCELLED, at: now } },
                    },
                    { session }
                );
                if (!matchedCount) continue;
                for (const item of order.items) {
                    await listings().updateOne(
                        { _id: item.listingId },
                        { $inc: { quantity: item.quantity }, $set: { updatedAt: now } },
                        { session }
                    );
                }
            }
            return docs.length;
        }, { ...TRANSACTION_OPTIONS, timeoutMS: TRANSACTION_TIMEOUT_MS });
    } finally {
        await session.endSession();
    }
}

// Releases every checkout whose stock hold has run out. Run periodically.
export async function releaseExpiredCheckouts(now = new Date()) {
    const ids = await orders().distinct("payment.checkoutId", {
        status: ORDER_STATUS.AWAITING_PAYMENT,
        "payment.holdUntil": { $lte: now },
    });
    let released = 0;
    for (const id of ids) released += await releaseCheckout(id, PAYMENT_STATUS.EXPIRED);
    return released;
}

export const ordersApi = (docs, viewerId) => withNames(docs, viewerId);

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
        createIndexIfMissing({ "payment.checkoutId": 1 }),
        createIndexIfMissing({ status: 1, "payment.holdUntil": 1 }),
    ]);
}
