import React, { useState } from 'react';
import { getCurrentUser, updateStoredUser } from '../../auth';
import { updateName } from '../../api/session';

export default function PersonalDetails() {
    const user = getCurrentUser();
    const [name, setName] = useState(user?.name ?? '');
    const [nameError, setNameError] = useState('');
    const [message, setMessage] = useState(null);

    const handleSave = async (e) => {
        e.preventDefault();
        setNameError('');
        setMessage(null);
        if (!name.trim()) return setNameError('Name is required');
        try {
            const updated = await updateName(name.trim());
            updateStoredUser({ name: updated.name });
            setName(updated.name);
            setMessage({ ok: true, text: 'Saved.' });
        } catch (err) {
            setNameError(err.details?.name ?? err.message);
        }
    };

    return (
        <div>
            <div className="card" style={{ maxWidth: '500px' }}>
                <h2 className="card-title">Personal details</h2>
                <p className="card-subtitle">Keep your name up to date. Your email is your sign-in and cannot be changed here.</p>

                {message && (
                    <div className={`banner ${message.ok ? 'banner-success' : ''}`} role={message.ok ? 'status' : 'alert'}>{message.text}</div>
                )}

                <form onSubmit={handleSave} noValidate>
                    <div className="form-group">
                        <label htmlFor="FullName">Name</label>
                        <input id="FullName" type="text" className="form-input" value={name}
                            onChange={(e) => setName(e.target.value)} aria-invalid={nameError ? 'true' : undefined}
                            aria-describedby={nameError ? 'name-error' : undefined} />
                        {nameError && <p className="field-error" id="name-error">⚠ {nameError}</p>}
                    </div>
                    <div className="form-group">
                        <label htmlFor="LinkMail">Email</label>
                        <input id="LinkMail" type="email" className="form-input" value={user?.email ?? ''} readOnly />
                    </div>
                    <div className="inline-actions">
                        <button type="submit" className="btn-primary">Save changes</button>
                        <button type="button" className="btn-secondary" onClick={() => { setName(user?.name ?? ''); setNameError(''); }}>Cancel</button>
                    </div>
                </form>
            </div>
        </div>
    );
}
