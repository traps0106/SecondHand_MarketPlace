import { useSyncExternalStore } from 'react';

// Which parts the signed-in account has saved, shared by every Save button and
// the Saved items page, so saving or removing anywhere shows everywhere at once.

let state = { ids: new Set(), loaded: false };
let loading = null;
const listeners = new Set();

const emit = (ids) => {
    state = { ids, loaded: true };
    listeners.forEach((l) => l());
};

const subscribe = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

// Loads the saved ids once per sign-in with `fetchIds` (later calls reuse the result).
export function loadSavedIds(fetchIds) {
    if (state.loaded) return Promise.resolve(state.ids);
    loading ??= fetchIds()
        .then((ids) => {
            emit(new Set(ids));
            return state.ids;
        })
        .finally(() => {
            loading = null;
        });
    return loading;
}

// Call with a saved-items list the API returned ({ items: [{ part }] }).
export function publishSavedList(list) {
    emit(new Set((list?.items ?? []).map((i) => i.part.id)));
}

export function resetSaved() {
    state = { ids: new Set(), loaded: false };
    loading = null;
    listeners.forEach((l) => l());
}

export const useSavedIds = () => useSyncExternalStore(subscribe, () => state);
