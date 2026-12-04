import { authHeaders } from '../auth';
import { apiRequest } from './client';

// Seller listing operations. Pages use these functions only, so the data
// source behind them (REST today) can change without touching any page.
const BASE = '/api/seller/listings';

const send = (path, options = {}) => apiRequest(`${BASE}${path}`, { ...options, headers: authHeaders() });

export function listMyListings({ search = '', status = '' } = {}) {
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (status) params.set('status', status);
    const query = params.toString();
    return send(query ? `?${query}` : '');
}

export const getMyListing = (id) => send(`/${encodeURIComponent(id)}`);

// With an image file the request goes as multipart/form-data, otherwise JSON.
function toBody(fields, image) {
    if (!image) return fields;
    const form = new FormData();
    Object.entries(fields).forEach(([name, value]) => form.append(name, value));
    form.append('image', image);
    return form;
}

export const createListing = (listing, image) => send('', { method: 'POST', body: toBody(listing, image) });

// Send only the fields that changed.
export const updateListing = (id, changes, image) =>
    send(`/${encodeURIComponent(id)}`, { method: 'PATCH', body: toBody(changes, image) });

export const updateListingQuantity = (id, quantity) => updateListing(id, { quantity });

export const deleteListing = (id) => send(`/${encodeURIComponent(id)}`, { method: 'DELETE' });
