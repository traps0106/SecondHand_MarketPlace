import { Router } from "express";
import { optionalUser } from "../middleware/currentUser.js";
import { getSellerProfile } from "../repositories/reviews.js";
import { toObjectId } from "../utils/listings.js";

// /api/sellers: public seller profiles (rating and reviews). Signed-in users
// also get the seller's contact details, so they can get in touch.
const router = Router();

// GET /api/sellers/:id
router.get("/:id", optionalUser, async (req, res) => {
    const id = toObjectId(req.params.id);
    if (!id) return res.status(400).json({ error: "Invalid seller id" });
    const profile = await getSellerProfile(id, { withContact: Boolean(req.user) });
    if (!profile) return res.status(404).json({ error: "Seller not found" });
    res.json(profile);
});

export default router;
