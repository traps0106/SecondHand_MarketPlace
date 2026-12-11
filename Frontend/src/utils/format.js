// Display formatting shared across pages.

// BHD uses 3 decimal places (fils).
export const formatAmount = (n) => Number(n).toFixed(3);
export const formatBHD = (n) => `BHD ${formatAmount(n)}`;

export const yearRange = (p) => (p.yearFrom === p.yearTo ? `${p.yearFrom}` : `${p.yearFrom}–${p.yearTo}`);

export const formatDate = (d) =>
    new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

// An active listing whose last unit has been bought. It is off the marketplace
// until the seller adds stock again (Inventory), which puts it back on sale,
// so it is shown as "Sold" rather than stored as a status of its own.
export const isSoldOut = (listing) => listing.status === 'active' && listing.quantity < 1;

// Order status as shown to people (the API uses awaiting_payment | pending | shipped | completed | cancelled).
export const ORDER_STATUS_LABELS = {
    awaiting_payment: 'Awaiting payment',
    pending: 'Processing',
    shipped: 'Shipped',
    completed: 'Completed',
    cancelled: 'Cancelled',
};
export const orderStatusLabel = (s) => ORDER_STATUS_LABELS[s] ?? s;

// "PM-" + the last 6 characters of the id, e.g. PM-3F9A1C.
export const orderNumber = (id) => `PM-${String(id).slice(-6).toUpperCase()}`;

export const formatDateTime = (d) =>
    new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

// Same rule as the server: optional; digits, spaces, + - ( ), 7-15 digits.
export function phoneProblem(phone) {
    const value = phone.trim();
    if (!value) return '';
    const digits = value.replace(/\D/g, '').length;
    if (!/^\+?[0-9 ()-]+$/.test(value) || digits < 7 || digits > 15) return 'Enter a valid mobile number, e.g. +973 3312 3456';
    return '';
}

// Same rule as the server: at least 8 characters (counted as characters, not bytes), nothing else required.
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
export function passwordProblem(password) {
    const length = [...password].length;
    if (length < PASSWORD_MIN_LENGTH) return `Use at least ${PASSWORD_MIN_LENGTH} characters`;
    if (length > PASSWORD_MAX_LENGTH) return `Use at most ${PASSWORD_MAX_LENGTH} characters`;
    return '';
}

// PayPal charges in US dollars (BHD isn't supported). `rate` comes from /api/meta.
export const formatUSD = (n) => `USD ${Number(n).toFixed(2)}`;
export const bhdToUsd = (bhd, rate) => Math.round(bhd * rate * 100) / 100;
