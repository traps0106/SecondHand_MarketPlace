import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import dotenv from "dotenv";

// Admin portal: staff accounts kept out of buying and selling, listing
// moderation with reasons for sellers, user/admin lists and dashboard figures.
dotenv.config({ quiet: true });
const TEST_DB = `${process.env.DB_NAME || "marketplace"}_test`;
process.env.DB_NAME = TEST_DB;
process.env.JWT_SECRET = "test-secret-test-secret-test-secret-123456";
process.env.PAYPAL_CLIENT_ID = ""; // these tests use the simulated order flow, whatever .env says
process.env.MFA_ENCRYPTION_KEY = "0".repeat(64); // test-only key
process.env.RATE_LIMIT_DISABLED = "true";
process.env.BCRYPT_ROUNDS = "4";
process.env.ORDER_SIMULATION = "false"; // orders stay where the test puts them

const { default: app } = await import("../app.js");
const { connectDB, getDB } = await import("../config/db.js");
const { adminLogin, insertAdmin } = await import("./helpers/admin.js");

const PASSWORD = "correct-horse-battery";
let server;
let base;
const s = {};

async function call(method, path, { token, body } = {}) {
    const res = await fetch(base + path, {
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

async function signUp(name, email, accountType) {
    await call("POST", "/api/auth/register", { body: { name, email, password: PASSWORD, accountType } });
    return (await call("POST", "/api/auth/login", { body: { email, password: PASSWORD } })).body.token;
}

const part = { name: "Brake caliper", category: "Brakes & suspension", condition: "Used", make: "Nissan", model: "Sunny", year: 2016, price: "20.500", quantity: 5 };

before(async () => {
    assert.ok(TEST_DB.endsWith("_test"));
    await connectDB();
    await getDB().dropDatabase();
    server = app.listen(0);
    base = `http://127.0.0.1:${server.address().port}`;

    s.sellerToken = await signUp("Sam Seller", "sam@example.com", "seller");
    s.buyerToken = await signUp("Bea Buyer", "bea@example.com", "buyer");
    const root = await insertAdmin({ email: "root@example.com", password: "root-password-123", isRoot: true, name: "Root" });
    s.rootToken = await adminLogin(call, root.email, "root-password-123", root.secret);
    const staff = await insertAdmin({ email: "staff@example.com", password: "staff-password-123", name: "Staff" });
    s.staffToken = await adminLogin(call, staff.email, "staff-password-123", staff.secret);
});

after(async () => {
    await new Promise((resolve) => server.close(resolve));
    assert.ok(getDB().databaseName.endsWith("_test"));
    await getDB().dropDatabase();
    process.exit(0);
});

describe("administrator accounts cannot buy or sell", () => {
    test("cart, orders, saved items and seller listings refuse admins", async () => {
        for (const [method, path, body] of [
            ["GET", "/api/cart"],
            ["POST", "/api/cart/items", { listingId: "aaaaaaaaaaaaaaaaaaaaaaaa", quantity: 1 }],
            ["GET", "/api/orders"],
            ["POST", "/api/orders", { items: [] }],
            ["GET", "/api/wishlist"],
            ["GET", "/api/seller/listings"],
            ["POST", "/api/seller/listings", part],
        ]) {
            const res = await call(method, path, { token: s.staffToken, body });
            assert.equal(res.status, 403, `${method} ${path}`);
            assert.equal(res.body.code, "ADMIN_NOT_ALLOWED");
        }
    });

    test("admins can still browse the public catalogue; normal users are unaffected", async () => {
        assert.equal((await call("GET", "/api/parts", { token: s.staffToken })).status, 200);
        assert.equal((await call("GET", "/api/cart", { token: s.buyerToken })).status, 200);
    });
});

describe("listing moderation", () => {
    before(async () => {
        s.listing = (await call("POST", "/api/seller/listings", { token: s.sellerToken, body: part })).body;
    });

    test("the queue shows the seller and counts what is waiting", async () => {
        const list = await call("GET", "/api/admin/listings?status=pending", { token: s.staffToken });
        assert.equal(list.status, 200);
        const item = list.body.items.find((l) => l.id === s.listing.id);
        assert.deepEqual(item.seller, { name: "Sam Seller", email: "sam@example.com" });
        assert.equal((await call("GET", "/api/admin/listings/pending-count", { token: s.staffToken })).body.pending, 1);
    });

    test("rejecting needs a reason, which the seller then sees", async () => {
        const noReason = await call("PATCH", `/api/admin/listings/${s.listing.id}`, { token: s.staffToken, body: { status: "rejected" } });
        assert.equal(noReason.status, 400);
        assert.ok(noReason.body.details.reason);

        const res = await call("PATCH", `/api/admin/listings/${s.listing.id}`, {
            token: s.staffToken,
            body: { status: "rejected", reason: "Add a photo of the part number" },
        });
        assert.equal(res.status, 200);
        assert.equal(res.body.moderatedBy, "staff@example.com");

        const mine = await call("GET", `/api/seller/listings/${s.listing.id}`, { token: s.sellerToken });
        assert.equal(mine.body.status, "rejected");
        assert.equal(mine.body.moderationNote, "Add a photo of the part number");
        assert.equal((await call("GET", "/api/admin/listings/pending-count", { token: s.staffToken })).body.pending, 0);
    });

    test("approving clears the reason and puts the listing in the catalogue", async () => {
        const res = await call("PATCH", `/api/admin/listings/${s.listing.id}`, { token: s.staffToken, body: { status: "active" } });
        assert.equal(res.status, 200);
        const mine = await call("GET", `/api/seller/listings/${s.listing.id}`, { token: s.sellerToken });
        assert.equal(mine.body.moderationNote, "");
        const parts = await call("GET", "/api/parts");
        assert.ok(JSON.stringify(parts.body).includes(s.listing.id));

        const log = await call("GET", "/api/admin/audit-logs?action=listing.moderated", { token: s.rootToken });
        assert.equal(log.body.items.length, 2);
        assert.ok(log.body.items.some((e) => e.details.reason === "Add a photo of the part number"));
    });
});

describe("user and administrator lists", () => {
    test("role=user lists buyers and sellers only; role=admin lists staff with root first", async () => {
        const users = await call("GET", "/api/admin/users?role=user", { token: s.staffToken });
        assert.deepEqual(users.body.items.map((u) => u.email).sort(), ["bea@example.com", "sam@example.com"]);

        const admins = await call("GET", "/api/admin/users?role=admin", { token: s.staffToken });
        assert.equal(admins.body.items[0].email, "root@example.com");
        assert.equal(admins.body.items[0].isRoot, true);
        assert.equal(admins.body.items.length, 2);
        assert.equal((await call("GET", "/api/admin/users?role=boss", { token: s.staffToken })).status, 400);
    });
});

describe("dashboard figures", () => {
    test("counts users, listings, orders and revenue from the database", async () => {
        const order = await call("POST", "/api/orders", { token: s.buyerToken, body: { items: [{ listingId: s.listing.id, quantity: 2 }] } });
        assert.equal(order.status, 201, JSON.stringify(order.body));

        const res = await call("GET", "/api/admin/stats", { token: s.staffToken });
        assert.equal(res.status, 200);
        const st = res.body;
        assert.deepEqual(
            { total: st.users.total, buyers: st.users.buyers, sellers: st.users.sellers, admins: st.users.admins, newInPeriod: st.users.newInPeriod },
            { total: 2, buyers: 1, sellers: 1, admins: 2, newInPeriod: 2 }
        );
        assert.equal(st.listings.byStatus.active, 1);
        assert.equal(st.orders.total, 1);
        assert.equal(st.orders.inPeriod, 1);
        assert.equal(st.orders.revenueInPeriod, 41); // value of the parts sold
        // The marketplace earns 5% from the buyer and 5% from the seller.
        assert.equal(st.orders.feesInPeriod, 2.05);
        assert.equal(st.orders.commissionsInPeriod, 2.05);
        assert.equal(st.orders.earningsInPeriod, 4.1);
        assert.equal(st.orders.lifetimeEarnings, 4.1);
        assert.equal(st.daily.at(-1).earnings, 4.1);
        assert.equal(st.daily.length, 30);
        assert.equal(st.daily.at(-1).orders, 1);
        assert.equal(st.daily.reduce((n, d) => n + d.signups, 0), 2);
        assert.deepEqual(st.listings.activeByCategory, [{ category: "Brakes & suspension", count: 1 }]);
    });

    test("supports 7 and 90 days, rejects other ranges, and is admin-only", async () => {
        assert.equal((await call("GET", "/api/admin/stats?days=7", { token: s.staffToken })).body.daily.length, 7);
        assert.equal((await call("GET", "/api/admin/stats?days=5", { token: s.staffToken })).status, 400);
        assert.equal((await call("GET", "/api/admin/stats", { token: s.buyerToken })).status, 403);
    });
});

describe("revenue", () => {
    test("reports fees, commissions, what sellers receive and each sale", async () => {
        const res = await call("GET", "/api/admin/revenue", { token: s.staffToken });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        const r = res.body;
        assert.deepEqual(r.rates, { serviceFee: 0.05, sellerCommission: 0.05 });
        assert.deepEqual(r.period, {
            orders: 1, sales: 41, buyerFees: 2.05, sellerCommissions: 2.05,
            earnings: 4.1, buyersPaid: 43.05, paidToSellers: 38.95,
        });
        assert.equal(r.allTime.earnings, 4.1);
        assert.equal(r.inProgress.earnings, 4.1); // not completed yet
        assert.equal(r.settled.earnings, 0);
        assert.equal(r.daily.length, 30);
        assert.equal(r.daily.at(-1).earnings, 4.1);
        assert.equal(r.topSellers[0].seller, "Sam Seller");
        assert.equal(r.topSellers[0].sellerCommissions, 2.05);
        const [sale] = r.transactions;
        assert.equal(sale.seller, "Sam Seller");
        assert.equal(sale.sellerReceives, 38.95);
        assert.equal(sale.buyerPaid, 43.05);
        assert.equal(sale.earnings, 4.1);
    });

    test("leaves cancelled orders out", async () => {
        const [order] = (await call("GET", "/api/orders", { token: s.buyerToken })).body.items;
        const cancel = await call("PATCH", `/api/orders/${order.id}/status`, { token: s.buyerToken, body: { status: "cancelled" } });
        assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
        const r = (await call("GET", "/api/admin/revenue", { token: s.staffToken })).body;
        assert.equal(r.period.orders, 0);
        assert.equal(r.period.earnings, 0);
        assert.equal(r.transactions.length, 0);
    });

    test("supports 7 and 90 days, rejects other ranges, and is admin-only", async () => {
        assert.equal((await call("GET", "/api/admin/revenue?days=90", { token: s.staffToken })).body.daily.length, 90);
        assert.equal((await call("GET", "/api/admin/revenue?days=5", { token: s.staffToken })).status, 400);
        assert.equal((await call("GET", "/api/admin/revenue", { token: s.sellerToken })).status, 403);
    });
});
