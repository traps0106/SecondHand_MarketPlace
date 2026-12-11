import { resetCartCount } from './store/cartCount';
import { resetSaved } from './store/savedItems';

// Client-side session: the account and JWT returned by POST /api/auth/login.
// Kept in sessionStorage (cleared when the tab closes). The role here is only
// for choosing what to show; the API re-checks it on every request.
const KEY = 'pm-session';
const TOKEN_KEY = 'pm-token';

export function getCurrentUser() {
    try {
        const raw = sessionStorage.getItem(KEY);
        return raw ? JSON.parse(raw) : null; // { id, name, email, role, isRoot }
    } catch {
        return null;
    }
}

export const getRole = () => getCurrentUser()?.role ?? null;
export const isSignedIn = () => getCurrentUser() !== null;
export const isAdmin = () => getRole() === 'admin';
export const isRootAdmin = () => isAdmin() && getCurrentUser()?.isRoot === true;

export function getToken() {
    try {
        return sessionStorage.getItem(TOKEN_KEY);
    } catch {
        return null;
    }
}

// Headers that identify the caller to the API.
export function authHeaders() {
    const token = getToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
}

export function signIn(user, token) {
    try {
        sessionStorage.setItem(KEY, JSON.stringify(user));
        sessionStorage.setItem(TOKEN_KEY, token);
    } catch {
        /* storage unavailable */
    }
}

export function signOut() {
    resetCartCount();
    resetSaved();
    try {
        sessionStorage.removeItem(KEY);
        sessionStorage.removeItem(TOKEN_KEY);
    } catch {
        /* storage unavailable */
    }
}

// Keeps the stored account (name, account type) in step with what the API returned.
export function updateStoredUser(changes) {
    const user = getCurrentUser();
    if (!user) return;
    try {
        sessionStorage.setItem(KEY, JSON.stringify({ ...user, ...changes }));
    } catch {
        /* storage unavailable */
    }
}

// Where to go after signing in again when a session expired mid-visit.
const RETURN_KEY = 'pm-return-to';

export function rememberReturnPath(path) {
    try {
        if (path && path.startsWith('/') && !path.startsWith('/login')) sessionStorage.setItem(RETURN_KEY, path);
    } catch {
        /* storage unavailable */
    }
}

// The remembered path if it suits this account (admins go back to admin
// pages, everyone else to non-admin pages), otherwise the account's home.
export function takeReturnPath(user) {
    let path = null;
    try {
        path = sessionStorage.getItem(RETURN_KEY);
        sessionStorage.removeItem(RETURN_KEY);
    } catch {
        /* storage unavailable */
    }
    const home = homePathFor(user);
    if (!path) return home;
    const adminPath = path.startsWith('/admin');
    return adminPath === (user.role === 'admin') ? path : home;
}

// Where each kind of account lands after signing in.
export const homePathFor = (user) => (user?.role === 'admin' ? '/admin/dashboard' : '/account/overview');
