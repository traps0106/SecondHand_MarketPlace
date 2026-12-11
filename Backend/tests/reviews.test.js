import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import dotenv from "dotenv";
import { Decimal128, ObjectId } from "mongodb";

// Seller reviews and ratings, seller contact details and the mobile number.
// Runs in a throw-away "<DB_NAME>_test" database, dropped at the end.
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
const { hashPassword } = await import("../utils/auth.js");
const { ensureReviewIndexes } = await import("../repositories/reviews.js");

const PASSWORD = "correct-horse-battery";
let server;
let base;
const people = {};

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

async function addUser(key, over = {}) {
    const email = `${key}@example.com`;
    const { insertedId } = await getDB().collection("users").insertOne({
        name: key[0].toUpperCase() + key.slice(1), email, passwordHash: await hashPassword(PASSWORD),
        role: "user", accountType: "buyer", status: "active", createdAt: new Date(), ...over,
    });
    const login = await call("POST", "/api/auth/login", { body: { email, password: PASSWORD } });
    people[key] = { id: insertedId, token: login.body.token };
}

async function completedOrder(buyer) {
    const { insertedId: listingId } = await getDB().collection("listings").insertOne({
        sellerId: people.seller.id, title: "Alternator", category: "Electrical", condition: "Used",
        vehicleMake: "Nissan", vehicleModel: "Sunny", vehicleYear: 2016,
        price: Decimal128.fromString("30.000"), quantity: 1, status: "active", createdAt: new Date(),
    });
    const placed = await call("POST", "/api/orders", { token: buyer.token, body: { items: [{ listingId: listingId.toString() }] } });
    assert.equal(placed.status, 201);
    await call("PATCH", `/api/orders/${placed.body.id}/status`, { token: people.seller.token, body: { status: "shipped" } });
    await call("PATCH", `/api/orders/${placed.body.id}/status`, { token: buyer.token, body: { status: "completed" } });
    return { id: placed.body.id, listingId };
}

before(async () => {
    assert.ok(TEST_DB.endsWith("_test"));
    await connectDB();
    await getDB().dropDatabase();
    await ensureReviewIndexes();
    server = app.listen(0);
    base = `http://127.0.0.1:${server.address().port}`;
    await addUser("seller", { accountType: "seller", phone: "+973 3312 3456" });
    await addUser("buyer");
    await addUser("other");
});

after(async () => {
    await new Promise((resolve) => server.close(resolve));
    assert.ok(getDB().databaseName.endsWith("_test"));
    await getDB().dropDatabase();
    process.exit(0);
});

describe("reviews", () => {
    test("a new seller has no rating yet, shown as a count of 0", async () => {
        const profile = await call("GET", `/api/sellers/${people.seller.id}`);
        assert.equal(profile.status, 200);
        assert.deepEqual(profile.body.rating, { average: null, count: 0 });
        assert.deepEqual(profile.body.reviews, []);
    });

    test("an order that is not completed cannot be reviewed", async () => {
        const { insertedId } = await getDB().collection("listings").insertOne({
            sellerId: people.seller.id, title: "Mirror", category: "Body", condition: "Used",
            vehicleMake: "Kia", vehicleModel: "Rio", vehicleYear: 2018, price: Decimal128.fromString("5.000"),
            quantity: 1, status: "active", createdAt: new Date(),
        });
        const placed = await call("POST", "/api/orders", { token: people.buyer.token, body: { items: [{ listingId: insertedId.toString() }] } });
        const res = await call("POST", `/api/orders/${placed.body.id}/review`, { token: people.buyer.token, body: { rating: 5 } });
        assert.equal(res.status, 409);
    });

    test("the buyer rates the seller once; the rating shows on parts, orders and the seller profile", async () => {
        const order = await completedOrder(people.buyer);

        assert.equal((await call("POST", `/api/orders/${order.id}/review`, { token: people.buyer.token, body: { rating: 0 } })).status, 400);
        assert.equal((await call("POST", `/api/orders/${order.id}/review`, { token: people.buyer.token, body: { rating: 4.5 } })).status, 400);
        assert.equal((await call("POST", `/api/orders/${order.id}/review`, { token: people.other.token, body: { rating: 5 } })).status, 404);
        assert.equal((await call("POST", `/api/orders/${order.id}/review`, { token: people.seller.token, body: { rating: 5 } })).status, 404);

        const res = await call("POST", `/api/orders/${order.id}/review`, { token: people.buyer.token, body: { rating: 4, comment: "  Quick and as described  " } });
        assert.equal(res.status, 201);
        assert.equal(res.body.review.rating, 4);
        assert.equal(res.body.review.comment, "Quick and as described");
        assert.deepEqual(res.body.sellerRating, { average: 4, count: 1 });

        const again = await call("POST", `/api/orders/${order.id}/review`, { token: people.buyer.token, body: { rating: 1 } });
        assert.equal(again.status, 409);

        const second = await completedOrder(people.other);
        await call("POST", `/api/orders/${second.id}/review`, { token: people.other.token, body: { rating: 5 } });

        const profile = await call("GET", `/api/sellers/${people.seller.id}`);
        assert.deepEqual(profile.body.rating, { average: 4.5, count: 2 });
        assert.equal(profile.body.reviews.length, 2);
        assert.equal(profile.body.reviews[1].buyer, "Buyer");

        const part = await call("GET", `/api/parts/${second.listingId}`);
        assert.deepEqual(part.body.sellerRating, { average: 4.5, count: 2 });
        const sold = await call("GET", "/api/orders/sold", { token: people.seller.token });
        assert.ok(sold.body.items.every((o) => o.sellerRating.count === 2));
    });
});

describe("seller contact details", () => {
    test("anonymous visitors see the rating but not the email or mobile number", async () => {
        const res = await call("GET", `/api/sellers/${people.seller.id}`);
        assert.equal(res.body.contact, null);
        const junk = await call("GET", `/api/sellers/${people.seller.id}`, { token: "not-a-token" });
        assert.equal(junk.status, 200);
        assert.equal(junk.body.contact, null);
    });

    test("signed-in users see the seller's email and mobile number", async () => {
        const res = await call("GET", `/api/sellers/${people.seller.id}`, { token: people.other.token });
        assert.deepEqual(res.body.contact, { email: "seller@example.com", phone: "+973 3312 3456" });
    });

    test("an order carries the seller's contact details for the buyer", async () => {
        const mine = await call("GET", "/api/orders", { token: people.buyer.token });
        assert.equal(mine.body.items[0].sellerContact.email, "seller@example.com");
        const sold = await call("GET", "/api/orders/sold", { token: people.seller.token });
        assert.ok(sold.body.items.every((o) => o.sellerContact === null), "only the buyer gets contact details");
    });

    test("administrators have no seller profile or rating", async () => {
        const { insertedId } = await getDB().collection("users").insertOne({ name: "Staff", email: "staff@example.com", role: "admin", status: "active" });
        assert.equal((await call("GET", `/api/sellers/${insertedId}`)).status, 404);
        assert.equal((await call("GET", `/api/sellers/${new ObjectId()}`)).status, 404);
        assert.equal((await call("GET", "/api/sellers/nope")).status, 400);
    });
});

describe("mobile number", () => {
    test("is optional at registration and validated", async () => {
        const bad = await call("POST", "/api/auth/register", { body: { name: "P", email: "p@example.com", password: PASSWORD, phone: "call me" } });
        assert.equal(bad.status, 400);
        assert.ok(bad.body.details.phone);
        const ok = await call("POST", "/api/auth/register", { body: { name: "P", email: "p@example.com", password: PASSWORD, phone: "+973 3999 0000" } });
        assert.equal(ok.status, 201);
        assert.equal(ok.body.phone, "+973 3999 0000");
    });

    test("can be set, changed and removed from the profile without touching the name", async () => {
        const t = people.buyer.token;
        const set = await call("PATCH", "/api/auth/me", { token: t, body: { phone: "3312 0000" } });
        assert.equal(set.status, 200);
        assert.equal(set.body.phone, "3312 0000");
        assert.equal(set.body.name, "Buyer");
        assert.equal((await call("PATCH", "/api/auth/me", { token: t, body: { phone: "12" } })).status, 400);
        assert.equal((await call("PATCH", "/api/auth/me", { token: t, body: {} })).status, 400);
        const cleared = await call("PATCH", "/api/auth/me", { token: t, body: { phone: "" } });
        assert.equal(cleared.body.phone, null);
    });
});
