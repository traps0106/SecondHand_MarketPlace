import { useEffect, useState } from 'react';
import { listAuditActions, listAuditLogs } from '../../api/admin';

// Labels for the actions the API records (see Backend/repositories/auditLogs.js).
const ACTION_LABELS = {
    'root.created': 'Root administrator created',
    'root.mfa_reset': 'Root authenticator replaced',
    'auth.admin_sign_in': 'Administrator signed in',
    'auth.admin_code_rejected': 'Incorrect sign-in code',
    'auth.admin_sign_in_locked': 'Sign-in paused (too many codes)',
    'auth.admin_access_denied': 'Admin access attempted',
    'invite.sent': 'Admin invitation sent',
    'invite.resent': 'Admin invitation resent',
    'invite.revoked': 'Admin invitation revoked',
    'invite.locked': 'Invitation locked (too many codes)',
    'invite.accepted': 'Admin invitation accepted',
    'user.updated': 'User updated',
    'user.deleted': 'User deleted',
    'listing.moderated': 'Listing moderated',
    'listing.deleted': 'Listing deleted',
    // Entries from the original seed data
    ADMIN_VIEWED_LOGS: 'Admin viewed logs',
    LISTING_CREATED: 'Listing created',
    LISTING_UPDATED: 'Listing updated',
    ORDER_CREATED: 'Order created',
    USER_REGISTERED: 'User registered',
};

const labelFor = (action) => ACTION_LABELS[action] ?? action;

const OUTCOME_LABELS = { success: 'Success', failure: 'Failed', denied: 'Denied' };
const PAGE_SIZE = 25;

const formatTime = (value) =>
    new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'medium' });

function describeDetails(details) {
    if (!details) return null;
    const parts = [];
    if (details.fields) parts.push(`Changed: ${details.fields.join(', ')}`);
    if (details.role) parts.push(`Role: ${details.role.from} → ${details.role.to}`);
    if (details.status && typeof details.status === 'object') parts.push(`Status: ${details.status.from} → ${details.status.to}`);
    else if (details.status) parts.push(`New status: ${details.status}`);
    if (details.invitedBy) parts.push(`Invited by ${details.invitedBy}`);
    if (details.via) parts.push(`Via ${details.via}`);
    return parts.join(' · ');
}

export default function AuditLogs() {
    const [action, setAction] = useState('');
    const [page, setPage] = useState(1);
    const [data, setData] = useState(null);
    const [error, setError] = useState('');
    const [selected, setSelected] = useState(null);
    const [actions, setActions] = useState([]);

    useEffect(() => {
        listAuditActions().then((res) => setActions(res.items)).catch(() => {});
    }, []);

    useEffect(() => {
        let cancelled = false;
        listAuditLogs({ action, page, limit: PAGE_SIZE })
            .then((result) => {
                if (cancelled) return;
                setData(result);
                setError('');
            })
            .catch((err) => !cancelled && setError(err.message));
        return () => {
            cancelled = true;
        };
    }, [action, page]);

    return (
        <div>
            <div className="page-heading">
                <h2>Audit logs</h2>
                <p>Read-only history of administrator sign-ins, invitations, account and listing actions. Times are shown in your local time zone.</p>
            </div>

            {error && <div className="banner banner-error" role="alert">{error}</div>}

            <div className="filter-toolbar">
                <div className="filter-status">
                    <label htmlFor="audit-action">Action</label>
                    <select id="audit-action" className="form-input" value={action}
                        onChange={(e) => { setAction(e.target.value); setPage(1); setSelected(null); }}>
                        <option value="">All actions</option>
                        {actions.map((value) => (
                            <option key={value} value={value}>{labelFor(value)}</option>
                        ))}
                    </select>
                </div>
            </div>

            <div className="card">
                <h3 className="card-title">Event history{data ? ` · ${data.total} event${data.total === 1 ? '' : 's'}` : ''}</h3>

                {!data ? (
                    <p className="card-subtitle">Loading…</p>
                ) : data.items.length === 0 ? (
                    <p className="empty-state">No events recorded yet.</p>
                ) : (
                    <table className="data-table">
                        <thead>
                            <tr>
                                <th scope="col">Date / time</th>
                                <th scope="col">Actor</th>
                                <th scope="col">Action</th>
                                <th scope="col">Target</th>
                                <th scope="col">Outcome</th>
                                <th scope="col">Details</th>
                            </tr>
                        </thead>
                        <tbody>
                            {data.items.map((log) => (
                                <tr key={log.id} className={selected?.id === log.id ? 'selected-user-row' : ''}>
                                    <td className="audit-time">{formatTime(log.at)}</td>
                                    <td><strong>{log.actor?.email ?? (log.actor ? 'Deleted user' : 'Anonymous')}</strong></td>
                                    <td>{labelFor(log.action)}</td>
                                    <td>{log.target?.label ?? log.target?.id ?? '—'}</td>
                                    <td><span className="status-badge">{OUTCOME_LABELS[log.outcome] ?? log.outcome}</span></td>
                                    <td>
                                        <button className="audit-view-button" type="button" onClick={() => setSelected(log)}
                                            aria-label={`View details for ${labelFor(log.action)}`}>
                                            View
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}

                {data && data.pages > 1 && (
                    <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', marginTop: '1rem' }}>
                        <button type="button" className="btn-secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
                        <span>Page {data.page} of {data.pages}</span>
                        <button type="button" className="btn-secondary" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Next</button>
                    </div>
                )}
            </div>

            {selected && (
                <div className="card">
                    <div className="audit-detail-heading">
                        <h3 className="card-title">{labelFor(selected.action)} · Details</h3>
                        <span className="status-badge">{OUTCOME_LABELS[selected.outcome] ?? selected.outcome}</span>
                    </div>
                    <p className="audit-time">
                        {formatTime(selected.at)} · Actor: {selected.actor ? `${selected.actor.email ?? 'Deleted user'}${selected.actor.role ? ` (${selected.actor.role})` : ''}` : 'Anonymous'}
                    </p>
                    <p className="audit-event-description">
                        {selected.target ? `${selected.target.type ?? 'Item'}: ${selected.target.label ?? selected.target.id}` : 'No target'}
                    </p>
                    {describeDetails(selected.details) && <p className="audit-change">{describeDetails(selected.details)}</p>}
                    <p className="field-hint">
                        IP address: {selected.ip ?? 'unknown'}{selected.userAgent ? ` · ${selected.userAgent}` : ''}
                    </p>
                </div>
            )}
        </div>
    );
}
