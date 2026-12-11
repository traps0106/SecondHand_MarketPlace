import { Router } from "express";
import { forbidAdmins } from "../middleware/authorize.js";
import { requireUser } from "../middleware/currentUser.js";
import {
    ORDER_STATUS,
    PAYMENT_STATUS,
    PurchaseError,
    changeOrderStatus,
    findOrderDocForParty,
    findOrderForParty,
    findOrdersByBuyer,
    findOrdersBySeller,
    placeOrder,
} from "../repositories/orders.js";
import { getPayPalConfig } from "../config/payments.js";
import { PaymentError, refundPayPalCapture } from "../services/paypal.js";
import { COMMENT_MAX, RATING_MAX, RATING_MIN, ReviewError, reviewOrder } from "../repositories/reviews.js";
import { toObjectId } from "../utils/listings.js";
import { parseLines } from "../utils/orderLines.js";

// /api/orders: buying parts and the signed-in buyer's order history.
const router = Router();

router.use(requireUser, forbidAdmins);

// POST /api/orders  { items: [{ listingId, quantity }] }
// 201 order | 400 bad input | 401 | 403 own listing | 404 gone | 409 not enough stock
router.post("/", async (req, res) => {
    // With PayPal switched on, every purchase goes through checkout and payment;
    // an unpaid order could otherwise be created by calling this directly.
    if (getPayPalConfig().enabled) {
        return res.status(409).json({ error: "Pay with PayPal at checkout to place an order", code: "PAYMENT_REQUIRED" });
    }
    const { lines, error } = parseLines(req.body);
    if (error) return res.status(400).json({ error });

    try {
        // One order per seller. The first is returned at the top level (the usual
        // single-seller case); `orders` lists all of them.
        const orders = await placeOrder(req.user._id, lines);
        // What the buyer pays across all sellers: item totals plus service fees.
        const grandTotal = orders.reduce((sum, o) => sum + Math.round(o.buyerTotal * 1000), 0) / 1000;
        res.status(201).location(`${req.baseUrl}/${orders[0].id}`).json({ ...orders[0], orders, grandTotal });
    } catch (err) {
        if (err instanceof PurchaseError) return res.status(err.status).json({ error: err.message });
        throw err; // anything else is a 500 via the app error handler
    }
});

// GET /api/orders  — the caller's own orders, newest first.
router.get("/", async (req, res) => {
    const items = await findOrdersByBuyer(req.user._id);
    res.json({ items, total: items.length });
});

// GET /api/orders/sold  — orders for the caller's own parts (seller view).
router.get("/sold", async (req, res) => {
    const items = await findOrdersBySeller(req.user._id);
    res.json({ items, total: items.length });
});

router.param("id", (req, res, next, id) => {
    req.orderId = toObjectId(id);
    if (!req.orderId) return res.status(400).json({ error: "Invalid order id" });
    next();
});

// GET /api/orders/:id  — only the order's buyer or seller; anyone else gets 404.
router.get("/:id", async (req, res) => {
    const order = await findOrderForParty(req.user._id, req.orderId);
    if (!order) return res.status(404).json({ error: "Order not found" });
    res.json(order);
});

// PATCH /api/orders/:id/status  { status: "shipped" | "completed" | "cancelled" }
// Seller: pending -> shipped | cancelled, shipped -> completed | cancelled.
// Buyer: pending -> cancelled, shipped -> completed (received).
router.patch("/:id/status", async (req, res) => {
    const status = req.body?.status;
    if (![ORDER_STATUS.SHIPPED, ORDER_STATUS.COMPLETED, ORDER_STATUS.CANCELLED].includes(status)) {
        return res.status(400).json({ error: "status must be one of: shipped, completed, cancelled" });
    }
    try {
        // Cancelling a paid order refunds this order's share first. The request
        // id makes a retry return the same refund instead of a second one.
        let refund;
        if (status === ORDER_STATUS.CANCELLED) {
            const doc = await findOrderDocForParty(req.user._id, req.orderId);
            if (doc?.payment?.status === PAYMENT_STATUS.CAPTURED && doc.status !== ORDER_STATUS.CANCELLED) {
                const result = await refundPayPalCapture(doc.payment.captureId, doc.payment.amountUsd, `refund-${doc._id}`);
                refund = { refundId: result.id };
            }
        }
        res.json(await changeOrderStatus(req.user._id, req.orderId, status, { refund }));
    } catch (err) {
        if (err instanceof PurchaseError) return res.status(err.status).json({ error: err.message });
        if (err instanceof PaymentError) {
            console.error("[paypal] refund failed:", err.cause?.message ?? err.message);
            return res.status(502).json({ error: "PayPal could not refund this order, so it was not cancelled. Try again shortly." });
        }
        throw err;
    }
});

// POST /api/orders/:id/review  { rating: 1-5, comment? }
// Only the buyer, only once, and only after the order is completed.
// 201 order (with its review) | 400 | 404 | 409 not completed / already reviewed
router.post("/:id/review", async (req, res) => {
    const rating = req.body?.rating;
    const rawComment = req.body?.comment ?? "";
    if (!Number.isInteger(rating) || rating < RATING_MIN || rating > RATING_MAX) {
        return res.status(400).json({ error: `rating must be a whole number from ${RATING_MIN} to ${RATING_MAX}` });
    }
    if (typeof rawComment !== "string" || rawComment.trim().length > COMMENT_MAX) {
        return res.status(400).json({ error: `comment must be text of at most ${COMMENT_MAX} characters` });
    }
    try {
        await reviewOrder(req.user._id, req.orderId, { rating, comment: rawComment.trim() });
    } catch (err) {
        if (err instanceof ReviewError) return res.status(err.status).json({ error: err.message });
        throw err;
    }
    res.status(201).json(await findOrderForParty(req.user._id, req.orderId));
});

export default router;
