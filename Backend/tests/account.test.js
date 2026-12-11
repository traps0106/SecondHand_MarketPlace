import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import dotenv from "dotenv";
import { Decimal128 } from "mongodb";

// Integration tests (throw-away "<DB_NAME>_test" database, dropped at the end):
// password policy, password reset/change, cart on JWT,
// wishlist, and the order lifecycle (seller view, shipping, cancelling).
dotenv.config({ quiet: true });
const TEST_DB = `${process.env.DB_NAME || "marketplace"}_test_account`;
process.env.DB_NAME = TEST_DB;
process.env.JWT_SECRET = "test-secret-test-secret-test-secret-123456";
process.env.PAYPAL_CLIENT_ID = ""; // these tests use the simulated order flow, whatever .env says
process.env.MFA_ENCRYPTION_KEY = "0".repeat(64); // test-only key
process.env.RATE_LIMIT_DISABLED = "true";
process.env.BCRYPT_ROUNDS = "4";
process.env.ORDER_SIMULATION = "false"; // orders stay where the test puts them
process.env.RESET_LINK_IN_RESPONSE = "true";

const { default: app } = await import("../app.js");
const { connectDB, getDB } = await import("../config/db.js");
const { hashPassword, verifyPassword } = await import("../utils/auth.js");
const bcrypt = (await import("bcryptjs")).default;

const PASSWORD = "correct-horse-battery";
let server;
let base;
const db = () => getDB();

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

async function signUp(name, accountType, password = PASSWORD) {
    const email = `${name.toLowerCase()}@example.com`;
    const res = await call("POST", "/api/auth/register", { body: { name, email, password, accountType } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const login = await call("POST", "/api/auth/login", { body: { email, password } });
    return { id: res.body.id, email, token: login.body.token };
}

async function addListing(sellerId, quantity, over = {}) {
    const { ObjectId } = await import("mongodb");
    const { insertedId } = await db().collection("listings").insertOne({
        sellerId: new ObjectId(sellerId),
        title: "Test part",
        category: "Brakes & suspension",
        condition: "Used",
        vehicleMake: "Toyota",
        vehicleModel: "Camry",
        vehicleYear: 2015,
        price: Decimal128.fromString("10.000"),
        quantity,
        status: "active",
        createdAt: new Date(),
        ...over,
    });
    return insertedId.toString();
}

const stockOf = async (id) => {
    const { ObjectId } = await import("mongodb");
    return (await db().collection("listings").findOne({ _id: new ObjectId(id) })).quantity;
};

const u = {};

before(async () => {
    assert.ok(TEST_DB.endsWith("_test_account"));
    await connectDB();
    await db().dropDatabase();
    server = app.listen(0);
    base = `http://127.0.0.1:${server.address().port}`;
    u.seller = await signUp("Seller", "seller");
    u.seller2 = await signUp("Seller2", "seller");
    u.buyer = await signUp("Buyer", "buyer");
    u.other = await signUp("Other", "buyer");
});

after(async () => {
    await new Promise((resolve) => server.close(resolve));
    assert.ok(getDB().databaseName.endsWith("_test_account"));
    await getDB().dropDatabase();
    process.exit(0);
});

describe("password policy", () => {
    const register = (password) =>
        call("POST", "/api/auth/register", {
            body: { name: "P", email: `p${Math.random().toString(36).slice(2)}@example.com`, password },
        });

    test("rejects fewer than 8 characters", async () => {
        const res = await register("short7!");
        assert.equal(res.status, 400);
        assert.match(res.body.details.password, /at least 8/);
    });

    test("accepts exactly 8 characters with no digits, symbols or capitals", async () => {
        assert.equal((await register("abcdefgh")).status, 201);
    });

    test("accepts spaces, symbols and Unicode; counts characters, not bytes", async () => {
        assert.equal((await register("correct horse battery staple")).status, 201);
        assert.equal((await register("  spaces around  ")).status, 201);
        assert.equal((await register("пароль-密码-🔒🔑🗝️")).status, 201);
        assert.equal((await register("日本語のパスワード")).status, 201); // 9 chars, 27 bytes
        assert.equal((await register("🔒🔒🔒🔒🔒🔒🔒")).status, 400); // 7 characters
    });

    test("long passphrases work and are fully significant (no 72-byte truncation)", async () => {
        const long = "a".repeat(100);
        const user = await signUp("Longpw", "buyer", long);
        assert.ok(user.token);
        const wrong = await call("POST", "/api/auth/login", { body: { email: user.email, password: "a".repeat(99) + "b" } });
        assert.equal(wrong.status, 401);
        assert.equal((await register("a".repeat(129))).status, 400);
    });

    test("hashes created before pre-hashing still log in", async () => {
        const legacy = await bcrypt.hash("old-style-password", 4);
        assert.equal(await verifyPassword("old-style-password", legacy), true);
        assert.equal(await verifyPassword("wrong-password", legacy), false);
        assert.equal(await verifyPassword("whatever", "MOCK_HASH_001"), false);
        assert.equal(await verifyPassword("new-style-password", await hashPassword("new-style-password")), true);
    });

    test("sign in is case-insensitive on email and wrong credentials give one answer", async () => {
        const ok = await call("POST", "/api/auth/login", { body: { email: "BUYER@Example.com", password: PASSWORD } });
        assert.equal(ok.status, 200);
        const a = await call("POST", "/api/auth/login", { body: { email: "buyer@example.com", password: "nope-nope-nope" } });
        const b = await call("POST", "/api/auth/login", { body: { email: "nobody@example.com", password: "nope-nope-nope" } });
        assert.equal(a.status, 401);
        assert.deepEqual(a.body, b.body);
    });
});

describe("change password, delete", () => {
    test("changing the password needs the current one and applies the same rules", async () => {
        const me = await signUp("Changer", "buyer");
        const path = "/api/auth/me/password";
        assert.equal((await call("PATCH", path, { body: {} })).status, 401);
        assert.equal((await call("PATCH", path, { token: me.token, body: { currentPassword: "wrong-wrong", newPassword: "brand new pass" } })).status, 403);
        assert.equal((await call("PATCH", path, { token: me.token, body: { currentPassword: PASSWORD, newPassword: "short" } })).status, 400);
        assert.equal((await call("PATCH", path, { token: me.token, body: { currentPassword: PASSWORD, newPassword: "brand new pass" } })).status, 200);
        assert.equal((await call("POST", "/api/auth/login", { body: { email: me.email, password: PASSWORD } })).status, 401);
        assert.equal((await call("POST", "/api/auth/login", { body: { email: me.email, password: "brand new pass" } })).status, 200);
    });

    test("deleting the account needs the password and removes the user's listings", async () => {
        const me = await signUp("Leaver", "seller");
        const listingId = await addListing(me.id, 2);
        assert.equal((await call("DELETE", "/api/auth/me", { token: me.token, body: { password: "wrong-wrong" } })).status, 403);
        assert.equal((await call("DELETE", "/api/auth/me", { token: me.token, body: { password: PASSWORD } })).status, 204);
        assert.equal((await call("GET", "/api/auth/me", { token: me.token })).status, 401);
        assert.equal(await db().collection("listings").countDocuments({ title: "Test part", quantity: 2, _id: (await import("mongodb")).ObjectId.createFromHexString(listingId) }), 0);
    });
});

describe("password reset", () => {
    test("unknown and known emails get the same answer; only the known one gets a link", async () => {
        const known = await call("POST", "/api/auth/forgot-password", { body: { email: u.buyer.email } });
        const unknown = await call("POST", "/api/auth/forgot-password", { body: { email: "ghost@example.com" } });
        assert.equal(known.status, 200);
        assert.equal(unknown.status, 200);
        assert.equal(known.body.message, unknown.body.message);
        assert.ok(known.body.resetLink);
        assert.equal(unknown.body.resetLink, undefined);
        assert.equal((await call("POST", "/api/auth/forgot-password", { body: { email: "not-an-email" } })).status, 400);
    });

    test("a link works once, enforces the password rules, and the new password signs in", async () => {
        const me = await signUp("Resetter", "buyer");
        const { body } = await call("POST", "/api/auth/forgot-password", { body: { email: me.email } });
        const token = new URL(body.resetLink).searchParams.get("token");

        assert.equal((await call("POST", "/api/auth/reset-password", { body: { token, password: "short" } })).status, 400);
        // a rejected password does not burn the token
        assert.equal((await call("POST", "/api/auth/reset-password", { body: { token, password: "a fresh start 🔑" } })).status, 200);
        assert.equal((await call("POST", "/api/auth/reset-password", { body: { token, password: "another one here" } })).status, 400);

        assert.equal((await call("POST", "/api/auth/login", { body: { email: me.email, password: PASSWORD } })).status, 401);
        assert.equal((await call("POST", "/api/auth/login", { body: { email: me.email, password: "a fresh start 🔑" } })).status, 200);
    });

    test("expired and garbage tokens are rejected; requests are rate limited per account", async () => {
        const me = await signUp("Expirer", "buyer");
        const first = await call("POST", "/api/auth/forgot-password", { body: { email: me.email } });
        const token = new URL(first.body.resetLink).searchParams.get("token");
        // asking again straight away sends no second link
        const again = await call("POST", "/api/auth/forgot-password", { body: { email: me.email } });
        assert.equal(again.body.resetLink, undefined);

        await db().collection("passwordResets").updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
        assert.equal((await call("POST", "/api/auth/reset-password", { body: { token, password: "valid password" } })).status, 400);
        assert.equal((await call("POST", "/api/auth/reset-password", { body: { token: "garbage", password: "valid password" } })).status, 400);
        assert.equal((await call("POST", "/api/auth/reset-password", { body: { password: "valid password" } })).status, 400);
    });
});

describe("cart uses the signed-in account", () => {
    test("X-User-Id no longer works; each account has its own cart", async () => {
        const id = await addListing(u.seller.id, 5);
        const header = await fetch(`${base}/api/cart`, { headers: { "X-User-Id": "someone" } });
        assert.equal(header.status, 401);

        assert.equal((await call("POST", "/api/cart/items", { token: u.buyer.token, body: { listingId: id, qty: 2 } })).status, 201);
        assert.equal((await call("GET", "/api/cart", { token: u.buyer.token })).body.itemCount, 2);
        assert.equal((await call("GET", "/api/cart", { token: u.other.token })).body.itemCount, 0);
    });
});

describe("sellers cannot buy their own listing", () => {
    test("adding to the cart and ordering both return 403 and stock is untouched", async () => {
        const id = await addListing(u.seller.id, 3);
        assert.equal((await call("POST", "/api/cart/items", { token: u.seller.token, body: { listingId: id, qty: 1 } })).status, 403);
        assert.equal((await call("GET", "/api/cart", { token: u.seller.token })).body.itemCount, 0);
        assert.equal((await call("POST", "/api/orders", { token: u.seller.token, body: { items: [{ listingId: id, quantity: 1 }] } })).status, 403);
        assert.equal(await stockOf(id), 3);
    });
});

describe("wishlist", () => {
    test("save, list, repeat safely, remove; another account sees its own list", async () => {
        const id = await addListing(u.seller.id, 1);
        assert.equal((await call("GET", "/api/wishlist")).status, 401);
        assert.equal((await call("PUT", "/api/wishlist/not-an-id", { token: u.buyer.token })).status, 400);
        assert.equal((await call("PUT", "/api/wishlist/aaaaaaaaaaaaaaaaaaaaaaaa", { token: u.buyer.token })).status, 404);

        assert.equal((await call("PUT", `/api/wishlist/${id}`, { token: u.buyer.token })).status, 200);
        const twice = await call("PUT", `/api/wishlist/${id}`, { token: u.buyer.token });
        assert.equal(twice.body.total, 1);
        assert.equal(twice.body.items[0].part.id, id);
        assert.deepEqual((await call("GET", "/api/wishlist/ids", { token: u.buyer.token })).body.ids, [id]);
        assert.equal((await call("GET", "/api/wishlist", { token: u.other.token })).body.total, 0);

        assert.equal((await call("DELETE", `/api/wishlist/${id}`, { token: u.buyer.token })).body.total, 0);
    });
});

describe("orders: seller view, tracking and cancelling", () => {
    const order = (token, lines) => call("POST", "/api/orders", { token, body: { items: lines } });

    test("an order is split per seller; each seller sees only their own", async () => {
        const a = await addListing(u.seller.id, 5, { title: "Part A" });
        const b = await addListing(u.seller2.id, 5, { title: "Part B" });
        const res = await order(u.buyer.token, [{ listingId: a, quantity: 2 }, { listingId: b, quantity: 1 }]);
        assert.equal(res.status, 201);
        assert.equal(res.body.orders.length, 2);
        // 30.000 of parts plus the buyer's 5% service fee on each seller's order.
        assert.equal(res.body.grandTotal, 31.5);
        assert.equal(res.body.orders.reduce((n, o) => n + o.totalAmount, 0), 30);
        assert.deepEqual(res.body.history.map((h) => h.status), ["pending"]);

        const sold = await call("GET", "/api/orders/sold", { token: u.seller.token });
        assert.equal(sold.body.items.length > 0, true);
        assert.ok(sold.body.items.every((o) => o.sellerId === u.seller.id));
        const mine = sold.body.items.find((o) => o.items[0].title === "Part A");
        assert.equal(mine.buyer, "Buyer");
        assert.equal(mine.items.length, 1);
        assert.ok(!JSON.stringify(sold.body).includes("@"), "no email addresses in order data");
    });

    test("only the buyer and seller can read an order", async () => {
        const id = await addListing(u.seller.id, 3);
        const placed = (await order(u.buyer.token, [{ listingId: id, quantity: 1 }])).body;
        assert.equal((await call("GET", `/api/orders/${placed.id}`, { token: u.buyer.token })).status, 200);
        assert.equal((await call("GET", `/api/orders/${placed.id}`, { token: u.seller.token })).status, 200);
        assert.equal((await call("GET", `/api/orders/${placed.id}`, { token: u.other.token })).status, 404);
        assert.equal((await call("GET", `/api/orders/${placed.id}`, { token: u.seller2.token })).status, 404);
        assert.equal((await call("GET", "/api/orders/bad-id", { token: u.buyer.token })).status, 400);
    });

    test("seller ships and completes; the history records each step; others cannot change it", async () => {
        const id = await addListing(u.seller.id, 3);
        const placed = (await order(u.buyer.token, [{ listingId: id, quantity: 1 }])).body;
        const status = (token, s) => call("PATCH", `/api/orders/${placed.id}/status`, { token, body: { status: s } });

        assert.equal((await status(u.other.token, "cancelled")).status, 404);
        assert.equal((await status(u.seller.token, "completed")).status, 409); // must ship first
        assert.equal((await status(u.seller.token, "bogus")).status, 400);
        assert.equal((await status(u.buyer.token, "shipped")).status, 409); // buyers cannot ship

        const shipped = await status(u.seller.token, "shipped");
        assert.equal(shipped.status, 200);
        assert.equal(shipped.body.status, "shipped");
        assert.equal((await status(u.buyer.token, "cancelled")).status, 409); // too late for the buyer
        const done = await status(u.buyer.token, "completed"); // buyer confirms receipt
        assert.equal(done.status, 200);
        assert.deepEqual(done.body.history.map((h) => h.status), ["pending", "shipped", "completed"]);
        assert.equal((await status(u.seller.token, "cancelled")).status, 409); // finished orders are final
    });

    test("cancelling puts the stock back exactly once", async () => {
        const id = await addListing(u.seller.id, 4);
        const placed = (await order(u.buyer.token, [{ listingId: id, quantity: 3 }])).body;
        assert.equal(await stockOf(id), 1);

        const cancel = () => call("PATCH", `/api/orders/${placed.id}/status`, { token: u.buyer.token, body: { status: "cancelled" } });
        const results = await Promise.all([cancel(), cancel(), cancel()]);
        assert.equal(results.filter((r) => r.status === 200).length, 1);
        assert.equal(await stockOf(id), 4);
        assert.equal((await call("GET", `/api/orders/${placed.id}`, { token: u.buyer.token })).body.status, "cancelled");
    });

    test("orders from before tracking existed still load", async () => {
        const { ObjectId } = await import("mongodb");
        const listingId = new ObjectId();
        const { insertedId } = await db().collection("orders").insertOne({
            buyerId: new ObjectId(u.buyer.id),
            items: [{ listingId, title: "Old part", quantity: 1, unitPrice: Decimal128.fromString("5.000") }],
            totalAmount: Decimal128.fromString("5.000"),
            status: "pending",
            createdAt: new Date(),
        });
        const res = await call("GET", `/api/orders/${insertedId}`, { token: u.buyer.token });
        assert.equal(res.status, 200);
        assert.equal(res.body.sellerId, null);
        assert.deepEqual(res.body.history.map((h) => h.status), ["pending"]);
    });
});
