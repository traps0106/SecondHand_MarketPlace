import { useEffect } from 'react';
import useAutoRefresh from './useAutoRefresh';

// Orders move on by themselves (simulated courier): the API says when the next
// step is due in `order.nextStep.at`. This reloads just after the earliest one,
// so a page shows "Shipped" and then "Completed" without a manual refresh.
// It also reloads when the tab becomes visible again.
export default function useOrderUpdates(orders, reload) {
    useEffect(() => {
        const due = (orders ?? [])
            .filter((o) => o.nextStep)
            .map((o) => new Date(o.nextStep.at).getTime());
        if (!due.length) return undefined;
        // A little after the due time; capped so a clock difference with the server can't stall it.
        const wait = Math.min(Math.max(Math.min(...due) - Date.now(), 0) + 1000, 30_000);
        const timer = setTimeout(reload, wait);
        return () => clearTimeout(timer);
    }, [orders, reload]);

    useAutoRefresh(reload);
}
