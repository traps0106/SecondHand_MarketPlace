import { createContext, useContext } from 'react';

// Shared by <ConfirmProvider> (components/ConfirmDialog.jsx) and the pages that
// ask for confirmation. See ConfirmDialog.jsx for the options.
export const ConfirmContext = createContext(null);

export default function useConfirm() {
    const confirm = useContext(ConfirmContext);
    if (!confirm) throw new Error('useConfirm needs <ConfirmProvider> above it');
    return confirm;
}
