import { API } from './config';
import { rememberReturnPath, signOut } from '../auth';

// Error thrown for any non-2xx response. `details` holds per-field
// validation messages when the server sends them.
export class ApiError extends Error {
    constructor(message, status, details, code) {
        super(message);
        this.name = 'ApiError';
        this.status = status;
        this.details = details ?? null;
        this.code = code ?? null; // machine-readable reason, e.g. INSTRUMENT_DECLINED
    }
}

// Single place where the app talks HTTP. Pages call the functions in
// src/api/* and never fetch directly, so the transport can change freely.
export async function apiRequest(path, { method = 'GET', body, headers } = {}) {
    // FormData (file uploads) is sent as is: the browser sets its multipart header.
    const isForm = body instanceof FormData;
    const res = await fetch(`${API}${path}`, {
        method,
        headers: {
            ...(body !== undefined && !isForm && { 'Content-Type': 'application/json' }),
            ...headers,
        },
        body: body === undefined || isForm ? body : JSON.stringify(body),
    });

    if (res.status === 204) return null;

    const data = await res.json().catch(() => ({}));

    // A signed-in request refused with 401 means the session ended (expired
    // token, or an admin session without its second step). Sign out and go to
    // the sign-in page, coming back here afterwards.
    if (res.status === 401 && headers?.Authorization) {
        rememberReturnPath(window.location.pathname + window.location.search);
        signOut();
        window.location.assign('/login?expired=1');
    }

    if (!res.ok) throw new ApiError(data.error ?? `Request failed (${res.status})`, res.status, data.details, data.code);
    return data;
}
