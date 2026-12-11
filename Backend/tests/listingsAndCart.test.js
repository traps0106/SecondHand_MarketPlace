import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import dotenv from "dotenv";

// The seller and cart steps of the demo walkthrough: listing form validation,
// edits going back to review, the My listings search and status filter, and
// changing quantities in the cart.
dotenv.config({ quiet: true });
const TEST_DB = `${process.env.DB_NAME || "marketplace"}_test`;
process.env.DB_NAME = TEST_DB;
process.env.JWT_SECRET = "test-secret-test-secret-test-secret-123456";
process.env.PAYPAL_CLIENT_ID = "";
process.env.MFA_ENCRYPTION_KEY = "0".repeat(64); // test-only key
process.env.RATE_LIMIT_DISABLED = "true";
process.env.BCRYPT_ROUNDS = "4";
process.env.ORDER_SIMULATION = "false";

const { default: app } = await import("../app.js");
const { connectDB, getDB } = await import("../config/db.js");
const { ObjectId } = await import("mongodb");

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

const part = {
    name: "Front brake caliper",
    category: "Brakes & suspension",
    condition: "Used",
    make: "Nissan",
    model: "Sunny",
    year: 2016,
    price: "20.500",
    quantity: 5,
    partNumber: "NS-4410",
};

async function createListing(token, overrides = {}) {
    const res = await call("POST", "/api/seller/listings", { token, body: { ...part, ...overrides } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body;
}

// Stands in for a moderator approving the listing.
async function approve(id) {
    await getDB().collection("listings").updateOne({ _id: new ObjectId(id) }, { $set: { status: "active" } });
}

const statusOf = async (id) =>
    (await getDB().collection("listings").findOne({ _id: new ObjectId(id) })).status;

before(async () => {
    assert.ok(TEST_DB.endsWith("_test"));
    await connectDB();
    await getDB().dropDatabase();
    server = app.listen(0);
    base = `http://127.0.0.1:${server.address().port}`;

    s.sellerToken = await signUp("Sam Seller", "sam@example.com", "seller");
    s.otherSellerToken = await signUp("Olga Other", "olga@example.com", "seller");
    s.buyerToken = await signUp("Bea Buyer", "bea@example.com", "buyer");
});

after(async () => {
    await new Promise((resolve) => server.close(resolve));
    assert.ok(getDB().databaseName.endsWith("_test"));
    await getDB().dropDatabase();
    process.exit(0);
});

describe("listing form validation (walkthrough step 4)", () => {
    test("an empty form is rejected with a message for every required field and nothing is saved", async () => {
        const res = await call("POST", "/api/seller/listings", { token: s.sellerToken, body: {} });
        assert.equal(res.status, 400);
        for (const field of ["name", "category", "condition", "make", "model", "year", "price", "quantity"]) {
            assert.ok(res.body.details[field], `expected an error for ${field}`);
        }
        // Optional fields are not reported as errors.
        assert.equal(res.body.details.description, undefined);
        assert.equal(res.body.details.partNumber, undefined);
        assert.equal(await getDB().collection("listings").countDocuments(), 0);
    });

    test("invalid values are rejected field by field", async () => {
        const cases = [
            [{ name: "   " }, "name", /required/],
            [{ name: "x".repeat(121) }, "name", /at most 120/],
            [{ category: "Tyres" }, "category", /one of/],
            [{ condition: "New" }, "condition", /one of/],
            [{ year: 1900 }, "year", /between/],
            [{ year: 2016.5 }, "year", /whole number/],
            [{ price: "0" }, "price", /more than 0/],
            [{ price: "-5" }, "price", /3 decimal/],
            [{ price: "10.1234" }, "price", /3 decimal/],
            [{ price: "abc" }, "price", /3 decimal/],
            [{ quantity: 0 }, "quantity", /between 1/],
            [{ quantity: -1 }, "quantity", /between/],
            [{ quantity: 10000 }, "quantity", /between/],
            [{ make: { $gt: "" } }, "make", /text/],
        ];
        for (const [override, field, message] of cases) {
            const res = await call("POST", "/api/seller/listings", { token: s.sellerToken, body: { ...part, ...override } });
            assert.equal(res.status, 400, `${JSON.stringify(override)} should be rejected`);
            assert.match(res.body.details[field], message, JSON.stringify(override));
            assert.deepEqual(Object.keys(res.body.details), [field], `only ${field} should fail`);
        }
        assert.equal(await getDB().collection("listings").countDocuments(), 0);
    });

    test("a valid listing is saved trimmed, priced to the fils, and starts in review", async () => {
        const listing = await createListing(s.sellerToken, { name: "  Front brake caliper  ", price: "20.5", status: "active" });
        assert.equal(listing.name, "Front brake caliper");
        assert.equal(listing.price, 20.5);
        assert.equal(listing.status, "pending"); // a client-sent status is ignored
        const stored = await getDB().collection("listings").findOne({ _id: new ObjectId(listing.id) });
        assert.equal(stored.price.toString(), "20.500");

        // Not in the public catalogue until approved.
        assert.equal((await call("GET", `/api/parts/${listing.id}`)).status, 404);
        await getDB().collection("listings").deleteMany({});
    });

    test("an edit with an invalid field changes nothing", async () => {
        const listing = await createListing(s.sellerToken);
        await approve(listing.id);
        const res = await call("PATCH", `/api/seller/listings/${listing.id}`, {
            token: s.sellerToken,
            body: { name: "New name", price: "-1" },
        });
        assert.equal(res.status, 400);
        assert.ok(res.body.details.price);
        const after = await call("GET", `/api/seller/listings/${listing.id}`, { token: s.sellerToken });
        assert.equal(after.body.name, part.name);
        assert.equal(after.body.status, "active");
        assert.equal((await call("PATCH", `/api/seller/listings/${listing.id}`, { token: s.sellerToken, body: {} })).status, 400);
        await getDB().collection("listings").deleteMany({});
    });
});

describe("editing a listing (walkthrough step 5)", () => {
    before(async () => {
        s.listing = await createListing(s.sellerToken);
    });

    test("changing only the stock keeps an approved listing live", async () => {
        await approve(s.listing.id);
        const res = await call("PATCH", `/api/seller/listings/${s.listing.id}`, { token: s.sellerToken, body: { quantity: 9 } });
        assert.equal(res.status, 200);
        assert.equal(res.body.quantity, 9);
        assert.equal(res.body.status, "active");
        const pub = await call("GET", `/api/parts/${s.listing.id}`);
        assert.equal(pub.status, 200);
        assert.equal(pub.body.stock, 9);
    });

    test("changing the details sends it back to review and out of the catalogue", async () => {
        for (const change of [{ price: "18.000" }, { name: "Rear brake caliper" }, { description: "Tested, works" }, { quantity: 3, year: 2017 }]) {
            await approve(s.listing.id);
            const res = await call("PATCH", `/api/seller/listings/${s.listing.id}`, { token: s.sellerToken, body: change });
            assert.equal(res.status, 200, JSON.stringify(change));
            assert.equal(res.body.status, "pending", `${JSON.stringify(change)} should need review`);
            assert.equal((await call("GET", `/api/parts/${s.listing.id}`)).status, 404);
        }
    });

    test("resubmitting a rejected listing clears the moderator's note", async () => {
        await getDB().collection("listings").updateOne(
            { _id: new ObjectId(s.listing.id) },
            { $set: { status: "rejected", moderationNote: "Photo missing" } }
        );
        const mine = await call("GET", `/api/seller/listings/${s.listing.id}`, { token: s.sellerToken });
        assert.equal(mine.body.moderationNote, "Photo missing");

        const res = await call("PATCH", `/api/seller/listings/${s.listing.id}`, { token: s.sellerToken, body: { description: "Photo added" } });
        assert.equal(res.body.status, "pending");
        assert.equal(res.body.moderationNote, "");
    });

    test("a stock-only change does not publish a listing that is still in review", async () => {
        assert.equal(await statusOf(s.listing.id), "pending");
        await call("PATCH", `/api/seller/listings/${s.listing.id}`, { token: s.sellerToken, body: { quantity: 2 } });
        assert.equal(await statusOf(s.listing.id), "pending");
    });

    after(async () => {
        await getDB().collection("listings").deleteMany({});
    });
});

describe("a sold listing is final", () => {
    const buy = (listingId, quantity) =>
        call("POST", "/api/orders", { token: s.buyerToken, body: { items: [{ listingId, quantity }] } });
    const edit = (id, body) => call("PATCH", `/api/seller/listings/${id}`, { token: s.sellerToken, body });

    before(async () => {
        s.soldPart = await createListing(s.sellerToken, { quantity: 2 });
        await approve(s.soldPart.id);
    });

    test("sellers can't set the stock to 0 themselves, so 0 only ever means sold", async () => {
        const res = await edit(s.soldPart.id, { quantity: 0 });
        assert.equal(res.status, 400);
        assert.match(res.body.details.quantity, /between 1/);
        assert.equal((await call("GET", `/api/parts/${s.soldPart.id}`)).body.stock, 2);
    });

    test("a partly sold listing can still be edited", async () => {
        assert.equal((await buy(s.soldPart.id, 1)).status, 201);
        const res = await edit(s.soldPart.id, { quantity: 1 });
        assert.equal(res.status, 200);
        assert.equal(res.body.status, "active");
    });

    test("once the last unit is bought, every kind of change is refused and nothing changes", async () => {
        const order = await buy(s.soldPart.id, 1);
        assert.equal(order.status, 201);
        s.soldOrderId = order.body.id;

        for (const change of [{ quantity: 3 }, { price: "1.000" }, { name: "Renamed" }, { description: "x" }, {}]) {
            const res = await edit(s.soldPart.id, change);
            assert.equal(res.status, 409, JSON.stringify(change));
            assert.equal(res.body.code, "LISTING_SOLD");
        }
        const mine = await call("GET", `/api/seller/listings/${s.soldPart.id}`, { token: s.sellerToken });
        assert.equal(mine.status, 200); // still visible in My listings
        assert.equal(mine.body.name, part.name);
        assert.equal(mine.body.price, 20.5);
        assert.equal(mine.body.quantity, 0);
        assert.equal(mine.body.status, "active");
        assert.equal((await call("GET", `/api/parts/${s.soldPart.id}`)).body.stock, 0);
    });

    test("another seller still gets 403, not a hint that the part is sold", async () => {
        const res = await call("PATCH", `/api/seller/listings/${s.soldPart.id}`, { token: s.otherSellerToken, body: { quantity: 3 } });
        assert.equal(res.status, 403);
    });

    test("if the buyer cancels, the stock comes back and the listing can be edited again", async () => {
        const cancel = await call("PATCH", `/api/orders/${s.soldOrderId}/status`, { token: s.buyerToken, body: { status: "cancelled" } });
        assert.equal(cancel.status, 200);
        const res = await edit(s.soldPart.id, { quantity: 2 });
        assert.equal(res.status, 200);
        assert.equal(res.body.quantity, 2);
    });

    after(async () => {
        await getDB().collection("listings").deleteMany({});
    });
});

describe("My listings search and status filter (walkthrough step 3)", () => {
    before(async () => {
        s.caliper = await createListing(s.sellerToken, { name: "Brake caliper", make: "Nissan", model: "Sunny", partNumber: "NS-4410" });
        s.mirror = await createListing(s.sellerToken, { name: "Side mirror", category: "Mirrors & glass", make: "Toyota", model: "Corolla", partNumber: "TY-77" });
        s.lamp = await createListing(s.sellerToken, { name: "Tail lamp (left)", category: "Lighting", make: "Honda", model: "Civic", partNumber: "" });
        await approve(s.mirror.id);
        // Another seller's listing that matches the same searches.
        await createListing(s.otherSellerToken, { name: "Brake caliper", make: "Toyota" });
    });

    const names = (res) => res.body.items.map((i) => i.name).sort();
    const list = (query = "") => call("GET", `/api/seller/listings${query}`, { token: s.sellerToken });

    test("lists only the caller's own listings, newest first", async () => {
        const res = await list();
        assert.equal(res.status, 200);
        assert.equal(res.body.total, 3);
        assert.deepEqual(res.body.items.map((i) => i.id), [s.lamp.id, s.mirror.id, s.caliper.id]);
    });

    test("search matches name, make, model and part number, ignoring case and spaces around it", async () => {
        assert.deepEqual(names(await list("?search=caliper")), ["Brake caliper"]);
        assert.deepEqual(names(await list("?search=TOYOTA")), ["Side mirror"]);
        assert.deepEqual(names(await list("?search=civic")), ["Tail lamp (left)"]);
        assert.deepEqual(names(await list("?search=ns-44")), ["Brake caliper"]);
        assert.deepEqual(names(await list("?search=%20%20mirror%20")), ["Side mirror"]);
        assert.equal((await list("?search=nothing-like-this")).body.total, 0);
    });

    test("search text is literal, not a pattern", async () => {
        assert.deepEqual(names(await list(`?search=${encodeURIComponent("(left)")}`)), ["Tail lamp (left)"]);
        assert.equal((await list(`?search=${encodeURIComponent(".*")}`)).body.total, 0);
    });

    test("status filter, alone and with search", async () => {
        assert.deepEqual(names(await list("?status=active")), ["Side mirror"]);
        assert.deepEqual(names(await list("?status=pending")), ["Brake caliper", "Tail lamp (left)"]);
        assert.equal((await list("?status=rejected")).body.total, 0);
        assert.deepEqual(names(await list("?status=pending&search=lamp")), ["Tail lamp (left)"]);
        assert.equal((await list("?status=active&search=lamp")).body.total, 0);
    });

    test("unknown statuses, overlong or repeated search terms are refused", async () => {
        assert.equal((await list("?status=sold")).status, 400);
        assert.equal((await list(`?search=${"a".repeat(101)}`)).status, 400);
        assert.equal((await list("?search=a&search=b")).status, 400);
        assert.equal((await call("GET", "/api/seller/listings")).status, 401);
    });

    after(async () => {
        await getDB().collection("listings").deleteMany({});
    });
});

describe("changing quantities in the cart (walkthrough step 2)", () => {
    before(async () => {
        s.cartPart = await createListing(s.sellerToken, { quantity: 4, price: "10.250" });
        await approve(s.cartPart.id);
        s.secondPart = await createListing(s.sellerToken, { name: "Side mirror", quantity: 2, price: "5.000" });
        await approve(s.secondPart.id);
    });

    const cart = (method, path = "", body) => call(method, `/api/cart${path}`, { token: s.buyerToken, body });

    test("adding the same part twice adds up the quantity; totals and the badge count follow", async () => {
        assert.equal((await cart("POST", "/items", { listingId: s.cartPart.id })).status, 201);
        const res = await cart("POST", "/items", { listingId: s.cartPart.id, qty: 2 });
        assert.equal(res.status, 201);
        assert.equal(res.body.items.length, 1);
        assert.equal(res.body.items[0].qty, 3);
        assert.equal(res.body.itemCount, 3);
        assert.equal(res.body.total, 30.75);
    });

    test("adding beyond the stock is refused and the cart is unchanged", async () => {
        const res = await cart("POST", "/items", { listingId: s.cartPart.id, qty: 2 });
        assert.equal(res.status, 409);
        assert.match(res.body.error, /Only 4 in stock \(3 already in your cart\)/);
        assert.equal((await cart("GET")).body.itemCount, 3);
    });

    test("setting an exact quantity, up and down", async () => {
        let res = await cart("PATCH", `/items/${s.cartPart.id}`, { qty: 4 });
        assert.equal(res.status, 200);
        assert.equal(res.body.items[0].qty, 4);
        assert.equal(res.body.total, 41);

        res = await cart("PATCH", `/items/${s.cartPart.id}`, { qty: 1 });
        assert.equal(res.body.items[0].qty, 1);
        assert.equal(res.body.itemCount, 1);
        assert.equal(res.body.total, 10.25);
    });

    test("invalid quantities are refused and leave the cart alone", async () => {
        for (const qty of [0, -1, 1.5, "two", null, 5]) {
            const res = await cart("PATCH", `/items/${s.cartPart.id}`, { qty });
            assert.equal(res.status, qty === 5 ? 409 : 400, `qty ${JSON.stringify(qty)}`);
        }
        assert.equal((await cart("PATCH", "/items/not-an-id", { qty: 1 })).status, 400);
        assert.equal((await cart("PATCH", `/items/${s.secondPart.id}`, { qty: 1 })).status, 404); // not in the cart
        assert.equal((await cart("GET")).body.items[0].qty, 1);
    });

    test("two lines total correctly; removing one keeps the other; clearing empties the cart", async () => {
        await cart("POST", "/items", { listingId: s.secondPart.id, qty: 2 });
        let res = await cart("GET");
        assert.equal(res.body.items.length, 2);
        assert.equal(res.body.itemCount, 3);
        assert.equal(res.body.total, 20.25);

        res = await cart("DELETE", `/items/${s.cartPart.id}`);
        assert.deepEqual(res.body.items.map((i) => i.part.id), [s.secondPart.id]);
        assert.equal(res.body.total, 10);

        res = await cart("DELETE");
        assert.deepEqual(res.body, { items: [], itemCount: 0, total: 0 });
    });

    test("if the seller lowers the stock, the cart caps the line and flags it", async () => {
        await cart("POST", "/items", { listingId: s.cartPart.id, qty: 4 });
        await call("PATCH", `/api/seller/listings/${s.cartPart.id}`, { token: s.sellerToken, body: { quantity: 2 } });
        const res = await cart("GET");
        assert.equal(res.body.items[0].qty, 2);
        assert.equal(res.body.items[0].stockIssue, "reduced");
        assert.equal(res.body.total, 20.5);
    });
});
