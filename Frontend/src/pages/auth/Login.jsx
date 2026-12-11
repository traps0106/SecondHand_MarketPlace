import React, { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { signIn, takeReturnPath } from '../../auth';
import { login, loginWithCode } from '../../api/session';

export default function Login() {
    const navigate = useNavigate();
    const { state } = useLocation();
    const [params] = useSearchParams();
    const expired = params.get('expired') === '1';
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [errorMessage, setErrorMessage] = useState('');

    const [submitting, setSubmitting] = useState(false);
    // Administrators get a second step: the code from their authenticator app.
    const [mfaToken, setMfaToken] = useState('');
    const [code, setCode] = useState('');

    const finishSignIn = ({ user, token }) => {
        signIn(user, token);
        navigate(takeReturnPath(user), { replace: true });
    };

    const handleCode = async (e) => {
        e.preventDefault();
        const digits = code.replace(/\s/g, '');
        if (!/^\d{6}$/.test(digits)) {
            setErrorMessage('Enter the 6-digit code from your authenticator app.');
            return;
        }
        setSubmitting(true);
        setErrorMessage('');
        try {
            finishSignIn(await loginWithCode(mfaToken, digits));
        } catch (err) {
            if (err.status === 401 && /timed out/i.test(err.message)) {
                // The challenge expired: start again from the password.
                setMfaToken('');
                setPassword('');
            }
            setCode('');
            setErrorMessage(err.message);
        } finally {
            setSubmitting(false);
        }
    };

    const backToPassword = () => {
        setMfaToken('');
        setCode('');
        setPassword('');
        setErrorMessage('');
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!email.trim() || !password) {
            setErrorMessage('Please fill in all mandatory fields.');
            return;
        }

        // The server checks the password and returns a JWT plus the account,
        // or, for administrators, asks for an authenticator code next.
        setSubmitting(true);
        setErrorMessage('');
        try {
            const result = await login(email.trim(), password);
            if (result.mfaRequired) {
                setMfaToken(result.mfaToken);
                return;
            }
            finishSignIn(result);
        } catch (err) {
            setErrorMessage(err.message);
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="auth-container">
            <header className="app-header">
                <h1>Parts Market</h1>
            </header>

            <main className="auth-box">
                {expired && !mfaToken && (
                    <div className="banner" role="status">Your session ended. Sign in again to continue where you left off.</div>
                )}
                {state?.registered && (
                    <div className="banner banner-success" role="status">✓ Account created. Log in with your new account.</div>
                )}
                {state?.passwordReset && (
                    <div className="banner banner-success" role="status">✓ Password reset. Log in with your new password.</div>
                )}
                {state?.deleted && (
                    <div className="banner banner-success" role="status">✓ Your account was deleted and you were signed out.</div>
                )}
                {mfaToken ? (
                    <div className="card">
                        <h2 className="card-title">Two-step verification</h2>
                        <p className="card-subtitle">
                            Open your authenticator app and enter the 6-digit code for Parts Market.
                        </p>
                        {errorMessage && (
                            <div className="banner banner-error" role="alert">{errorMessage}</div>
                        )}
                        <form onSubmit={handleCode} noValidate>
                            <div className="form-group">
                                <label htmlFor="mfa-code">Authentication code</label>
                                <input
                                    id="mfa-code"
                                    className="form-input"
                                    inputMode="numeric"
                                    autoComplete="one-time-code"
                                    pattern="[0-9]*"
                                    maxLength={7}
                                    placeholder="123456"
                                    value={code}
                                    onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ''))}
                                    autoFocus
                                    style={{ letterSpacing: '0.3em', fontSize: '1.25rem', textAlign: 'center' }}
                                />
                            </div>
                            <button type="submit" className="btn-primary" style={{ width: '100%' }} disabled={submitting}>
                                {submitting ? 'Verifying…' : 'Verify and sign in'}
                            </button>
                        </form>
                        <button type="button" className="btn-secondary" style={{ width: '100%', marginTop: '0.75rem' }} onClick={backToPassword}>
                            Use a different account
                        </button>
                        <p className="field-hint">
                            Lost access to your authenticator app? Contact the root administrator.
                        </p>
                    </div>
                ) : (
                <div className="card">
                    <h2 className="card-title">Sign in</h2>
                    <p className="card-subtitle">
                        Log in with your email address and password.
                    </p>

                    {errorMessage && (
                        <div
                            role="alert"
                            style={{
                                padding: '0.75rem',
                                marginBottom: '1rem',
                                backgroundColor: '#fef2f2',
                                border: '1px solid #fecaca',
                                color: '#991b1b',
                                borderRadius: '4px',
                                fontSize: '0.875rem',
                            }}
                        >
                            {errorMessage}
                        </div>
                    )}

                    <form onSubmit={handleSubmit}>
                        <div className="form-group">
                            <label htmlFor="email">
                                Email address <span style={{ color: '#dc2626' }}>*</span>
                            </label>
                            <input
                                id="email"
                                type="email"
                                className="form-input"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                placeholder="name@example.com"
                                required
                            />
                        </div>

                        <div className="form-group">
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.25rem' }}>
                                <label style={{ margin: 0 }} htmlFor="password">
                                    Password <span style={{ color: '#dc2626' }}>*</span>
                                </label>
                                <button
                                    type="button"
                                    onClick={() => setShowPassword(!showPassword)}
                                    style={{
                                        background: 'none',
                                        border: 'none',
                                        color: '#4b5563',
                                        textDecoration: 'underline',
                                        cursor: 'pointer',
                                        fontSize: '0.75rem',
                                    }}
                                >
                                    {showPassword ? 'Hide' : 'Show'}
                                </button>
                            </div>

                            <input
                                id="password"
                                autoComplete="current-password"
                                type={showPassword ? 'text' : 'password'}
                                className="form-input"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                required
                            />
                        </div>

                        <div style={{ marginBottom: '0.5rem' }}>
                            <Link to="/forgot-password" style={{ fontSize: '0.75rem', color: '#4b5563', textDecoration: 'underline' }}>
                                Forgot password?
                            </Link>
                        </div>

                        <div style={{ marginBottom: '1.5rem' }}>
                            <Link to="/register" style={{ fontSize: '0.75rem', color: '#4b5563', textDecoration: 'underline' }}>
                                New to Parts Market? Create an account
                            </Link>
                        </div>

                        <button type="submit" className="btn-primary" style={{ width: '100%' }} disabled={submitting}>
                            {submitting ? 'Signing in…' : 'Sign in'}
                        </button>
                    </form>
                </div>
                )}
            </main>
        </div>
    );
}