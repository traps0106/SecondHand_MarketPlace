import { useCallback, useEffect, useRef, useState } from 'react';
import { ConfirmContext } from '../hooks/useConfirm';

// In-page confirmation dialogs, replacing the browser's confirm()/prompt().
//
//   const confirm = useConfirm();   // hooks/useConfirm.js
//   const result = await confirm({ title, message, confirmLabel, tone: 'danger', input: { label, required } });
//   // result: false when cancelled; true, or { value } when an input was asked for.
//
// Built on the native <dialog> element: it traps focus, closes on Escape, and
// returns focus to the button that opened it.

export function ConfirmProvider({ children }) {
    const [request, setRequest] = useState(null); // { options, resolve }
    const confirm = useCallback(
        (options) => new Promise((resolve) => setRequest({ options, resolve })),
        []
    );
    const close = (result) => {
        request?.resolve(result);
        setRequest(null);
    };

    return (
        <ConfirmContext.Provider value={confirm}>
            {children}
            {request && <Dialog options={request.options} onClose={close} />}
        </ConfirmContext.Provider>
    );
}

function Dialog({ options, onClose }) {
    const ref = useRef(null);
    const { title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', tone = 'default', input } = options;
    const [value, setValue] = useState(input?.initial ?? '');
    const [error, setError] = useState('');

    useEffect(() => {
        const dialog = ref.current;
        dialog.showModal();
        return () => dialog.open && dialog.close();
    }, []);

    const submit = (e) => {
        e.preventDefault();
        if (input?.required && !value.trim()) return setError(input.requiredMessage ?? 'This is required');
        if (input?.maxLength && value.trim().length > input.maxLength) return setError(`Keep it to ${input.maxLength} characters`);
        onClose(input ? { value: value.trim() } : true);
    };

    return (
        <dialog ref={ref} className="confirm-dialog" aria-labelledby="confirm-title" aria-describedby="confirm-message"
            onCancel={(e) => { e.preventDefault(); onClose(false); }}
            onClick={(e) => { if (e.target === ref.current) onClose(false); }}>
            <form method="dialog" onSubmit={submit} noValidate>
                <h2 id="confirm-title" className="card-title">{title}</h2>
                {message && <p id="confirm-message" className="card-subtitle">{message}</p>}
                {input && (
                    <div className="form-group">
                        <label htmlFor="confirm-input">{input.label}{!input.required && ' (optional)'}</label>
                        {input.multiline ? (
                            <textarea id="confirm-input" className="form-input" rows={3} value={value} autoFocus
                                maxLength={input.maxLength} placeholder={input.placeholder}
                                onChange={(e) => { setValue(e.target.value); setError(''); }}
                                {...(error && { 'aria-invalid': 'true', 'aria-describedby': 'confirm-input-error' })} />
                        ) : (
                            <input id="confirm-input" className="form-input" value={value} autoFocus
                                maxLength={input.maxLength} placeholder={input.placeholder}
                                onChange={(e) => { setValue(e.target.value); setError(''); }}
                                {...(error && { 'aria-invalid': 'true', 'aria-describedby': 'confirm-input-error' })} />
                        )}
                        {error && <p className="field-error" id="confirm-input-error">⚠ {error}</p>}
                        {input.hint && <p className="field-hint">{input.hint}</p>}
                    </div>
                )}
                <div className="confirm-actions">
                    <button type="button" className="btn-secondary" onClick={() => onClose(false)} autoFocus={!input}>{cancelLabel}</button>
                    <button type="submit" className={tone === 'danger' ? 'btn-danger' : 'btn-primary'}>{confirmLabel}</button>
                </div>
            </form>
        </dialog>
    );
}
