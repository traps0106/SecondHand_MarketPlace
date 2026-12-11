import React, { useState } from 'react';
import { getCurrentUser, updateStoredUser } from '../../auth';
import { updateProfile } from '../../api/session';
import { phoneProblem } from '../../utils/format';

export default function PersonalDetails() {
    const user = getCurrentUser();
    const [name, setName] = useState(user?.name ?? '');
    const [nameError, setNameError] = useState('');
    const [phone, setPhone] = useState(user?.phone ?? '');
    const [phoneError, setPhoneError] = useState('');
    const [message, setMessage] = useState(null);

    const handleSave = async (e) => {
        e.preventDefault();
        setNameError('');
        setPhoneError('');
        setMessage(null);
        if (!name.trim()) return setNameError('Name is required');
        if (phoneProblem(phone)) return setPhoneError(phoneProblem(phone));
        try {
            const updated = await updateProfile({ name: name.trim(), phone: phone.trim() });
            updateStoredUser({ name: updated.name, phone: updated.phone });
            setName(updated.name);
            setPhone(updated.phone ?? '');
            setMessage({ ok: true, text: 'Saved.' });
        } catch (err) {
            if (err.details?.phone) setPhoneError(err.details.phone);
            else setNameError(err.details?.name ?? err.message);
        }
    };

    return (
        <div className="narrow-page">
            <div className="card">
                <h2 className="card-title">Personal details</h2>
                <p className="card-subtitle">Keep your name and mobile number up to date. Your email is your sign-in and cannot be changed here.
                    Signed-in buyers can see your email and mobile number on your listings, so they can contact you.</p>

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
                        <label htmlFor="Mobile">Mobile number (optional)</label>
                        <input id="Mobile" type="tel" autoComplete="tel" className="form-input" value={phone} placeholder="+973 3312 3456"
                            onChange={(e) => setPhone(e.target.value)} aria-invalid={phoneError ? 'true' : undefined}
                            aria-describedby={phoneError ? 'phone-error' : undefined} />
                        {phoneError && <p className="field-error" id="phone-error">⚠ {phoneError}</p>}
                    </div>
                    <div className="form-group">
                        <label htmlFor="LinkMail">Email</label>
                        <input id="LinkMail" type="email" className="form-input" value={user?.email ?? ''} readOnly />
                    </div>
                    <div className="inline-actions">
                        <button type="submit" className="btn-primary">Save changes</button>
                        <button type="button" className="btn-secondary" onClick={() => { setName(user?.name ?? ''); setPhone(user?.phone ?? ''); setNameError(''); setPhoneError(''); }}>Cancel</button>
                    </div>
                </form>
            </div>
        </div>
    );
}
