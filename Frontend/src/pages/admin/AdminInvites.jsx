import { useCallback, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { isRootAdmin } from '../../auth';
import { listInvites, resendInvite, revokeInvite, sendInvite } from '../../api/admin';

const STATUS_LABELS = {
    pending: 'Pending',
    expired: 'Expired',
    accepted: 'Accepted',
    revoked: 'Revoked',
};

const REVOKE_REASONS = {
    replaced: 'replaced by a newer invitation',
    too_many_attempts: 'locked after too many wrong codes',
};

const formatDate = (value) =>
    value ? new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—';

// Root administrator only: invite new administrators by email and manage
// open invitations. The API enforces the same rule.
export default function AdminInvites() {
    const [invites, setInvites] = useState([]);
    const [loading, setLoading] = useState(true);
    const [email, setEmail] = useState('');
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState(null); // { kind: 'success' | 'error', text, link? }
    const [fieldError, setFieldError] = useState('');

    const load = useCallback(
        () =>
            listInvites()
                .then((res) => setInvites(res.items))
                .catch((err) => setNotice({ kind: 'error', text: err.message }))
                .finally(() => setLoading(false)),
        []
    );

    useEffect(() => {
        if (!isRootAdmin()) return;
        listInvites()
            .then((res) => setInvites(res.items))
            .catch((err) => setNotice({ kind: 'error', text: err.message }))
            .finally(() => setLoading(false));
    }, []);

    if (!isRootAdmin()) return <Navigate to="/access-denied" replace />;

    const describeSent = (res, verb) => ({
        kind: 'success',
        text: res.emailed
            ? `Invitation ${verb} to ${res.invite.email}. The link works once and expires in 48 hours.`
            : `Invitation ${verb} for ${res.invite.email}, but no email could be sent (email is not set up on the server). Check the API log for the link.`,
        link: res.inviteLink, // only in development
    });

    const handleInvite = async (e) => {
        e.preventDefault();
        const value = email.trim();
        if (!/^\S+@\S+\.\S+$/.test(value)) return setFieldError('Enter a valid email address');
        setBusy(true);
        setFieldError('');
        setNotice(null);
        try {
            setNotice(describeSent(await sendInvite(value), 'sent'));
            setEmail('');
            await load();
        } catch (err) {
            if (err.details?.email) setFieldError(err.message);
            else setNotice({ kind: 'error', text: err.message });
        } finally {
            setBusy(false);
        }
    };

    const act = async (invite, action) => {
        if (action === 'revoke' && !window.confirm(`Revoke the invitation for ${invite.email}? The link will stop working.`)) return;
        setBusy(true);
        setNotice(null);
        try {
            if (action === 'resend') setNotice(describeSent(await resendInvite(invite.id), 'resent'));
            else {
                await revokeInvite(invite.id);
                setNotice({ kind: 'success', text: `Invitation for ${invite.email} revoked.` });
            }
            await load();
        } catch (err) {
            setNotice({ kind: 'error', text: err.message });
        } finally {
            setBusy(false);
        }
    };

    return (
        <div>
            <div className="page-heading">
                <h2>Invite administrators</h2>
                <p>
                    New administrators join only through an invitation. They set a password and an authenticator app,
                    and their account is created once they enter a correct code.
                </p>
            </div>

            {notice && (
                <div className={`banner ${notice.kind === 'success' ? 'banner-success' : 'banner-error'}`} role={notice.kind === 'success' ? 'status' : 'alert'}>
                    {notice.text}
                    {notice.link && (
                        <>
                            {' '}Development mode: <a className="text-link" href={notice.link}>open the invitation link</a>
                        </>
                    )}
                </div>
            )}

            <div className="card">
                <h3 className="card-title">Send an invitation</h3>
                <form onSubmit={handleInvite} noValidate style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-start', flexWrap: 'wrap' }}>
                    <div className="form-group" style={{ flex: '1 1 260px', marginBottom: 0 }}>
                        <label htmlFor="invite-email">Email address</label>
                        <input id="invite-email" type="email" className="form-input" placeholder="name@example.com" value={email}
                            onChange={(e) => setEmail(e.target.value)} autoComplete="off"
                            {...(fieldError && { 'aria-invalid': 'true', 'aria-describedby': 'invite-email-error' })} />
                        {fieldError && <p className="field-error" id="invite-email-error">⚠ {fieldError}</p>}
                        <p className="field-hint">Use an address that does not already have a Parts Market account.</p>
                    </div>
                    <button type="submit" className="btn-primary" style={{ marginTop: '1.6rem' }} disabled={busy}>
                        {busy ? 'Sending…' : 'Send invitation'}
                    </button>
                </form>
            </div>

            <div className="card">
                <h3 className="card-title">Invitations</h3>
                {loading ? (
                    <p className="card-subtitle">Loading…</p>
                ) : invites.length === 0 ? (
                    <p className="empty-state">No invitations yet.</p>
                ) : (
                    <table className="data-table">
                        <thead>
                            <tr>
                                <th scope="col">Email</th>
                                <th scope="col">Status</th>
                                <th scope="col">Sent</th>
                                <th scope="col">Expires / closed</th>
                                <th scope="col"><span className="visually-hidden">Actions</span></th>
                            </tr>
                        </thead>
                        <tbody>
                            {invites.map((invite) => {
                                const open = invite.status === 'pending' || invite.status === 'expired';
                                return (
                                    <tr key={invite.id}>
                                        <td><strong>{invite.email}</strong></td>
                                        <td>
                                            <span className="status-badge">{STATUS_LABELS[invite.status] ?? invite.status}</span>
                                            {invite.revokedReason && REVOKE_REASONS[invite.revokedReason] && (
                                                <div className="field-hint">{REVOKE_REASONS[invite.revokedReason]}</div>
                                            )}
                                        </td>
                                        <td>{formatDate(invite.createdAt)}</td>
                                        <td>{formatDate(invite.acceptedAt ?? invite.revokedAt ?? invite.expiresAt)}</td>
                                        <td style={{ whiteSpace: 'nowrap' }}>
                                            {open && (
                                                <>
                                                    <button type="button" className="btn-secondary" disabled={busy} onClick={() => act(invite, 'resend')}>
                                                        Resend
                                                    </button>{' '}
                                                    {invite.status === 'pending' && (
                                                        <button type="button" className="btn-secondary" disabled={busy} onClick={() => act(invite, 'revoke')}>
                                                            Revoke
                                                        </button>
                                                    )}
                                                </>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                )}
            </div>
        </div>
    );
}
