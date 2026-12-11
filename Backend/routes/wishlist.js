import { Router } from "express";
import { forbidAdmins } from "../middleware/authorize.js";
import { requireUser } from "../middleware/currentUser.js";
import { addToWishlist, getWishlist, getWishlistIds, removeFromWishlist } from "../repositories/wishlist.js";
import { findPartById, toObjectId } from "../utils/listings.js";

// /api/wishlist: the signed-in buyer's saved items.
const router = Router();

router.use(requireUser, forbidAdmins);

router.param("listingId", (req, res, next, id) => {
    req.listingId = toObjectId(id);
    if (!req.listingId) return res.status(400).json({ error: "Invalid listing id" });
    next();
});

// GET /api/wishlist  -> { items: [{ part, addedAt }], total }
router.get("/", async (req, res) => {
    res.json(await getWishlist(req.user._id));
});

// GET /api/wishlist/ids  -> { ids: [listingId] }  (to mark hearts on Browse)
router.get("/ids", async (req, res) => {
    res.json({ ids: await getWishlistIds(req.user._id) });
});

// PUT /api/wishlist/:listingId  — idempotent: saving twice keeps one entry.
router.put("/:listingId", async (req, res) => {
    const part = await findPartById(req.listingId.toString());
    if (!part) return res.status(404).json({ error: "Listing not found" });
    await addToWishlist(req.user._id, req.listingId);
    res.json(await getWishlist(req.user._id));
});

// DELETE /api/wishlist/:listingId
router.delete("/:listingId", async (req, res) => {
    await removeFromWishlist(req.user._id, req.listingId);
    res.json(await getWishlist(req.user._id));
});

export default router;
