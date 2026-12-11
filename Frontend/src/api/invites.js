import { apiRequest } from './client';

// Public endpoints behind an administrator invitation link. The token is
// always sent in the request body, never in a URL.
const post = (path, body) => apiRequest(`/api/invites${path}`, { method: 'POST', body });

export const lookupInvite = (token) => post('/lookup', { token });
export const startEnrollment = (token) => post('/enroll', { token });
export const acceptInvite = ({ token, name, password, code }) => post('/accept', { token, name, password, code });
