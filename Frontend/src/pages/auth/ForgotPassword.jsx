import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { forgotPassword, resetPassword } from '../../api/session';
import { PASSWORD_MIN_LENGTH, passwordProblem } from '../../utils/format';

const COOLDOWN_SECONDS = 60;

// Three stages in one page:
//   1. ask for a link (email)          -> /forgot-password
//   2. "check your inbox" + resend     -> after step 1
//   3. choose a new password           -> /forgot-password?token=... (the emailed link)
export default function ForgotPassword() {
    const navigate = useNavigate();
    const [params] = useSearchParams();
    const token = params.get('token');

    const [step, setStep] = useState(token ? 3 : 1);
    const [email, setEmail] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [cooldown, setCooldown] = useState(0);
    const [errors, setErrors] = useState({});
    const [busy, setBusy] = useState(false);
    const [devLink, setDevLink] = useState('');

    useEffect(() => {
        if (cooldown <= 0) return undefined;
        const timer = setTimeout(() => setCooldown((c) => c - 1), 1000);
        return () => clearTimeout(timer);
    }, [cooldown]);

    const requestLink = async (e) => {
        e?.preventDefault();
        if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setErrors({ email: 'Enter a valid email address' });
        setBusy(true);
        setErrors({});
        try {
            const res = await forgotPassword(email.trim());
            setDevLink(res.resetLink ?? ''); // only present when the server runs in development mode
            setStep(2);
            setCooldown(COOLDOWN_SECONDS);
        } catch (err) {
            setErrors({ email: err.details?.email ?? err.message });
        } finally {
            setBusy(false);
        }
    };

    const submitNewPassword = async (e) => {
        e.preventDefault();
        const found = {};
        const problem = passwordProblem(newPassword);
        if (problem) found.password = problem;
        if (newPassword !== confirmPassword) found.confirm = 'Passwords do not match';
        setErrors(found);
        if (Object.keys(found).length) return;

        setBusy(true);
        try {
            await resetPassword(token, newPassword);
            navigate('/login', { state: { passwordReset: true }, replace: true });
        } catch (err) {
            setErrors({ password: err.details?.password, form: err.details?.password ? undefined : err.message });
        } finally {
            setBusy(false);
        }
    };

    const error = (name) => errors[name] && <p className="field-error" id={`${name}-error`}>⚠ {errors[name]}</p>;
    const describe = (name) => (errors[name] ? { 'aria-invalid': 'true', 'aria-describedby': `${name}-error` } : {});

    return (
        <div className="auth-container">
            <header className="app-header">
                <h1>Parts Market</h1>
            </header>

            <main className="auth-box">
                <div className="card">
                    {step === 1 && (
                        <>
                            <h2 className="card-title">Reset your password</h2>
                            <p className="card-subtitle">Enter your account email. If it matches an account, a password reset link will be sent.</p>
                            <form onSubmit={requestLink} noValidate>
                                <div className="form-group">
                                    <label htmlFor="reset-email">Email address</label>
                                    <input id="reset-email" type="email" autoComplete="email" className="form-input" value={email}
                                        onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" required {...describe('email')} />
                                    {error('email')}
                                </div>
                                <button type="submit" className="btn-primary" style={{ width: '100%', marginTop: '0.5rem' }} disabled={busy}>
                                    {busy ? 'Sending…' : 'Send reset link'}
                                </button>
                            </form>
                            <p style={{ marginTop: '1rem' }}>
                                <Link to="/login" className="text-link">← Back to login</Link>
                            </p>
                        </>
                    )}

                    {step === 2 && (
                        <div style={{ textAlign: 'center' }}>
                            <h2 className="card-title">Check your inbox</h2>
                            <p className="card-subtitle">
                                If an account exists for {email.trim()}, a reset link is on its way. It works once and expires in 30 minutes.
                            </p>
                            <button type="button" onClick={() => requestLink()} disabled={cooldown > 0 || busy} className="btn-secondary"
                                style={{ width: '100%', opacity: cooldown > 0 ? 0.5 : 1 }}>
                                {cooldown > 0 ? `Resend link in ${cooldown} seconds` : 'Resend reset link'}
                            </button>
                            {devLink && (
                                <p className="field-hint" style={{ marginTop: '1rem' }}>
                                    Development mode: <a className="text-link" href={devLink}>open the reset link</a>
                                </p>
                            )}
                            <p style={{ marginTop: '1rem' }}>
                                <Link to="/login" className="text-link">← Back to login</Link>
                            </p>
                        </div>
                    )}

                    {step === 3 && (
                        <>
                            <h2 className="card-title">Choose a new password</h2>
                            {errors.form && (
                                <div className="banner banner-error" role="alert">
                                    {errors.form} <Link to="/forgot-password" className="text-link" onClick={() => { setStep(1); setErrors({}); }}>Request a new link</Link>
                                </div>
                            )}
                            <form onSubmit={submitNewPassword} noValidate>
                                <div className="form-group">
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <label htmlFor="new-password">New password</label>
                                        <button type="button" className="text-button" onClick={() => setShowPassword(!showPassword)}>
                                            {showPassword ? 'Hide' : 'Show'}
                                        </button>
                                    </div>
                                    <input id="new-password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" className="form-input"
                                        value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required {...describe('password')} />
                                    <p className="field-hint">At least {PASSWORD_MIN_LENGTH} characters. Spaces and any characters are fine.</p>
                                    {error('password')}
                                </div>
                                <div className="form-group">
                                    <label htmlFor="confirm-new-password">Confirm new password</label>
                                    <input id="confirm-new-password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" className="form-input"
                                        value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required {...describe('confirm')} />
                                    {error('confirm')}
                                </div>
                                <button type="submit" className="btn-primary" style={{ width: '100%', marginTop: '0.5rem' }} disabled={busy}>
                                    {busy ? 'Saving…' : 'Reset password'}
                                </button>
                            </form>
                        </>
                    )}
                </div>
            </main>
        </div>
    );
}
