import { useCallback, useEffect, useState } from 'react';
import { getCurrentUser, isRootAdmin } from '../../auth';
import { deleteUser, listInvites, listUsers, resendInvite, revokeInvite, sendInvite, updateUser } from '../../api/admin';
import useConfirm from '../../hooks/useConfirm';
import useAutoRefresh from '../../hooks/useAutoRefresh';

const formatDate = (value) =>
    value ? new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—';

const INVITE_STATUS = { pending: 'Pending', expired: 'Expired', accepted: 'Accepted', revoked: 'Revoked' };
const REVOKE_REASONS = { replaced: 'replaced by a newer invitation', too_many_attempts: 'locked after too many wrong codes' };

// Staff accounts: the root administrator, the administrators it invited, and
// open invitations. Only the root administrator can invite, suspend or remove
// administrators; other admins see this page read-only. The API enforces it.
export default function Administrators() {
    const me = getCurrentUser();
    const amRoot = isRootAdmin();
    const [admins, setAdmins] = useState([]);
    const [invites, setInvites] = useState([]);
    const [loading, setLoading] = useState(true);
    const [email, setEmail] = useState('');
    const [emailError, setEmailError] = useState('');
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState(null); // { kind, text, link? }
    const confirm = useConfirm();

    const fetchAll = useCallback(
        () =>
            Promise.all([listUsers('admin'), amRoot ? listInvites() : Promise.resolve({ items: [] })]).then(([a, i]) => {
                setAdmins(a.items);
                setInvites(i.items);
            }),
        [amRoot]
    );
    const load = useCallback(
        () => fetchAll().catch((err) => setNotice({ kind: 'error', text: err.message })).finally(() => setLoading(false)),
        [fetchAll]
    );

    useEffect(() => {
        fetchAll()
            .catch((err) => setNotice({ kind: 'error', text: err.message }))
            .finally(() => setLoading(false));
    }, [fetchAll]);
    useAutoRefresh(load);

    const root = admins.find((a) => a.isRoot);
    const others = admins.filter((a) => !a.isRoot);
    const openInvites = invites.filter((i) => i.status === 'pending' || i.status === 'expired');
    const pastInvites = invites.filter((i) => i.status !== 'pending' && i.status !== 'expired').slice(0, 10);

    const run = async (action, successText) => {
        setBusy(true);
        setNotice(null);
        try {
            const result = await action();
            setNotice(typeof successText === 'function' ? successText(result) : { kind: 'success', text: successText });
            await fetchAll();
        } catch (err) {
            setNotice({ kind: 'error', text: err.message });
        } finally {
            setBusy(false);
        }
    };

    // In-page dialog with an optional reason. Resolves to the reason ('' when
    // none was given) or null when cancelled.
    const askReason = async ({ title, message, confirmLabel, tone }) => {
        const result = await confirm({
            title,
            message,
            confirmLabel,
            tone,
            input: { label: 'Reason', maxLength: 200, hint: 'Saved in the audit log with this action.' },
        });
        return result ? result.value : null;
    };

    const sentNotice = (verb) => (res) => ({
        kind: 'success',
        text: res.emailed
            ? `Invitation ${verb} to ${res.invite.email}. The link works once and expires in 48 hours.`
            : `Invitation ${verb} for ${res.invite.email}, but the email could not be sent. Check the server's email settings; the link is in the API log.`,
        link: res.inviteLink, // development only
    });

    const handleInvite = (e) => {
        e.preventDefault();
        const value = email.trim();
        if (!/^\S+@\S+\.\S+$/.test(value)) return setEmailError('Enter a valid email address');
        setEmailError('');
        return run(async () => {
            try {
                const res = await sendInvite(value);
                setEmail('');
                return res;
            } catch (err) {
                if (err.details?.email) setEmailError(err.message);
                throw err;
            }
        }, sentNotice('sent'));
    };

    const toggleSuspension = async (admin) => {
        const suspending = admin.status !== 'suspended';
        const reason = await askReason(suspending
            ? { title: `Suspend ${admin.email}?`, message: "They won't be able to sign in until reactivated.", confirmLabel: 'Suspend', tone: 'danger' }
            : { title: `Reactivate ${admin.email}?`, message: 'They can sign in again with their password and authenticator.', confirmLabel: 'Reactivate' });
        if (reason === null) return;
        return run(
            () => updateUser(admin.id, { status: suspending ? 'suspended' : 'active', ...(reason && { reason }) }),
            suspending ? `${admin.email} is suspended.` : `${admin.email} is active again.`
        );
    };

    const demote = async (admin) => {
        const reason = await askReason({
            title: `Remove administrator access from ${admin.email}?`,
            message: 'They keep a normal account and their authenticator is removed. Inviting them again needs a different email.',
            confirmLabel: 'Remove access',
            tone: 'danger',
        });
        if (reason === null) return;
        return run(() => updateUser(admin.id, { role: 'user', ...(reason && { reason }) }), `${admin.email} is no longer an administrator.`);
    };

    const remove = async (admin) => {
        const reason = await askReason({
            title: `Delete ${admin.email}?`,
            message: "The administrator account is deleted and can't be restored. You can invite this email again later.",
            confirmLabel: 'Delete account',
            tone: 'danger',
        });
        if (reason === null) return;
        return run(() => deleteUser(admin.id, reason || undefined), `${admin.email} was deleted. You can invite this email again.`);
    };

    return (
        <div>
            <div className="page-toolbar">
                <div className="page-heading">
                    <h2>Administrators</h2>
                    <p>
                        Staff accounts that can use this portal. Administrators join only through an invitation from the root
                        administrator and always sign in with an authenticator code.
                    </p>
                </div>
                <div className="toolbar-actions">
                    <button type="button" className="btn-secondary" onClick={load}>Refresh</button>
                </div>
            </div>

            {notice && (
                <div className={`banner ${notice.kind === 'success' ? 'banner-success' : 'banner-error'}`} role={notice.kind === 'success' ? 'status' : 'alert'}>
                    {notice.text}
                    {notice.link && <> Development mode: <a className="text-link" href={notice.link}>open the invitation link</a></>}
                </div>
            )}

            {loading ? (
                <p className="card-subtitle">Loading…</p>
            ) : (
                <>
                    {root && (
                        <div className="card admin-card-root">
                            <h3 className="card-title">
                                {root.name} <span className="pill">Root administrator</span>
                                {root.id === me?.id && <span className="pill">You</span>}
                            </h3>
                            <p className="card-subtitle" style={{ marginBottom: '0.25rem' }}>{root.email}</p>
                            <p className="admin-row-meta">
                                Main administrator since {formatDate(root.createdAt)} · created on the server, can't be changed from the website ·
                                authenticator {root.authenticator ? 'set up' : 'missing'}
                            </p>
                        </div>
                    )}

                    <div className="card">
                        <h3 className="card-title">Invited administrators ({others.length})</h3>
                        {others.length === 0 ? (
                            <p className="empty-state">No other administrators yet.{amRoot && ' Invite one below.'}</p>
                        ) : (
                            <table className="data-table">
                                <thead>
                                    <tr>
                                        <th scope="col">Administrator</th>
                                        <th scope="col">Status</th>
                                        <th scope="col">Joined</th>
                                        {amRoot && <th scope="col"><span className="sr-only">Actions</span></th>}
                                    </tr>
                                </thead>
                                <tbody>
                                    {others.map((a) => (
                                        <tr key={a.id}>
                                            <td>
                                                <strong>{a.name}</strong>
                                                {a.id === me?.id && <span className="pill">You</span>}
                                                {!a.authenticator && <span className="pill pill-warn">No authenticator: can't sign in</span>}
                                                <div className="admin-row-meta">{a.email}</div>
                                            </td>
                                            <td><span className="status-badge">{a.status === 'suspended' ? 'Suspended' : 'Active'}</span></td>
                                            <td className="admin-row-meta">
                                                {formatDate(a.joinedAdminsAt ?? a.createdAt)}
                                                {a.invitedBy && <div>invited by {a.invitedBy}</div>}
                                            </td>
                                            {amRoot && (
                                                <td style={{ whiteSpace: 'nowrap' }}>
                                                    <button type="button" className="btn-secondary" disabled={busy} onClick={() => toggleSuspension(a)}>
                                                        {a.status === 'suspended' ? 'Reactivate' : 'Suspend'}
                                                    </button>{' '}
                                                    <button type="button" className="btn-secondary" disabled={busy} onClick={() => demote(a)}>Remove access</button>{' '}
                                                    <button type="button" className="btn-secondary" disabled={busy} onClick={() => remove(a)}>Delete</button>
                                                </td>
                                            )}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        )}
                        {!amRoot && <p className="user-management-note">Only the root administrator can invite, suspend or remove administrators.</p>}
                    </div>

                    {amRoot && (
                        <>
                            <div className="card">
                                <h3 className="card-title">Invite an administrator</h3>
                                <form onSubmit={handleInvite} noValidate style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-start', flexWrap: 'wrap' }}>
                                    <div className="form-group" style={{ flex: '1 1 260px', marginBottom: 0 }}>
                                        <label htmlFor="invite-email">Email address</label>
                                        <input id="invite-email" type="email" className="form-input" placeholder="name@example.com" value={email}
                                            onChange={(e) => setEmail(e.target.value)} autoComplete="off"
                                            {...(emailError && { 'aria-invalid': 'true', 'aria-describedby': 'invite-email-error' })} />
                                        {emailError && <p className="field-error" id="invite-email-error">⚠ {emailError}</p>}
                                        <p className="field-hint">Use an address without a Parts Market account. Administrators use separate staff accounts.</p>
                                    </div>
                                    <button type="submit" className="btn-primary" style={{ marginTop: '1.6rem' }} disabled={busy}>
                                        {busy ? 'Working…' : 'Send invitation'}
                                    </button>
                                </form>
                            </div>

                            <div className="card">
                                <h3 className="card-title">Open invitations ({openInvites.length})</h3>
                                {openInvites.length === 0 ? (
                                    <p className="empty-state">No open invitations.</p>
                                ) : (
                                    <table className="data-table">
                                        <thead>
                                            <tr>
                                                <th scope="col">Email</th>
                                                <th scope="col">Status</th>
                                                <th scope="col">Sent</th>
                                                <th scope="col">Expires</th>
                                                <th scope="col"><span className="sr-only">Actions</span></th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {openInvites.map((i) => (
                                                <tr key={i.id}>
                                                    <td><strong>{i.email}</strong></td>
                                                    <td><span className="status-badge">{INVITE_STATUS[i.status]}</span></td>
                                                    <td className="admin-row-meta">{formatDate(i.createdAt)}</td>
                                                    <td className="admin-row-meta">{formatDate(i.expiresAt)}</td>
                                                    <td style={{ whiteSpace: 'nowrap' }}>
                                                        <button type="button" className="btn-secondary" disabled={busy}
                                                            onClick={() => run(() => resendInvite(i.id), sentNotice('resent'))}>Resend</button>{' '}
                                                        <button type="button" className="btn-secondary" disabled={busy}
                                                            onClick={async () => (await confirm({
                                                                title: `Revoke the invitation for ${i.email}?`,
                                                                message: 'The link stops working straight away. You can send a new invitation later.',
                                                                confirmLabel: 'Revoke',
                                                                tone: 'danger',
                                                            })) && run(() => revokeInvite(i.id), `Invitation for ${i.email} revoked.`)}>Revoke</button>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                )}
                                {pastInvites.length > 0 && (
                                    <details className="chart-table">
                                        <summary>Recent accepted and revoked invitations ({pastInvites.length})</summary>
                                        <table className="data-table">
                                            <tbody>
                                                {pastInvites.map((i) => (
                                                    <tr key={i.id}>
                                                        <td>{i.email}</td>
                                                        <td>
                                                            {INVITE_STATUS[i.status]}
                                                            {i.revokedReason && REVOKE_REASONS[i.revokedReason] && ` (${REVOKE_REASONS[i.revokedReason]})`}
                                                        </td>
                                                        <td className="admin-row-meta">{formatDate(i.acceptedAt ?? i.revokedAt)}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </details>
                                )}
                            </div>
                        </>
                    )}
                </>
            )}
        </div>
    );
}
