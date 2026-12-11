import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { signIn } from '../../auth';
import { acceptInvite, lookupInvite, startEnrollment } from '../../api/invites';

// Administrator invitation, opened from the emailed link /accept-invite#token=...
//
//   1. check the link           (which email was invited)
//   2. your details             (name + password)
//   3. authenticator app        (scan the QR code, enter a code)
//
// The account is only created in step 3, after a correct code. The token is
// read from the URL fragment (never sent to servers or kept in history) and
// held in sessionStorage only while the page is open, so a reload still works.
const TOKEN_KEY = 'pm-invite-token';
const ADMIN_PASSWORD_MIN_LENGTH = 12;

function takeToken() {
    const fromHash = new URLSearchParams(window.location.hash.slice(1)).get('token');
    if (fromHash) {
        sessionStorage.setItem(TOKEN_KEY, fromHash);
        // Drop the token from the address bar and browser history.
        window.history.replaceState(null, '', window.location.pathname);
        return fromHash;
    }
    return sessionStorage.getItem(TOKEN_KEY);
}

export default function AcceptInvite() {
    const navigate = useNavigate();
    const [token] = useState(takeToken);
    const [step, setStep] = useState(token ? 'checking' : 'invalid'); // checking | invalid | details | authenticator
    const [invite, setInvite] = useState(null);
    const [name, setName] = useState('');
    const [password, setPassword] = useState('');
    const [confirm, setConfirm] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [enrollment, setEnrollment] = useState(null);
    const [code, setCode] = useState('');
    const [errors, setErrors] = useState({});
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (!token) return;
        lookupInvite(token)
            .then((found) => {
                setInvite(found);
                setStep('details');
            })
            .catch((err) => {
                setErrors({ form: err.message });
                setStep('invalid');
            });
    }, [token]);

    const invalidate = (message) => {
        sessionStorage.removeItem(TOKEN_KEY);
        setErrors({ form: message });
        setStep('invalid');
    };

    const submitDetails = async (e) => {
        e.preventDefault();
        const found = {};
        if (!name.trim()) found.name = 'Enter your name';
        if ([...password].length < ADMIN_PASSWORD_MIN_LENGTH) found.password = `Use at least ${ADMIN_PASSWORD_MIN_LENGTH} characters`;
        else if ([...password].length > 128) found.password = 'Use at most 128 characters';
        if (password !== confirm) found.confirm = 'Passwords do not match';
        setErrors(found);
        if (Object.keys(found).length) return;

        setBusy(true);
        try {
            // Keep the QR code already scanned when coming back to fix a detail.
            if (!enrollment) setEnrollment(await startEnrollment(token));
            setCode('');
            setStep('authenticator');
        } catch (err) {
            if (err.details == null && err.status === 400) invalidate(err.message);
            else setErrors({ form: err.message });
        } finally {
            setBusy(false);
        }
    };

    const submitCode = async (e) => {
        e.preventDefault();
        const digits = code.replace(/\s/g, '');
        if (!/^\d{6}$/.test(digits)) return setErrors({ code: 'Enter the 6-digit code from the app' });

        setBusy(true);
        setErrors({});
        try {
            const { user, token: session } = await acceptInvite({ token, name: name.trim(), password, code: digits });
            sessionStorage.removeItem(TOKEN_KEY);
            signIn(user, session);
            navigate('/admin/dashboard', { replace: true });
        } catch (err) {
            if (err.details?.code) {
                setCode('');
                setErrors({ code: err.details.code === 'Incorrect code' ? 'That code is incorrect. Use the current code from the app.' : err.details.code });
            } else if (err.details?.name || err.details?.password) {
                setErrors(err.details);
                setStep('details');
            } else if (err.status === 400) {
                invalidate(err.message); // expired, used, revoked or locked
            } else {
                setErrors({ form: err.message });
            }
        } finally {
            setBusy(false);
        }
    };

    const error = (field) => errors[field] && <p className="field-error" id={`${field}-error`}>⚠ {errors[field]}</p>;
    const describe = (field) => (errors[field] ? { 'aria-invalid': 'true', 'aria-describedby': `${field}-error` } : {});

    return (
        <div className="auth-container">
            <header className="app-header">
                <h1>Parts Market</h1>
            </header>

            <main className="auth-box">
                <div className="card">
                    {step === 'checking' && <p className="card-subtitle">Checking your invitation…</p>}

                    {step === 'invalid' && (
                        <>
                            <h2 className="card-title">This invitation can't be used</h2>
                            <p className="card-subtitle">
                                {errors.form ?? 'This invitation link is invalid, has expired or was already used.'}
                            </p>
                            <p className="card-subtitle">Ask the root administrator to send you a new invitation.</p>
                            <Link to="/login" className="text-link">Go to sign in</Link>
                        </>
                    )}

                    {step !== 'checking' && step !== 'invalid' && (
                        <p className="field-hint" style={{ marginTop: 0 }}>
                            Step {step === 'details' ? 1 : 2} of 2 · Administrator account for <strong>{invite.email}</strong>
                        </p>
                    )}

                    {errors.form && step !== 'invalid' && (
                        <div className="banner banner-error" role="alert">{errors.form}</div>
                    )}

                    {step === 'details' && (
                        <>
                            <h2 className="card-title">You're invited to be an administrator</h2>
                            <p className="card-subtitle">
                                Choose your name and a password. Next you'll set up an authenticator app, which you'll
                                need every time you sign in.
                            </p>
                            <form onSubmit={submitDetails} noValidate>
                                <div className="form-group">
                                    <label htmlFor="invite-email">Email address</label>
                                    <input id="invite-email" className="form-input" value={invite.email} readOnly disabled />
                                </div>
                                <div className="form-group">
                                    <label htmlFor="invite-name">Full name</label>
                                    <input id="invite-name" className="form-input" autoComplete="name" value={name}
                                        onChange={(e) => setName(e.target.value)} maxLength={100} required {...describe('name')} />
                                    {error('name')}
                                </div>
                                <div className="form-group">
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <label htmlFor="invite-password">Password</label>
                                        <button type="button" className="text-button" onClick={() => setShowPassword(!showPassword)}>
                                            {showPassword ? 'Hide' : 'Show'}
                                        </button>
                                    </div>
                                    <input id="invite-password" type={showPassword ? 'text' : 'password'} autoComplete="new-password"
                                        className="form-input" value={password} onChange={(e) => setPassword(e.target.value)} required
                                        {...describe('password')} />
                                    <p className="field-hint">
                                        At least {ADMIN_PASSWORD_MIN_LENGTH} characters. A passphrase of several words works well.
                                    </p>
                                    {error('password')}
                                </div>
                                <div className="form-group">
                                    <label htmlFor="invite-confirm">Confirm password</label>
                                    <input id="invite-confirm" type={showPassword ? 'text' : 'password'} autoComplete="new-password"
                                        className="form-input" value={confirm} onChange={(e) => setConfirm(e.target.value)} required
                                        {...describe('confirm')} />
                                    {error('confirm')}
                                </div>
                                <button type="submit" className="btn-primary" style={{ width: '100%' }} disabled={busy}>
                                    {busy ? 'Please wait…' : 'Continue'}
                                </button>
                            </form>
                        </>
                    )}

                    {step === 'authenticator' && enrollment && (
                        <>
                            <h2 className="card-title">Set up your authenticator app</h2>
                            <ol className="card-subtitle" style={{ paddingLeft: '1.25rem' }}>
                                <li>Open an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or 1Password.</li>
                                <li>Add an account and scan this QR code.</li>
                                <li>Enter the 6-digit code the app shows.</li>
                            </ol>
                            <div style={{ textAlign: 'center', margin: '1rem 0' }}>
                                <img src={enrollment.qrDataUrl} width="220" height="220"
                                    alt="QR code to add Parts Market to your authenticator app" />
                            </div>
                            <details style={{ marginBottom: '1rem' }}>
                                <summary className="text-link" style={{ cursor: 'pointer' }}>Can't scan it? Enter a key instead</summary>
                                <p className="field-hint">Choose "enter a setup key" in the app and type:</p>
                                <code style={{ display: 'block', fontSize: '1rem', letterSpacing: '0.05em', wordBreak: 'break-all' }}>
                                    {enrollment.manualKey}
                                </code>
                                <p className="field-hint">Type of key: time-based.</p>
                            </details>
                            <form onSubmit={submitCode} noValidate>
                                <div className="form-group">
                                    <label htmlFor="invite-code">6-digit code</label>
                                    <input id="invite-code" className="form-input" inputMode="numeric" autoComplete="one-time-code"
                                        pattern="[0-9]*" maxLength={7} placeholder="123456" value={code}
                                        onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ''))}
                                        style={{ letterSpacing: '0.3em', fontSize: '1.25rem', textAlign: 'center' }}
                                        {...describe('code')} />
                                    {error('code')}
                                </div>
                                <button type="submit" className="btn-primary" style={{ width: '100%' }} disabled={busy}>
                                    {busy ? 'Creating your account…' : 'Verify and create account'}
                                </button>
                            </form>
                            <p style={{ marginTop: '1rem' }}>
                                <button type="button" className="text-button" onClick={() => { setErrors({}); setStep('details'); }}>
                                    ← Back
                                </button>
                            </p>
                        </>
                    )}
                </div>
            </main>
        </div>
    );
}
