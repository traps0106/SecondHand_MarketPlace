import { isSoldOut } from '../utils/format';

// A seller's listing status as they should read it: "Sold" for an active
// listing with no stock left (see isSoldOut); every other status as stored.

export default function ListingStatus({ listing, statusLabel }) {
    if (isSoldOut(listing)) {
        return <span className="status-badge status-sold" title="Every unit has been bought. Add stock in Inventory to sell it again.">Sold</span>;
    }
    return <span className="status-badge">{statusLabel(listing.status)}</span>;
}
