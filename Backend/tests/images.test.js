import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import dotenv from "dotenv";

// Listing photo uploads. ImgBB is stubbed, so nothing leaves the machine; the
// database is the throw-away "<DB_NAME>_test" one.
dotenv.config({ quiet: true });
const TEST_DB = `${process.env.DB_NAME || "marketplace"}_test`;
process.env.DB_NAME = TEST_DB;
process.env.JWT_SECRET = "test-secret-test-secret-test-secret-123456";
process.env.PAYPAL_CLIENT_ID = ""; // these tests use the simulated order flow, whatever .env says
process.env.MFA_ENCRYPTION_KEY = "0".repeat(64); // test-only key
process.env.RATE_LIMIT_DISABLED = "true";
process.env.BCRYPT_ROUNDS = "4";
process.env.ORDER_SIMULATION = "false"; // orders stay where the test puts them
process.env.IMGBB_API_KEY = "test-key";

const { default: app } = await import("../app.js");
const { connectDB, getClient, getDB } = await import("../config/db.js");

const realFetch = globalThis.fetch;
let uploads = 0;
let hostFails = false;
let lastRequest;
globalThis.fetch = async (url, options) => {
    if (!String(url).startsWith("https://api.imgbb.com/")) return realFetch(url, options);
    lastRequest = { url: String(url), form: options.body, method: options.method };
    if (hostFails === "soft") return Response.json({ success: false, data: { url: "https://i.ibb.co/x.png" } });
    if (hostFails) return Response.json({ error: { message: "nope" } }, { status: 400 });
    uploads += 1;
    return Response.json({ success: true, data: { url: `https://i.ibb.co/test/${uploads}.png` } });
};

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const FIELDS = {
    name: "Test headlight", category: "Lighting", condition: "Used",
    make: "Toyota", model: "Camry", year: "2015", price: "24.500", quantity: "1",
};

let server;
let base;
let token;
let adminToken;

function form(fields, file) {
    const data = new FormData();
    Object.entries(fields).forEach(([k, v]) => data.append(k, v));
    if (file) data.append("image", new Blob([file], { type: "image/png" }), "photo.png");
    return data;
}

async function call(method, path, { auth = token, body } = {}) {
    const isForm = body instanceof FormData;
    const res = await fetch(base + path, {
        method,
        headers: {
            ...(body && !isForm && { "Content-Type": "application/json" }),
            ...(auth && { Authorization: `Bearer ${auth}` }),
        },
        body: !body || isForm ? body : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
}

async function signUp(email) {
    const password = "correct-horse-battery";
    await call("POST", "/api/auth/register", { auth: null, body: { name: "Tester", email, password } });
    const { body } = await call("POST", "/api/auth/login", { auth: null, body: { email, password } });
    return body.token;
}

describe("listing photos", () => {
    before(async () => {
        await connectDB();
        await getDB().dropDatabase();
        server = app.listen(0);
        base = `http://127.0.0.1:${server.address().port}`;
        token = await signUp("photo-seller@example.com");
        const { adminLogin, insertAdmin } = await import("./helpers/admin.js");
        const admin = await insertAdmin({ email: "photo-admin@example.com", password: "photo-admin-password" });
        adminToken = await adminLogin(call, admin.email, "photo-admin-password", admin.secret);
    });

    beforeEach(() => { hostFails = false; });

    after(async () => {
        await getDB().dropDatabase();
        server.close();
        await getClient().close();
        globalThis.fetch = realFetch;
    });

    const create = (fields, file) => call("POST", "/api/seller/listings", { body: form(fields, file) });
    const stored = async () => getDB().collection("listings").countDocuments();

    test("create stores the ImgBB URL on the listing", async () => {
        const res = await create(FIELDS, PNG);
        assert.equal(res.status, 201);
        assert.match(res.body.imageUrl, /^https:\/\/i\.ibb\.co\//);
        const doc = await getDB().collection("listings").findOne({ title: FIELDS.name });
        assert.equal(doc.imageUrl, res.body.imageUrl);
        assert.equal(lastRequest.method, "POST");
        assert.equal(lastRequest.url, "https://api.imgbb.com/1/upload");
        assert.equal(lastRequest.form.get("key"), "test-key");
        const sent = lastRequest.form.get("image");
        assert.equal(sent.name, "photo.png");
        assert.deepEqual(Buffer.from(await sent.arrayBuffer()), PNG);
    });

    test("an image-only update replaces the photo; other updates keep it", async () => {
        const { body: listing } = await create(FIELDS, PNG);
        await getDB().collection("listings").updateMany({}, { $set: { status: "active" } });
        const path = `/api/seller/listings/${listing.id}`;

        const stock = await call("PATCH", path, { body: { quantity: 4 } });
        assert.equal(stock.body.imageUrl, listing.imageUrl);
        assert.equal(stock.body.status, "active");

        const replaced = await call("PATCH", path, { body: form({}, PNG) });
        assert.equal(replaced.status, 200);
        assert.deepEqual(Buffer.from(await lastRequest.form.get("image").arrayBuffer()), PNG);
        assert.notEqual(replaced.body.imageUrl, listing.imageUrl);
        assert.equal(replaced.body.status, "pending");

        await getDB().collection("listings").updateMany({}, { $set: { status: "active" } });
        const shown = await call("GET", `/api/parts/${listing.id}`, { auth: null });
        assert.equal(shown.body.imageUrl, replaced.body.imageUrl);
    });

    test("a client cannot set imageUrl", async () => {
        const res = await call("POST", "/api/seller/listings", { body: { ...FIELDS, imageUrl: "https://evil.example/x.png" } });
        assert.equal(res.status, 201);
        assert.equal(res.body.imageUrl, "");
    });

    test("JPEG and WebP are accepted; GIF, empty and text \"images\" are rejected", async () => {
        assert.equal((await create(FIELDS, Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).status, 201);
        assert.equal((await create(FIELDS, Buffer.from("RIFF0000WEBPVP8 "))).status, 201);
        assert.equal((await create(FIELDS, Buffer.from("GIF89a000000"))).status, 400);
        assert.equal((await create(FIELDS, Buffer.alloc(0))).status, 400);
        assert.equal((await create({ ...FIELDS, image: "C:/photo.png" })).status, 400);
    });

    test("uploads need sign-in and ownership", async () => {
        const { body: listing } = await call("POST", "/api/seller/listings", { body: FIELDS });
        const other = await signUp("photo-other@example.com");
        const count = uploads;
        const path = `/api/seller/listings/${listing.id}`;
        assert.equal((await call("PATCH", path, { auth: null, body: form({}, PNG) })).status, 401);
        assert.equal((await call("PATCH", path, { auth: other, body: form({}, PNG) })).status, 403);
        assert.equal(uploads, count);
    });

    test("bad files and invalid forms never reach ImgBB", async () => {
        const count = uploads;
        assert.equal((await create(FIELDS, Buffer.from("<svg/>"))).status, 400);
        assert.equal((await create(FIELDS, Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]))).status, 413);
        assert.equal((await create({ ...FIELDS, price: "free" }, PNG)).status, 400);
        const { body: listing } = await call("POST", "/api/seller/listings", { body: FIELDS });
        // Administrator accounts cannot use seller routes at all.
        const admin = await call("PATCH", `/api/seller/listings/${listing.id}`, { auth: adminToken, body: form({}, PNG) });
        assert.equal(admin.status, 403);
        assert.equal(uploads, count);
    });

    test("a failed or unconfigured upload saves nothing", async () => {
        const count = await stored();
        hostFails = true;
        const refused = await create(FIELDS, PNG);
        assert.equal(refused.status, 502);
        assert.match(refused.body.error, /nope/);
        hostFails = "soft";
        assert.equal((await create(FIELDS, PNG)).status, 502);
        delete process.env.IMGBB_API_KEY;
        assert.equal((await create(FIELDS, PNG)).status, 503);
        process.env.IMGBB_API_KEY = "test-key";
        assert.equal(await stored(), count);
    });
});
