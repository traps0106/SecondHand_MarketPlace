import { useEffect } from 'react';

// Calls `load` again when the browser tab becomes visible, so admin pages show
// changes made elsewhere (another admin, a seller) without a manual reload.
export default function useAutoRefresh(load) {
    useEffect(() => {
        const onVisible = () => {
            if (document.visibilityState === 'visible') load();
        };
        document.addEventListener('visibilitychange', onVisible);
        return () => document.removeEventListener('visibilitychange', onVisible);
    }, [load]);
}
