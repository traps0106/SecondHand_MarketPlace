import { authHeaders } from '../auth';
import { apiRequest } from './client';

// The cart belongs to the signed-in account (JWT).
const request = (path, options = {}) => apiRequest(`/api/cart${path}`, { ...options, headers: authHeaders() });

export const getCart = () => request('');
export const addToCart = (listingId, qty = 1) => request('/items', { method: 'POST', body: { listingId, qty } });
export const setCartQty = (partId, qty) => request(`/items/${encodeURIComponent(partId)}`, { method: 'PATCH', body: { qty } });
export const removeFromCart = (partId) => request(`/items/${encodeURIComponent(partId)}`, { method: 'DELETE' });
export const clearCart = () => request('', { method: 'DELETE' });
