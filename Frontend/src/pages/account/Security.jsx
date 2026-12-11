import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getCurrentUser, signOut } from '../../auth';
import { changePassword, deleteMyAccount } from '../../api/session';
import { PASSWORD_MIN_LENGTH, passwordProblem } from '../../utils/format';

// Used in both portals. For administrators (`admin`), the password minimum is
// longer and the root administrator's account cannot be deleted.
const ADMIN_PASSWORD_MIN_LENGTH = 12;

export default function Security({ admin = false }) {
    const user = getCurrentUser();
    const minLength = admin ? ADMIN_PASSWORD_MIN_LENGTH : PASSWORD_MIN_LENGTH;
    const navigate = useNavigate();
    const [currentPassword, setCurrentPassword] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [errors, setErrors] = useState({});
    const [message, setMessage] = useState(null);

    const [deletePassword, setDeletePassword] = useState('');
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [deleteError, setDeleteError] = useState('');

    const reset = () => {
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setErrors({});
    };

    const handlePasswordUpdate = async (e) => {
        e.preventDefault();
        setMessage(null);
        const found = {};
        const problem = admin && [...newPassword].length < minLength ? `Use at least ${minLength} characters` : passwordProblem(newPassword);
        if (problem) found.newPassword = problem;
        if (newPassword !== confirmPassword) found.confirmPassword = 'Passwords do not match';
        setErrors(found);
        if (Object.keys(found).length) return;

        try {
            await changePassword(currentPassword, newPassword);
            reset();
            setMessage({ ok: true, text: 'Password updated.' });
        } catch (err) {
            setErrors(err.details ?? {});
            if (!err.details) setMessage({ ok: false, text: err.message });
        }
    };

    const handleDeleteAccount = async (e) => {
        e.preventDefault();
        setDeleteError('');
        try {
            await deleteMyAccount(deletePassword);
            signOut();
            navigate('/login', { state: { deleted: true }, replace: true });
        } catch (err) {
            setDeleteError(err.message);
        }
    };

    const fieldError = (name) => errors[name] && <p className="field-error" id={`${name}-error`}>⚠ {errors[name]}</p>;
    const describe = (name) => (errors[name] ? { 'aria-invalid': 'true', 'aria-describedby': `${name}-error` } : {});

    return (
        <div className="narrow-page">
            <div className="card">
                <h2 className="card-title">Change password</h2>
                {message && <div className={`banner ${message.ok ? 'banner-success' : ''}`} role={message.ok ? 'status' : 'alert'}>{message.text}</div>}

                <form onSubmit={handlePasswordUpdate} noValidate>
                    <div className="form-group">
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <label htmlFor="CurrentPass">Current password</label>
                            <button type="button" className="text-button" onClick={() => setShowPassword(!showPassword)}>
                                {showPassword ? 'Hide' : 'Show'}
                            </button>
                        </div>
                        <input id="CurrentPass" type={showPassword ? 'text' : 'password'} autoComplete="current-password" className="form-input"
                            value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required {...describe('currentPassword')} />
                        {fieldError('currentPassword')}
                    </div>

                    <div className="form-group">
                        <label htmlFor="NewPass">New password</label>
                        <input id="NewPass" type={showPassword ? 'text' : 'password'} autoComplete="new-password" className="form-input"
                            value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required {...describe('newPassword')} />
                        <p className="field-hint">At least {minLength} characters. Spaces and any characters are fine — a long phrase works well.</p>
                        {fieldError('newPassword')}
                    </div>

                    <div className="form-group">
                        <label htmlFor="ConfirmPass">Confirm new password</label>
                        <input id="ConfirmPass" type={showPassword ? 'text' : 'password'} autoComplete="new-password" className="form-input"
                            value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required {...describe('confirmPassword')} />
                        {fieldError('confirmPassword')}
                    </div>

                    <div className="inline-actions">
                        <button type="submit" className="btn-primary">Update password</button>
                        <button type="button" onClick={reset} className="btn-secondary">Cancel</button>
                    </div>
                </form>
            </div>

            {admin && user?.isRoot ? (
            <div className="card">
                <h2 className="card-title">Delete account</h2>
                <p className="card-subtitle">
                    The root administrator account can't be deleted: it is the one account that can invite and manage
                    other administrators.
                </p>
            </div>
            ) : (
            <div className="card">
                <h2 className="card-title">Delete account</h2>
                <p className="card-subtitle">
                    {admin
                        ? 'This removes your administrator account. To become an administrator again you will need a new invitation.'
                        : 'This removes your account, your listings, your cart and your saved items. It cannot be undone.'}
                </p>
                {deleteError && <div className="banner" role="alert">{deleteError}</div>}

                <form onSubmit={handleDeleteAccount}>
                    <div className="form-group">
                        <label htmlFor="DeletePass">Current password</label>
                        <input id="DeletePass" type="password" autoComplete="current-password" className="form-input"
                            value={deletePassword} onChange={(e) => setDeletePassword(e.target.value)} required />
                        <p className="field-hint">Your password is required to close this account.</p>
                    </div>

                    <div className="form-group check-row">
                        <input type="checkbox" id="delCheck" checked={confirmDelete} onChange={(e) => setConfirmDelete(e.target.checked)} />
                        <label htmlFor="delCheck" style={{ fontWeight: 400, margin: 0 }}>I understand my account will be deleted</label>
                    </div>

                    <button type="submit" disabled={!confirmDelete || !deletePassword} className="btn-primary"
                        style={{ opacity: !confirmDelete || !deletePassword ? 0.5 : 1 }}>
                        Delete
                    </button>
                </form>
            </div>
            )}
        </div>
    );
}
