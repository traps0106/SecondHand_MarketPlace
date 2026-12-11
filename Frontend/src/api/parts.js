import { API } from './config';

async function fetchParts() {
    const res = await fetch(`${API}/api/parts`);
    if (!res.ok) throw new Error('Could not load parts');
    return res.json();
}

// main.jsx starts the catalogue request before React renders, so on the
// landing page the data is on its way while the page code runs. The first
// getParts() takes that request; later calls fetch afresh.
let early = null;
export function prefetchParts() {
    early = fetchParts();
    early.catch(() => {}); // handled by whoever takes it
}

export function getParts() {
    const pending = early;
    early = null;
    return pending ?? fetchParts();
}

// Resolves to null when the part does not exist.
export async function getPart(id) {
    const res = await fetch(`${API}/api/parts/${encodeURIComponent(id)}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error('Could not load part');
    return res.json();
}
