import { authHeaders } from '../auth';
import { apiRequest } from './client';
import { publishCart } from '../store/cartCount';

// The cart belongs to the signed-in account (JWT).
// Every call returns the updated cart, which also updates the header badge.
const request = (path, options = {}) =>
    apiRequest(`/api/cart${path}`, { ...options, headers: authHeaders() }).then((cart) => {
        if (cart) publishCart(cart);
        return cart;
    });

export const getCart = () => request('');
export const addToCart = (listingId, qty = 1) => request('/items', { method: 'POST', body: { listingId, qty } });
export const setCartQty = (partId, qty) => request(`/items/${encodeURIComponent(partId)}`, { method: 'PATCH', body: { qty } });
export const removeFromCart = (partId) => request(`/items/${encodeURIComponent(partId)}`, { method: 'DELETE' });
export const clearCart = () => request('', { method: 'DELETE' });
