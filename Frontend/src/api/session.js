import { authHeaders } from '../auth';
import { apiRequest } from './client';

// POST /api/auth/login -> { token, user }, or for administrators
// { mfaRequired: true, mfaToken } followed by loginWithCode().
export const login = (email, password) =>
    apiRequest('/api/auth/login', { method: 'POST', body: { email, password } });

// Second sign-in step for administrators: the 6-digit authenticator code.
export const loginWithCode = (mfaToken, code) =>
    apiRequest('/api/auth/login/mfa', { method: 'POST', body: { mfaToken, code } });

// POST /api/auth/register. The account is always created as a normal user.
export const register = ({ name, email, password, accountType, phone }) =>
    apiRequest('/api/auth/register', { method: 'POST', body: { name, email, password, accountType, phone } });

// Password reset: the server answers the same whether or not the email exists.
export const forgotPassword = (email) =>
    apiRequest('/api/auth/forgot-password', { method: 'POST', body: { email } });

export const resetPassword = (token, password) =>
    apiRequest('/api/auth/reset-password', { method: 'POST', body: { token, password } });

// Signed-in account operations.
const send = (path, options = {}) => apiRequest(`/api/auth${path}`, { ...options, headers: authHeaders() });

export const getMe = () => send('/me');
export const updateName = (name) => send('/me', { method: 'PATCH', body: { name } });
// { name?, phone? }; phone "" removes the number.
export const updateProfile = (changes) => send('/me', { method: 'PATCH', body: changes });
export const changePassword = (currentPassword, newPassword) =>
    send('/me/password', { method: 'PATCH', body: { currentPassword, newPassword } });
export const deleteMyAccount = (password) => send('/me', { method: 'DELETE', body: { password } });
