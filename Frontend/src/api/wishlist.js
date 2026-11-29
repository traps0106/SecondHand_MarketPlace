import { authHeaders } from '../auth';
import { apiRequest } from './client';

const send = (path, options = {}) => apiRequest(`/api/wishlist${path}`, { ...options, headers: authHeaders() });

export const getWishlist = () => send('');
export const getWishlistIds = () => send('/ids').then((r) => r.ids);
export const saveItem = (listingId) => send(`/${encodeURIComponent(listingId)}`, { method: 'PUT' });
export const unsaveItem = (listingId) => send(`/${encodeURIComponent(listingId)}`, { method: 'DELETE' });
