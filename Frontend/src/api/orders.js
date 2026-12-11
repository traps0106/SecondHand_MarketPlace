import { authHeaders } from '../auth';
import { apiRequest } from './client';

const send = (path, options = {}) => apiRequest(`/api/orders${path}`, { ...options, headers: authHeaders() });

// items: [{ listingId, quantity }] -> the first order, plus `orders` (one per seller) and `grandTotal`.
export const placeOrder = (items) => send('', { method: 'POST', body: { items } });
export const listMyOrders = () => send('');
export const listSoldOrders = () => send('/sold');
export const getOrder = (id) => send(`/${encodeURIComponent(id)}`);
export const setOrderStatus = (id, status) =>
    send(`/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: { status } });
// Rate the seller of a completed order (once): rating 1-5, optional comment.
export const reviewOrder = (id, rating, comment) =>
    send(`/${encodeURIComponent(id)}/review`, { method: 'POST', body: { rating, comment } });
