import { authHeaders } from '../auth';
import { apiRequest } from './client';

const send = (path, options = {}) => apiRequest(`/api/admin${path}`, { ...options, headers: authHeaders() });

// Users. Role can only be lowered to "user"; admins join by invitation.
export const listUsers = (role) => send(role ? `/users?role=${encodeURIComponent(role)}` : '/users');
export const updateUser = (id, changes) => send(`/users/${encodeURIComponent(id)}`, { method: 'PATCH', body: changes });
export const deleteUser = (id, reason) =>
    send(`/users/${encodeURIComponent(id)}`, { method: 'DELETE', body: reason ? { reason } : undefined });

// Administrator invitations (root administrator only).
export const listInvites = () => send('/invites');
export const sendInvite = (email) => send('/invites', { method: 'POST', body: { email } });
export const resendInvite = (id) => send(`/invites/${encodeURIComponent(id)}/resend`, { method: 'POST' });
export const revokeInvite = (id) => send(`/invites/${encodeURIComponent(id)}`, { method: 'DELETE' });

// Read-only audit trail (any administrator).
export function listAuditLogs({ action = '', page = 1, limit = 25 } = {}) {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (action) params.set('action', action);
    return send(`/audit-logs?${params}`);
}

export const listAuditActions = () => send('/audit-logs/actions');

// Dashboard figures for the last `days` days (7, 30 or 90).
export const getStats = (days = 30) => send(`/stats?days=${days}`);

// Fees and commissions the marketplace earns, for the Revenue page.
export const getRevenue = (days = 30) => send(`/revenue?days=${days}`);

// Listing moderation. Rejecting needs a reason, which the seller sees.
export const listAllListings = (status = '') => send(status ? `/listings?status=${encodeURIComponent(status)}` : '/listings');
export const countPendingListings = () => send('/listings/pending-count');
export const moderateListing = (id, status, reason) =>
    send(`/listings/${encodeURIComponent(id)}`, { method: 'PATCH', body: reason ? { status, reason } : { status } });
export const deleteListing = (id) => send(`/listings/${encodeURIComponent(id)}`, { method: 'DELETE' });
