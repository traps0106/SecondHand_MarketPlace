import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { isAdmin, isSignedIn, rememberReturnPath } from '../auth';
import { BookmarkIcon } from './Icons';
import { getWishlistIds, saveItem, unsaveItem } from '../api/wishlist';

// One request per page load for "which parts have I saved", shared by every button.
let idsPromise = null;
const loadIds = () => {
    idsPromise ??= getWishlistIds()
        .then((ids) => new Set(ids))
        .catch(() => {
            idsPromise = null;
            return new Set();
        });
    return idsPromise;
};

// "Save" / "Saved" toggle for a part. Signed-out visitors are sent to log in.
export default function SaveButton({ partId, name }) {
    const navigate = useNavigate();
    const [saved, setSaved] = useState(false);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (isSignedIn()) loadIds().then((ids) => setSaved(ids.has(partId)));
    }, [partId]);

    const toggle = async () => {
        if (!isSignedIn()) {
            rememberReturnPath(window.location.pathname + window.location.search);
            return navigate('/login');
        }
        setBusy(true);
        try {
            const ids = await loadIds();
            if (saved) {
                await unsaveItem(partId);
                ids.delete(partId);
            } else {
                await saveItem(partId);
                ids.add(partId);
            }
            setSaved(!saved);
        } catch {
            /* leave the button as it was */
        } finally {
            setBusy(false);
        }
    };

    // Staff accounts don't save items.
    if (isAdmin()) return null;

    return (
        <button
            type="button"
            className="save-button"
            aria-pressed={saved}
            disabled={busy}
            aria-label={`${saved ? 'Remove' : 'Save'} ${name} ${saved ? 'from' : 'to'} saved items`}
            onClick={toggle}
        >
            <BookmarkIcon filled={saved} /> {saved ? 'Saved' : 'Save'}
        </button>
    );
}
