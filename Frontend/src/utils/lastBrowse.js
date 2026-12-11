// Browse remembers its current address (filters included) so "Back to browse"
// buttons return to the same results instead of a reset list.
const KEY = 'pm-last-browse';

export function rememberBrowse(search) {
    try {
        sessionStorage.setItem(KEY, `/browse${search}`);
    } catch {
        /* storage unavailable */
    }
}

export function lastBrowse() {
    try {
        return sessionStorage.getItem(KEY) || '/browse';
    } catch {
        return '/browse';
    }
}
