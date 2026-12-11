import { Router } from "express";
import { bhdToUsdCents, centsToUsd, getPaymentHoldMs, getPayPalConfig, getServiceFeeRate, PAYMENT_CURRENCY } from "../config/payments.js";
import { forbidAdmins } from "../middleware/authorize.js";
import { requireUser } from "../middleware/currentUser.js";
import {
    ORDER_STATUS,
    PAYMENT_STATUS,
    PurchaseError,
    attachPayPalOrder,
    findCheckoutDocs,
    markCheckoutPaid,
    ordersApi,
    placeOrder,
    releaseCheckout,
} from "../repositories/orders.js";
import {
    PaymentError,
    capturePayPalOrder,
    completedCapture,
    createPayPalOrder,
    getPayPalOrder,
    refundPayPalCapture,
} from "../services/paypal.js";
import { parseLines } from "../utils/orderLines.js";

// /api/checkout: paying for parts with PayPal (sandbox for this project).
//
//   1. POST /api/checkout { items }      -> reserves the stock, creates the orders
//                                            ("awaiting_payment") and a PayPal order
//   2. the buyer approves in PayPal's window (PayPal JS SDK in the browser)
//   3. POST /api/checkout/:id/capture    -> the SERVER takes the payment, checks
//                                            the amount and marks the orders paid
//   or POST /api/checkout/:id/cancel     -> releases the stock (nothing was charged)
//
// The browser never decides whether something was paid: only a completed
// capture of the expected amount, confirmed by PayPal to the server, does.
const router = Router();

router.use(requireUser, forbidAdmins, (req, res, next) => {
    if (!getPayPalConfig().enabled) {
        return res.status(503).json({ error: "PayPal payments are not set up on this server", code: "PAYMENTS_DISABLED" });
    }
    next();
});

const CHECKOUT_ID = /^[0-9a-f-]{36}$/;

router.param("checkoutId", (req, res, next, id) => {
    if (!CHECKOUT_ID.test(id)) return res.status(404).json({ error: "Checkout not found" });
    req.checkoutId = id;
    next();
});

const toMilli = (bhd) => Math.round(bhd * 1000);

// Sends the checkout's orders back with the totals the page shows.
async function summary(res, status, docs, extra = {}) {
    const orders = await ordersApi(docs, docs[0].buyerId);
    const subtotalBhd = orders.reduce((n, o) => n + toMilli(o.totalAmount), 0) / 1000;
    const serviceFeeBhd = orders.reduce((n, o) => n + toMilli(o.serviceFee), 0) / 1000;
    const totalBhd = orders.reduce((n, o) => n + toMilli(o.buyerTotal), 0) / 1000;
    const cents = docs.reduce((n, d) => n + Math.round(Number(d.payment?.amountUsd ?? 0) * 100), 0);
    res.status(status).json({
        checkoutId: docs[0].payment.checkoutId,
        paypalOrderId: docs[0].payment.paypalOrderId ?? null,
        status: docs.every((d) => d.payment.status === PAYMENT_STATUS.CAPTURED) ? "paid" : docs[0].payment.status,
        subtotalBhd,
        serviceFeeBhd,
        serviceFeeRate: orders[0].serviceFeeRate,
        totalBhd,
        amount: { currency: PAYMENT_CURRENCY, value: centsToUsd(cents) },
        holdUntil: docs[0].payment.holdUntil,
        orders,
        ...extra,
    });
}

// POST /api/checkout  { items: [{ listingId, quantity }] }
router.post("/", async (req, res) => {
    const { lines, error } = parseLines(req.body);
    if (error) return res.status(400).json({ error });

    let created;
    try {
        created = await placeOrder(req.user._id, lines, {
            payment: { provider: "paypal", holdUntil: new Date(Date.now() + getPaymentHoldMs()) },
        });
    } catch (err) {
        if (err instanceof PurchaseError) return res.status(err.status).json({ error: err.message });
        throw err;
    }

    const docs = await findCheckoutDocs(created[0].payment.checkoutId, req.user._id);
    const checkoutId = docs[0].payment.checkoutId;

    // Each order's share in US cents (items + service fee); the PayPal total is
    // their exact sum, and a refund returns exactly that order's share.
    const buyerTotal = (d) => Number(d.totalAmount.toString()) + Number(d.serviceFee?.toString() ?? 0);
    const usdByOrderId = new Map(docs.map((d) => [d._id, centsToUsd(bhdToUsdCents(buyerTotal(d)))]));
    const totalCents = [...usdByOrderId.values()].reduce((n, v) => n + Math.round(Number(v) * 100), 0);
    const parts = docs.flatMap((d) => d.items.map((i) => `${i.title} x${i.quantity}`)).join(", ");

    try {
        const paypalOrder = await createPayPalOrder({
            referenceId: checkoutId,
            amountUsd: centsToUsd(totalCents),
            description: `Parts Market: ${parts} (incl. ${Math.round(getServiceFeeRate() * 100)}% service fee)`,
        });
        await attachPayPalOrder(checkoutId, paypalOrder.id, usdByOrderId);
    } catch (err) {
        // No PayPal order means nothing can be paid: give the stock back now.
        await releaseCheckout(checkoutId, PAYMENT_STATUS.ABANDONED);
        if (err instanceof PaymentError) {
            console.error("[paypal] create order failed:", err.cause?.message ?? err.message);
            return res.status(err.status === 503 ? 503 : 502).json({ error: "PayPal is not available right now. Nothing was charged; please try again." });
        }
        throw err;
    }

    await summary(res, 201, await findCheckoutDocs(checkoutId, req.user._id));
});

// GET /api/checkout/:checkoutId — where a checkout stands (e.g. after a reload).
router.get("/:checkoutId", async (req, res) => {
    const docs = await findCheckoutDocs(req.checkoutId, req.user._id);
    if (!docs.length) return res.status(404).json({ error: "Checkout not found" });
    await summary(res, 200, docs);
});

// POST /api/checkout/:checkoutId/capture — after the buyer approved at PayPal.
router.post("/:checkoutId/capture", async (req, res) => {
    let docs = await findCheckoutDocs(req.checkoutId, req.user._id);
    if (!docs.length) return res.status(404).json({ error: "Checkout not found" });

    // Already paid (a double click or a retry): answer with the same result.
    if (docs.every((d) => d.payment.status === PAYMENT_STATUS.CAPTURED)) return summary(res, 200, docs);

    if (docs.some((d) => d.status !== ORDER_STATUS.AWAITING_PAYMENT)) {
        return res.status(409).json({
            error: "This checkout was cancelled or expired, so nothing was charged. Start checkout again.",
            code: "CHECKOUT_CLOSED",
        });
    }
    if (docs[0].payment.holdUntil <= new Date()) {
        await releaseCheckout(req.checkoutId, PAYMENT_STATUS.EXPIRED);
        return res.status(409).json({
            error: "The time to pay ran out and the parts were released. Nothing was charged. Start checkout again.",
            code: "CHECKOUT_CLOSED",
        });
    }

    const expected = docs.reduce((n, d) => n + Math.round(Number(d.payment.amountUsd) * 100), 0);
    const paypalOrderId = docs[0].payment.paypalOrderId;

    let result;
    try {
        result = await capturePayPalOrder(paypalOrderId, `capture-${req.checkoutId}`);
    } catch (err) {
        if (!(err instanceof PaymentError)) throw err;
        if (err.issue === "ORDER_ALREADY_CAPTURED") {
            result = await getPayPalOrder(paypalOrderId); // captured earlier: read the result
        } else if (err.issue === "INSTRUMENT_DECLINED") {
            // PayPal's guidance: let the buyer choose another funding source.
            return res.status(402).json({ error: "PayPal declined that payment method. Choose another one.", code: "INSTRUMENT_DECLINED" });
        } else {
            console.error("[paypal] capture failed:", err.cause?.message ?? err.message);
            return res.status(502).json({ error: "PayPal could not take the payment. Nothing was charged; please try again." });
        }
    }

    const capture = completedCapture(result);
    if (!capture) {
        // Not completed (e.g. held for review by PayPal): no money taken yet.
        console.error(`[paypal] capture for checkout ${req.checkoutId} not completed: ${result?.status}`);
        return res.status(402).json({ error: "PayPal has not completed the payment. Please try again.", code: "PAYMENT_NOT_CONFIRMED" });
    }
    const paid = Math.round(Number(capture.amount?.value) * 100);
    if (capture.amount?.currency_code !== PAYMENT_CURRENCY || paid !== expected) {
        // Money was taken but not the amount we asked for: give it back in
        // full and close the checkout, rather than leave the buyer charged.
        console.error(`[paypal] capture for checkout ${req.checkoutId} was ${capture.amount?.value} ${capture.amount?.currency_code}, expected ${centsToUsd(expected)}: refunding`);
        try {
            await refundPayPalCapture(capture.id, capture.amount.value, `refund-mismatch-${req.checkoutId}`);
        } catch (err) {
            console.error("[paypal] REFUND OF MISMATCHED CAPTURE FAILED, refund manually:", capture.id, err.message);
        }
        await releaseCheckout(req.checkoutId, PAYMENT_STATUS.ABANDONED);
        return res.status(402).json({
            error: "The payment didn't match your order, so it was refunded in full and the order was cancelled. Please check out again.",
            code: "PAYMENT_NOT_CONFIRMED",
        });
    }

    await markCheckoutPaid(req.checkoutId, { captureId: capture.id, payerEmail: result.payer?.email_address });
    docs = await findCheckoutDocs(req.checkoutId, req.user._id);
    await summary(res, 200, docs);
});

// POST /api/checkout/:checkoutId/cancel — the buyer closed PayPal without paying.
router.post("/:checkoutId/cancel", async (req, res) => {
    const docs = await findCheckoutDocs(req.checkoutId, req.user._id);
    if (!docs.length) return res.status(404).json({ error: "Checkout not found" });
    await releaseCheckout(req.checkoutId, PAYMENT_STATUS.ABANDONED);
    await summary(res, 200, await findCheckoutDocs(req.checkoutId, req.user._id));
});

export default router;
