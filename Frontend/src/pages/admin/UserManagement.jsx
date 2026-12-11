import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { deleteUser, listUsers, updateUser } from '../../api/admin';
import useAutoRefresh from '../../hooks/useAutoRefresh';
import { Rating } from '../../components/Rating';

const formatDate = (value) =>
    value ? new Date(value).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

const statusLabel = (user) => (user.status === 'suspended' ? 'Suspended' : 'Active');
const typeLabel = (user) => (user.accountType === 'seller' ? 'Seller' : 'Buyer');

export default function UserManagement() {
    const [users, setUsers] = useState([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [typeFilter, setTypeFilter] = useState('all');
    const [statusFilter, setStatusFilter] = useState('all');
    const [selectedId, setSelectedId] = useState(null);
    const [reason, setReason] = useState('');
    const [confirmEmail, setConfirmEmail] = useState('');
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState(null); // { kind: 'success' | 'error', text }

    // Marketplace accounts only; staff are on the Administrators page.
    const refresh = useCallback(
        () =>
            listUsers('user')
                .then((res) => setUsers(res.items))
                .catch((err) => setNotice({ kind: 'error', text: err.message }))
                .finally(() => setLoading(false)),
        []
    );

    useEffect(() => {
        listUsers('user')
            .then((res) => setUsers(res.items))
            .catch((err) => setNotice({ kind: 'error', text: err.message }))
            .finally(() => setLoading(false));
    }, []);
    useAutoRefresh(refresh);

    const filtered = useMemo(() => {
        const term = search.trim().toLowerCase();
        return users.filter((u) => {
            if (term && !`${u.name} ${u.email}`.toLowerCase().includes(term)) return false;
            if (typeFilter !== 'all' && u.accountType !== typeFilter) return false;
            if (statusFilter !== 'all' && u.status !== statusFilter) return false;
            return true;
        });
    }, [users, search, typeFilter, statusFilter]);

    const selected = users.find((u) => u.id === selectedId) ?? null;

    const select = (user) => {
        setSelectedId(user.id);
        setReason('');
        setConfirmEmail('');
        setNotice(null);
    };

    const run = async (action, successText) => {
        setBusy(true);
        setNotice(null);
        try {
            await action();
            setNotice({ kind: 'success', text: successText });
            setReason('');
            setConfirmEmail('');
            await refresh();
        } catch (err) {
            setNotice({ kind: 'error', text: err.details?.reason ?? err.message });
        } finally {
            setBusy(false);
        }
    };

    const withReason = (changes) => (reason.trim() ? { ...changes, reason: reason.trim() } : changes);

    const toggleSuspension = () => {
        const suspending = selected.status !== 'suspended';
        return run(
            () => updateUser(selected.id, withReason({ status: suspending ? 'suspended' : 'active' })),
            suspending ? `${selected.email} is suspended and can no longer sign in.` : `${selected.email} is active again.`
        );
    };

    const removeAccount = () => {
        const email = selected.email;
        return run(async () => {
            await deleteUser(selected.id, reason.trim() || undefined);
            setSelectedId(null);
        }, `${email} was deleted. The email address can register or be invited again.`);
    };

    return (
        <div>
            <div className="page-toolbar">
                <div className="page-heading">
                    <h2>User management</h2>
                    <p>
                        Buyer and seller accounts. Suspended accounts can't sign in. Staff accounts are under{' '}
                        <Link to="/admin/administrators" className="text-link">Administrators</Link>.
                    </p>
                </div>
                <div className="toolbar-actions">
                    <button type="button" className="btn-secondary" onClick={refresh}>Refresh</button>
                </div>
            </div>

            {notice && (
                <div className={`banner ${notice.kind === 'success' ? 'banner-success' : 'banner-error'}`} role={notice.kind === 'success' ? 'status' : 'alert'}>
                    {notice.text}
                </div>
            )}

            <div className="filter-toolbar">
                <div className="filter-search">
                    <label htmlFor="user-search">Search users</label>
                    <input id="user-search" type="search" placeholder="Name or email" className="form-input" value={search}
                        onChange={(e) => setSearch(e.target.value)} />
                </div>
                <div className="filter-status">
                    <label htmlFor="user-type">Account type</label>
                    <select id="user-type" className="form-input" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                        <option value="all">Buyers and sellers</option>
                        <option value="buyer">Buyers</option>
                        <option value="seller">Sellers</option>
                    </select>
                </div>
                <div className="filter-status">
                    <label htmlFor="user-status">Status</label>
                    <select id="user-status" className="form-input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                        <option value="all">All statuses</option>
                        <option value="active">Active</option>
                        <option value="suspended">Suspended</option>
                    </select>
                </div>
            </div>

            <div className="user-management-grid">
                <div className="card user-table-card">
                    {loading ? (
                        <p className="card-subtitle">Loading…</p>
                    ) : (
                        <table className="data-table">
                            <caption className="sr-only">Users ({filtered.length} shown)</caption>
                            <thead>
                                <tr>
                                    <th scope="col">User</th>
                                    <th scope="col">Type</th>
                                    <th scope="col">Status</th>
                                    <th scope="col">Joined</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filtered.length === 0 ? (
                                    <tr><td colSpan="4">No matching users found.</td></tr>
                                ) : (
                                    filtered.map((user) => (
                                        <tr key={user.id} className={user.id === selectedId ? 'selected-user-row' : ''}
                                            onClick={() => select(user)} style={{ cursor: 'pointer' }}>
                                            <td>
                                                <button type="button" className="text-button" onClick={(e) => { e.stopPropagation(); select(user); }}
                                                    aria-pressed={user.id === selectedId} style={{ fontWeight: 700, padding: 0 }}>
                                                    {user.name}
                                                </button>{' '}
                                                <Rating rating={user.rating} />
                                                <div className="user-detail">{user.email}</div>
                                            </td>
                                            <td>{typeLabel(user)}</td>
                                            <td><span className="status-badge">{statusLabel(user)}</span></td>
                                            <td>{formatDate(user.createdAt)}</td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    )}
                </div>

                <div className="card">
                    {!selected ? (
                        <>
                            <h3 className="card-title">Select a user</h3>
                            <p className="card-subtitle">Choose someone in the list to see their account and the actions you can take.</p>
                        </>
                    ) : (
                        <>
                            <h3 className="card-title">{selected.name}</h3>
                            <p className="card-subtitle" style={{ marginBottom: '0.75rem' }}>{selected.email}</p>
                            <dl style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '0.35rem 1rem', margin: '0 0 1rem' }}>
                                <dt>Account type</dt><dd style={{ margin: 0 }}>{typeLabel(selected)}</dd>
                                {selected.rating && <><dt>Seller rating</dt><dd style={{ margin: 0 }}><Rating rating={selected.rating} showEmpty /></dd></>}
                                {selected.phone && <><dt>Mobile</dt><dd style={{ margin: 0 }}>{selected.phone}</dd></>}
                                <dt>Status</dt><dd style={{ margin: 0 }}>{statusLabel(selected)}</dd>
                                <dt>Joined</dt><dd style={{ margin: 0 }}>{formatDate(selected.createdAt)}</dd>
                            </dl>

                            <>
                                    <div className="form-group">
                                        <label htmlFor="action-reason">Reason (optional)</label>
                                        <input id="action-reason" className="form-input" maxLength={200} value={reason}
                                            onChange={(e) => setReason(e.target.value)} placeholder="e.g. Listings under policy review" />
                                        <p className="field-hint">Saved in the audit log with the action, not shown to the user.</p>
                                    </div>

                                    <div className="user-management-actions">
                                        <button type="button" className={selected.status === 'suspended' ? 'btn-primary' : 'btn-secondary'}
                                            disabled={busy} onClick={toggleSuspension}>
                                            {selected.status === 'suspended' ? 'Reactivate account' : 'Suspend account'}
                                        </button>
                                    </div>

                                    <div className="form-group" style={{ marginTop: '1.5rem', borderTop: '1px solid var(--border, #e5e7eb)', paddingTop: '1rem' }}>
                                        <label htmlFor="confirm-delete">Delete account</label>
                                        <p className="field-hint" style={{ marginTop: 0 }}>
                                            Removes the account with its listings, cart and saved items. Orders are kept for the other party.
                                            Type <strong>{selected.email}</strong> to confirm.
                                        </p>
                                        <input id="confirm-delete" className="form-input" value={confirmEmail} autoComplete="off"
                                            onChange={(e) => setConfirmEmail(e.target.value)} />
                                        <button type="button" className="btn-secondary" style={{ marginTop: '0.5rem' }}
                                            disabled={busy || confirmEmail.trim().toLowerCase() !== selected.email.toLowerCase()}
                                            onClick={removeAccount}>
                                            Delete account permanently
                                        </button>
                                    </div>

                                    <p className="user-management-note">Every action here is recorded in the audit log.</p>
                            </>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}
