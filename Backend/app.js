import express from "express";
import compression from "compression";
import cors from "cors";
import dotenv from "dotenv";
import helmet from "helmet";
import adminRoutes from "./routes/admin.js";
import authRoutes from "./routes/auth.js";
import cartRoutes from "./routes/cart.js";
import checkoutRoutes from "./routes/checkout.js";
import inviteRoutes from "./routes/invites.js";
import metaRoutes from "./routes/meta.js";
import orderRoutes from "./routes/orders.js";
import partRoutes from "./routes/parts.js";
import sellerListingRoutes from "./routes/sellerListings.js";
import sellerRoutes from "./routes/sellers.js";
import sessionRoutes from "./routes/session.js";
import wishlistRoutes from "./routes/wishlist.js";
import { ImageUploadError } from "./services/imgbb.js";

dotenv.config();

const app = express();

// Behind a hosting provider's proxy or load balancer (Render, Railway, Fly.io,
// Heroku...), set TRUST_PROXY to the number of proxies in front of the app
// (usually 1) so req.ip, rate limits and audit logs see the real client IP.
// Leave it unset when the app is reached directly.
if (process.env.TRUST_PROXY) {
    const hops = Number(process.env.TRUST_PROXY);
    app.set("trust proxy", Number.isInteger(hops) ? hops : process.env.TRUST_PROXY);
}
app.disable("x-powered-by");

// Security headers (HSTS, no MIME sniffing, no framing, a strict CSP for API responses).
app.use(helmet());
// gzip/brotli-sized JSON: the catalogue and order lists shrink to a fraction on the wire.
app.use(compression());
app.use(cors({ origin: process.env.CLIENT_ORIGIN || "http://localhost:5173" }));
app.use(express.json({ limit: "100kb" }));

app.get("/", (req, res) => {
    res.json({ status: "ok" });
});

app.use("/api/meta", metaRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/invites", inviteRoutes);
app.use("/api/session", sessionRoutes);
app.use("/api/cart", cartRoutes);
app.use("/api/parts", partRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/checkout", checkoutRoutes);
app.use("/api/wishlist", wishlistRoutes);
app.use("/api/seller/listings", sellerListingRoutes);
app.use("/api/sellers", sellerRoutes);

app.use((req, res) => {
    res.status(404).json({ error: "Route not found" });
});

// Express 5 forwards rejected async handlers here.
app.use((err, req, res, next) => {
    // Malformed JSON bodies are a client error, not a server fault.
    if (err.type === "entity.parse.failed") {
        return res.status(400).json({ error: "Request body is not valid JSON" });
    }
    if (err instanceof ImageUploadError) {
        console.error(err.message, err.cause?.message ?? "");
        return res.status(err.status).json({ error: err.message });
    }
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
});

export default app;
