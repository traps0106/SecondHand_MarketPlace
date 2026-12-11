import { authHeaders } from '../auth';
import { loadSavedIds, publishSavedList } from '../store/savedItems';
import { apiRequest } from './client';

const send = (path, options = {}) => apiRequest(`/api/wishlist${path}`, { ...options, headers: authHeaders() });

// Every call that returns the saved list also updates the shared saved-items
// store, so Save buttons on every page reflect it immediately.
const publish = (list) => {
    publishSavedList(list);
    return list;
};

export const getWishlist = () => send('').then(publish);
export const getWishlistIds = () => send('/ids').then((r) => r.ids);
export const ensureSavedIds = () => loadSavedIds(getWishlistIds);
export const saveItem = (listingId) => send(`/${encodeURIComponent(listingId)}`, { method: 'PUT' }).then(publish);
export const unsaveItem = (listingId) => send(`/${encodeURIComponent(listingId)}`, { method: 'DELETE' }).then(publish);
