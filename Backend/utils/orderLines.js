import { toObjectId } from "./listings.js";

const MAX_LINES = 20;
const MAX_QUANTITY = 100;

// Reads { items: [{ listingId, quantity }] }. The buyer always comes from the
// JWT, and price and title always come from the database, never from the body.
// Repeated listings are merged into one line.
export function parseLines(body) {
    const items = body?.items;
    if (!Array.isArray(items) || items.length < 1 || items.length > MAX_LINES) {
        return { error: `items must be a list of 1-${MAX_LINES} lines` };
    }

    const merged = new Map();
    for (const item of items) {
        const listingId = toObjectId(item?.listingId);
        const quantity = item?.quantity ?? 1;
        if (!listingId || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
            return { error: `Each line needs a valid listingId and a whole quantity of 1-${MAX_QUANTITY}` };
        }
        const key = listingId.toString();
        const total = (merged.get(key)?.quantity ?? 0) + quantity;
        if (total > MAX_QUANTITY) return { error: `At most ${MAX_QUANTITY} of one listing per order` };
        merged.set(key, { listingId, quantity: total });
    }
    return { lines: [...merged.values()] };
}
