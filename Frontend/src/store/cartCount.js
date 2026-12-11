import { useSyncExternalStore } from 'react';

// The signed-in account's cart, shared by every page so the header badge and
// the hover preview update the moment the cart changes. `bump` increases on
// each change after the first load, which replays the badge's "pop" animation.

let state = { count: 0, bump: 0, loaded: false, cart: null };
const listeners = new Set();

const emit = (next) => {
    state = next;
    listeners.forEach((l) => l());
};

const subscribe = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

const countOf = (cart) => (cart?.items ?? []).reduce((n, item) => n + (item.qty ?? 0), 0);

// Call with any cart the API returned.
export function publishCart(cart) {
    const count = countOf(cart);
    const changed = state.loaded && count !== state.count;
    emit({ count, bump: changed ? state.bump + 1 : state.bump, loaded: true, cart });
}

export function resetCartCount() {
    emit({ count: 0, bump: state.bump, loaded: false, cart: null });
}

export const useCartCount = () => useSyncExternalStore(subscribe, () => state);
