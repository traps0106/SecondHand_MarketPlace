import { authHeaders } from '../auth';
import { apiRequest } from './client';

const send = (path, options = {}) => apiRequest(`/api/admin${path}`, { ...options, headers: authHeaders() });

// Users. Role can only be lowered to "user"; admins join by invitation.
export const listUsers = () => send('/users');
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
