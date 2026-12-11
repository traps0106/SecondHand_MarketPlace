import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { isAdmin, isSignedIn, rememberReturnPath } from '../auth';
import { BookmarkIcon } from './Icons';
import { ensureSavedIds, saveItem, unsaveItem } from '../api/wishlist';
import { useSavedIds } from '../store/savedItems';

// "Save" / "Saved" toggle for a part. Signed-out visitors are sent to log in.
// The saved state comes from the shared store, so removing an item on the
// Saved items page (or anywhere else) updates every button at once.
export default function SaveButton({ partId, name }) {
    const navigate = useNavigate();
    const { ids } = useSavedIds();
    const saved = ids.has(partId);
    const [busy, setBusy] = useState(false);
    const signedIn = isSignedIn();

    useEffect(() => {
        if (signedIn) ensureSavedIds().catch(() => {});
    }, [signedIn]);

    const toggle = async () => {
        if (!isSignedIn()) {
            rememberReturnPath(window.location.pathname + window.location.search);
            return navigate('/login');
        }
        setBusy(true);
        try {
            await (saved ? unsaveItem(partId) : saveItem(partId)); // updates the shared store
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
