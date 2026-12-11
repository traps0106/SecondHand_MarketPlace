import { authHeaders } from '../auth';
import { apiRequest } from './client';

// PayPal checkout. The server creates and captures the PayPal payment; the
// browser only shows PayPal's buttons and reports the buyer's choice.
const send = (path, options = {}) => apiRequest(`/api/checkout${path}`, { ...options, headers: authHeaders() });

// items: [{ listingId, quantity }] -> { checkoutId, paypalOrderId, totalBhd, amount, holdUntil, orders }
export const startCheckout = (items) => send('', { method: 'POST', body: { items } });
export const captureCheckout = (checkoutId) => send(`/${encodeURIComponent(checkoutId)}/capture`, { method: 'POST' });
export const cancelCheckout = (checkoutId) => send(`/${encodeURIComponent(checkoutId)}/cancel`, { method: 'POST' });
