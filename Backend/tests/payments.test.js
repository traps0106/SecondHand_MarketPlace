import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import dotenv from "dotenv";

// PayPal checkout against a simulated PayPal (no network, no real or sandbox
// money): stock holds, server-side capture and amount checks, cancellation,
// expiry and refunds.
dotenv.config({ quiet: true });
const TEST_DB = `${process.env.DB_NAME || "marketplace"}_test`;
process.env.DB_NAME = TEST_DB;
process.env.JWT_SECRET = "test-secret-test-secret-test-secret-123456";
process.env.MFA_ENCRYPTION_KEY = "0".repeat(64); // test-only key
process.env.RATE_LIMIT_DISABLED = "true";
process.env.BCRYPT_ROUNDS = "4";
process.env.PAYPAL_CLIENT_ID = "test-client-id";
process.env.PAYPAL_CLIENT_SECRET = "test-client-secret";
process.env.PAYPAL_ENV = "sandbox";

const { default: app } = await import("../app.js");
const { connectDB, getDB } = await import("../config/db.js");
const { releaseExpiredCheckouts } = await import("../repositories/orders.js");

// ---- Simulated PayPal ----
const realFetch = globalThis.fetch;
const paypal = { orders: new Map(), calls: [], mode: {}, seq: 0 };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const completed = (order, value = order.amount) => ({
    id: order.id,
    status: "COMPLETED",
    payer: { email_address: "sandbox-buyer@example.com" },
    purchase_units: [{ payments: { captures: [{ id: `CAP-${order.id}`, status: "COMPLETED", amount: { currency_code: "USD", value } }] } }],
});

globalThis.fetch = async (url, options = {}) => {
    const u = String(url);
    if (!u.startsWith("https://api-m.sandbox.paypal.com")) return realFetch(url, options);
    const path = new URL(u).pathname;
    const body = options.body && options.headers?.["Content-Type"] === "application/json" ? JSON.parse(options.body) : null;
    paypal.calls.push({ method: options.method, path, body, requestId: options.headers?.["PayPal-Request-Id"] });

    if (path === "/v1/oauth2/token") return json(200, { access_token: "sandbox-token", expires_in: 3600 });
    if (paypal.mode.down) throw new TypeError("fetch failed");

    if (options.method === "POST" && path === "/v2/checkout/orders") {
        const id = `PP-${++paypal.seq}`;
        paypal.orders.set(id, { id, amount: body.purchase_units[0].amount.value, ref: body.purchase_units[0].reference_id });
        return json(201, { id, status: "CREATED" });
    }
    let m = path.match(/^\/v2\/checkout\/orders\/([^/]+)\/capture$/);
    if (m) {
        const order = paypal.orders.get(m[1]);
        if (paypal.mode.declined) return json(422, { name: "UNPROCESSABLE_ENTITY", details: [{ issue: "INSTRUMENT_DECLINED", description: "declined" }] });
        if (paypal.mode.alreadyCaptured) return json(422, { name: "UNPROCESSABLE_ENTITY", details: [{ issue: "ORDER_ALREADY_CAPTURED" }] });
        return json(201, completed(order, paypal.mode.wrongAmount ? "1.00" : order.amount));
    }
    m = path.match(/^\/v2\/checkout\/orders\/([^/]+)$/);
    if (m) return json(200, completed(paypal.orders.get(m[1])));
    m = path.match(/^\/v2\/payments\/captures\/([^/]+)\/refund$/);
    if (m) {
        if (paypal.mode.refundFails) return json(500, { name: "INTERNAL_SERVER_ERROR" });
        return json(201, { id: `REF-${m[1]}`, status: "COMPLETED", amount: body.amount });
    }
    return json(404, { name: "RESOURCE_NOT_FOUND" });
};

// ---- Helpers ----
const PASSWORD = "correct-horse-battery";
let server;
let base;
const s = {};

async function call(method, path, { token, body } = {}) {
    const res = await realFetch(base + path, {
        method,
        headers: {
            ...(body !== undefined && { "Content-Type": "application/json" }),
            ...(token && { Authorization: `Bearer ${token}` }),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function signUp(name, email, accountType = "buyer") {
    await call("POST", "/api/auth/register", { body: { name, email, password: PASSWORD, accountType } });
    return (await call("POST", "/api/auth/login", { body: { email, password: PASSWORD } })).body.token;
}

async function activeListing(token, over = {}) {
    const created = await call("POST", "/api/seller/listings", {
        token,
        body: { name: "Radiator", category: "Engine & cooling", condition: "Used", make: "Kia", model: "Rio", year: 2018, price: "20.500", quantity: 5, ...over },
    });
    await getDB().collection("listings").updateOne({ title: created.body.name, quantity: created.body.quantity }, { $set: { status: "active" } });
    return created.body.id;
}

const stock = async (id) => (await call("GET", `/api/parts/${id}`)).body.stock;
const buy = (token, items) => call("POST", "/api/checkout", { token, body: { items } });

before(async () => {
    assert.ok(TEST_DB.endsWith("_test"));
    await connectDB();
    await getDB().dropDatabase();
    server = app.listen(0);
    base = `http://127.0.0.1:${server.address().port}`;
    s.sellerToken = await signUp("Sally", "sally@example.com", "seller");
    s.seller2Token = await signUp("Omar", "omar@example.com", "seller");
    s.buyerToken = await signUp("Bilal", "bilal@example.com");
    s.otherToken = await signUp("Nora", "nora@example.com");
    s.listing = await activeListing(s.sellerToken);
    s.listing2 = await activeListing(s.seller2Token, { name: "Fan belt", price: "4.000" });
});

beforeEach(() => {
    paypal.mode = {};
});

after(async () => {
    await new Promise((resolve) => server.close(resolve));
    assert.ok(getDB().databaseName.endsWith("_test"));
    await getDB().dropDatabase();
    globalThis.fetch = realFetch;
    process.exit(0);
});

describe("set-up", () => {
    test("both rates are public (5% each by default) and can be changed on the server", async () => {
        const meta = (await call("GET", "/api/meta")).body;
        assert.equal(meta.serviceFeeRate, 0.05);
        assert.equal(meta.sellerCommissionRate, 0.05);
        process.env.SERVICE_FEE_RATE = "0.07";
        process.env.SELLER_COMMISSION_RATE = "5"; // nonsense values fall back to the default
        try {
            const changed = (await call("GET", "/api/meta")).body;
            assert.equal(changed.serviceFeeRate, 0.07);
            assert.equal(changed.sellerCommissionRate, 0.05);
        } finally {
            delete process.env.SERVICE_FEE_RATE;
            delete process.env.SELLER_COMMISSION_RATE;
        }
    });

    test("the public settings expose the client id (never the secret) and the dollar rate", async () => {
        const meta = await call("GET", "/api/meta");
        assert.equal(meta.body.payments.provider, "paypal");
        assert.equal(meta.body.payments.environment, "sandbox");
        assert.equal(meta.body.payments.clientId, "test-client-id");
        assert.ok(!JSON.stringify(meta.body).includes("test-client-secret"));
    });

    test("orders can't be placed without paying while PayPal is on", async () => {
        const res = await call("POST", "/api/orders", { token: s.buyerToken, body: { items: [{ listingId: s.listing, quantity: 1 }] } });
        assert.equal(res.status, 409);
        assert.equal(res.body.code, "PAYMENT_REQUIRED");
    });
});

describe("paying", () => {
    test("checkout holds the stock and creates one PayPal order in US dollars", async () => {
        const res = await buy(s.buyerToken, [{ listingId: s.listing, quantity: 2 }]);
        assert.equal(res.status, 201, JSON.stringify(res.body));
        // 41.000 of parts + 5% service fee (2.050) = 43.050 BHD, charged as 43.05 / 0.376 = USD 114.49.
        assert.equal(res.body.subtotalBhd, 41);
        assert.equal(res.body.serviceFeeBhd, 2.05);
        assert.equal(res.body.serviceFeeRate, 0.05);
        assert.equal(res.body.totalBhd, 43.05);
        assert.deepEqual(res.body.amount, { currency: "USD", value: "114.49" });
        assert.equal(res.body.orders[0].totalAmount, 41);
        assert.equal(res.body.orders[0].serviceFee, 2.05);
        assert.equal(res.body.orders[0].buyerTotal, 43.05);
        assert.equal(res.body.orders[0].sellerCommission, undefined); // the buyer never sees the seller's commission
        assert.equal(res.body.orders[0].status, "awaiting_payment");
        assert.equal(await stock(s.listing), 3);
        const created = paypal.calls.find((c) => c.path === "/v2/checkout/orders");
        assert.equal(created.body.purchase_units[0].amount.value, "114.49");
        assert.match(created.body.purchase_units[0].description, /5% service fee/);
        assert.equal(created.body.intent, "CAPTURE");
        s.checkout = res.body;

        // Sellers don't see unpaid checkouts.
        const sold = await call("GET", "/api/orders/sold", { token: s.sellerToken });
        assert.equal(sold.body.items.length, 0);
        assert.equal((await call("GET", `/api/orders/${res.body.orders[0].id}`, { token: s.sellerToken })).status, 404);
    });

    test("another account can't see or pay someone else's checkout", async () => {
        assert.equal((await call("GET", `/api/checkout/${s.checkout.checkoutId}`, { token: s.otherToken })).status, 404);
        assert.equal((await call("POST", `/api/checkout/${s.checkout.checkoutId}/capture`, { token: s.otherToken })).status, 404);
    });

    test("a declined payment keeps the checkout open to try again", async () => {
        paypal.mode.declined = true;
        const res = await call("POST", `/api/checkout/${s.checkout.checkoutId}/capture`, { token: s.buyerToken });
        assert.equal(res.status, 402);
        assert.equal(res.body.code, "INSTRUMENT_DECLINED");
        assert.equal((await call("GET", `/api/checkout/${s.checkout.checkoutId}`, { token: s.buyerToken })).body.orders[0].status, "awaiting_payment");
    });

    test("a capture for the wrong amount is refunded in full and the checkout closed", async () => {
        const startStock = await stock(s.listing);
        const other = await buy(s.buyerToken, [{ listingId: s.listing, quantity: 1 }]);
        paypal.mode.wrongAmount = true;
        const res = await call("POST", `/api/checkout/${other.body.checkoutId}/capture`, { token: s.buyerToken });
        assert.equal(res.status, 402);
        assert.equal(res.body.code, "PAYMENT_NOT_CONFIRMED");
        const refund = paypal.calls.filter((c) => c.path.endsWith("/refund")).at(-1);
        assert.deepEqual(refund.body.amount, { currency_code: "USD", value: "1.00" });
        const view = await call("GET", `/api/checkout/${other.body.checkoutId}`, { token: s.buyerToken });
        assert.equal(view.body.orders[0].status, "cancelled");
        assert.equal(await stock(s.listing), startStock);
    });

    test("the server captures the payment and the orders become paid; repeating is harmless", async () => {
        const res = await call("POST", `/api/checkout/${s.checkout.checkoutId}/capture`, { token: s.buyerToken });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.equal(res.body.status, "paid");
        const [order] = res.body.orders;
        assert.equal(order.status, "pending");
        assert.equal(order.payment.status, "captured");
        assert.equal(order.payment.captureId, `CAP-${s.checkout.paypalOrderId}`);
        const captures = paypal.calls.filter((c) => c.path.endsWith("/capture"));
        assert.equal(captures.at(-1).requestId, `capture-${s.checkout.checkoutId}`);

        const before = paypal.calls.length;
        const again = await call("POST", `/api/checkout/${s.checkout.checkoutId}/capture`, { token: s.buyerToken });
        assert.equal(again.status, 200);
        assert.equal(paypal.calls.length, before); // answered from our records, PayPal not called again

        // The seller sees the sale, the 5% commission and what they earn.
        const sold = await call("GET", "/api/orders/sold", { token: s.sellerToken });
        assert.equal(sold.body.items.length, 1);
        assert.equal(sold.body.items[0].totalAmount, 41);
        assert.equal(sold.body.items[0].sellerCommission, 2.05);
        assert.equal(sold.body.items[0].sellerCommissionRate, 0.05);
        assert.equal(sold.body.items[0].sellerEarnings, 38.95);
        s.paidOrder = order;
    });

    test("an already-captured PayPal order is read back instead of failing", async () => {
        const res = await buy(s.buyerToken, [{ listingId: s.listing, quantity: 1 }]);
        paypal.mode.alreadyCaptured = true;
        const cap = await call("POST", `/api/checkout/${res.body.checkoutId}/capture`, { token: s.buyerToken });
        assert.equal(cap.status, 200);
        assert.equal(cap.body.status, "paid");
    });

    test("a purchase from two sellers is one PayPal payment split into two orders", async () => {
        const res = await buy(s.buyerToken, [{ listingId: s.listing, quantity: 1 }, { listingId: s.listing2, quantity: 1 }]);
        assert.equal(res.status, 201);
        assert.equal(res.body.orders.length, 2);
        // 20.500 + 4.000 of parts; 5% fees 1.025 + 0.200, one per seller order.
        assert.equal(res.body.subtotalBhd, 24.5);
        assert.equal(res.body.serviceFeeBhd, 1.225);
        assert.equal(res.body.totalBhd, 25.725);
        const shares = res.body.orders.map((o) => Number(o.payment.amountUsd));
        assert.equal(Math.round(shares.reduce((a, b) => a + b, 0) * 100), Math.round(Number(res.body.amount.value) * 100));
        await call("POST", `/api/checkout/${res.body.checkoutId}/cancel`, { token: s.buyerToken });
    });
});

describe("simulated delivery after payment", () => {
    test("the courier counts from when the order was paid, not from when checkout started", async () => {
        const res = await buy(s.buyerToken, [{ listingId: s.listing2, quantity: 1 }]);
        // Paying took a minute, far longer than the courier's ship delay.
        await getDB().collection("orders").updateMany(
            { "payment.checkoutId": res.body.checkoutId },
            { $set: { createdAt: new Date(Date.now() - 60_000), "statusHistory.0.at": new Date(Date.now() - 60_000) } }
        );
        const paid = await call("POST", `/api/checkout/${res.body.checkoutId}/capture`, { token: s.buyerToken });
        const [order] = paid.body.orders;
        assert.equal(order.status, "pending"); // not shipped the instant it was paid
        assert.equal(order.nextStep.status, "shipped");
        assert.ok(new Date(order.nextStep.at) > new Date(order.payment.capturedAt));

        const view = await call("GET", `/api/orders/${order.id}`, { token: s.buyerToken });
        assert.equal(view.body.status, "pending");
    });
});

describe("not paying", () => {
    test("cancelling at PayPal releases the stock and closes the checkout", async () => {
        const startStock = await stock(s.listing);
        const res = await buy(s.buyerToken, [{ listingId: s.listing, quantity: 1 }]);
        assert.equal(await stock(s.listing), startStock - 1);
        const cancel = await call("POST", `/api/checkout/${res.body.checkoutId}/cancel`, { token: s.buyerToken });
        assert.equal(cancel.body.orders[0].status, "cancelled");
        assert.equal(cancel.body.orders[0].payment.status, "abandoned");
        assert.equal(await stock(s.listing), startStock);
        const late = await call("POST", `/api/checkout/${res.body.checkoutId}/capture`, { token: s.buyerToken });
        assert.equal(late.status, 409);
        assert.equal(late.body.code, "CHECKOUT_CLOSED");
    });

    test("when the time to pay runs out, the stock comes back and payment is refused", async () => {
        const startStock = await stock(s.listing);
        const res = await buy(s.buyerToken, [{ listingId: s.listing, quantity: 2 }]);
        await getDB().collection("orders").updateMany({ "payment.checkoutId": res.body.checkoutId }, { $set: { "payment.holdUntil": new Date(Date.now() - 1000) } });
        assert.equal(await releaseExpiredCheckouts(), 1);
        assert.equal(await stock(s.listing), startStock);
        const view = await call("GET", `/api/checkout/${res.body.checkoutId}`, { token: s.buyerToken });
        assert.equal(view.body.orders[0].payment.status, "expired");
        assert.equal((await call("POST", `/api/checkout/${res.body.checkoutId}/capture`, { token: s.buyerToken })).status, 409);
    });

    test("if PayPal is unreachable, nothing is held and nothing is charged", async () => {
        const startStock = await stock(s.listing);
        paypal.mode.down = true;
        const res = await buy(s.buyerToken, [{ listingId: s.listing, quantity: 1 }]);
        assert.equal(res.status, 502);
        assert.equal(await stock(s.listing), startStock);
    });
});

describe("refunds", () => {
    test("if PayPal can't refund, the paid order is not cancelled", async () => {
        paypal.mode.refundFails = true;
        const res = await call("PATCH", `/api/orders/${s.paidOrder.id}/status`, { token: s.buyerToken, body: { status: "cancelled" } });
        assert.equal(res.status, 502);
        const order = await call("GET", `/api/orders/${s.paidOrder.id}`, { token: s.buyerToken });
        assert.equal(order.body.status, "pending");
        assert.equal(order.body.payment.status, "captured");
    });

    test("cancelling a paid order refunds exactly that order and returns the stock", async () => {
        const startStock = await stock(s.listing);
        const res = await call("PATCH", `/api/orders/${s.paidOrder.id}/status`, { token: s.sellerToken, body: { status: "cancelled" } });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.equal(res.body.status, "cancelled");
        assert.equal(res.body.payment.status, "refunded");
        assert.ok(res.body.payment.refundId);
        const refund = paypal.calls.filter((c) => c.path.endsWith("/refund")).at(-1);
        assert.deepEqual(refund.body.amount, { currency_code: "USD", value: "114.49" }); // items and service fee
        assert.equal(refund.requestId, `refund-${s.paidOrder.id}`);
        assert.equal(await stock(s.listing), startStock + 2);
    });
});

describe("without PayPal credentials", () => {
    test("checkout is unavailable and the simulated order flow is used", async () => {
        delete process.env.PAYPAL_CLIENT_ID;
        try {
            const res = await buy(s.buyerToken, [{ listingId: s.listing, quantity: 1 }]);
            assert.equal(res.status, 503);
            assert.equal(res.body.code, "PAYMENTS_DISABLED");
            assert.equal((await call("GET", "/api/meta")).body.payments, null);
            const order = await call("POST", "/api/orders", { token: s.buyerToken, body: { items: [{ listingId: s.listing, quantity: 1 }] } });
            assert.equal(order.status, 201);
        } finally {
            process.env.PAYPAL_CLIENT_ID = "test-client-id";
        }
    });
});
