import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { deleteListing, listAllListings, moderateListing } from '../../api/admin';
import useConfirm from '../../hooks/useConfirm';
import useAutoRefresh from '../../hooks/useAutoRefresh';
import useMeta from '../../hooks/useMeta';
import { formatBHD } from '../../utils/format';

const formatDate = (value) =>
    value ? new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—';

const REASON_MAX = 500;

// Review queue for listings. New and edited listings arrive "In review"; an
// approved listing appears in Browse, a rejected one goes back to its seller
// with the reason. Every decision is recorded in the audit log.
export default function ListingModeration() {
    const { meta, statusLabel } = useMeta();
    const [listings, setListings] = useState([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [status, setStatus] = useState('pending');
    const [selectedId, setSelectedId] = useState(null);
    const [rejecting, setRejecting] = useState(false);
    const [reason, setReason] = useState('');
    const [reasonError, setReasonError] = useState('');
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState(null);
    const confirm = useConfirm();

    const load = useCallback(
        () =>
            listAllListings()
                .then((res) => setListings(res.items))
                .catch((err) => setNotice({ kind: 'error', text: err.message }))
                .finally(() => setLoading(false)),
        []
    );

    useEffect(() => {
        listAllListings()
            .then((res) => setListings(res.items))
            .catch((err) => setNotice({ kind: 'error', text: err.message }))
            .finally(() => setLoading(false));
    }, []);
    useAutoRefresh(load);

    const counts = useMemo(() => {
        const c = { '': listings.length };
        for (const l of listings) c[l.status] = (c[l.status] ?? 0) + 1;
        return c;
    }, [listings]);

    const filtered = useMemo(() => {
        const term = search.trim().toLowerCase();
        return listings.filter((l) => {
            if (status && l.status !== status) return false;
            if (!term) return true;
            return [l.name, l.make, l.model, l.partNumber, l.seller?.name, l.seller?.email, l.id]
                .filter(Boolean)
                .some((v) => String(v).toLowerCase().includes(term));
        });
    }, [listings, search, status]);

    const selected = listings.find((l) => l.id === selectedId) ?? null;

    const select = (listing) => {
        setSelectedId(listing.id);
        setRejecting(false);
        setReason('');
        setReasonError('');
        setNotice(null);
    };

    const decide = async (newStatus) => {
        if (newStatus === 'rejected') {
            const text = reason.trim();
            if (!text) return setReasonError('Tell the seller what to fix');
            if (text.length > REASON_MAX) return setReasonError(`Keep it to ${REASON_MAX} characters`);
        }
        setBusy(true);
        setNotice(null);
        try {
            const updated = await moderateListing(selected.id, newStatus, newStatus === 'rejected' ? reason.trim() : undefined);
            setNotice({
                kind: 'success',
                text: newStatus === 'active'
                    ? `Approved "${updated.name}". It now appears in Browse.`
                    : `Rejected "${updated.name}". The seller sees your reason in My listings.`,
            });
            setRejecting(false);
            setReason('');
            await load();
        } catch (err) {
            if (err.details?.reason) setReasonError(err.details.reason);
            else setNotice({ kind: 'error', text: err.message });
        } finally {
            setBusy(false);
        }
    };

    const remove = async () => {
        const ok = await confirm({
            title: `Delete "${selected.name}"?`,
            message: 'The listing is removed permanently, including from every cart. Rejecting it instead lets the seller fix it.',
            confirmLabel: 'Delete listing',
            tone: 'danger',
        });
        if (!ok) return;
        setBusy(true);
        try {
            await deleteListing(selected.id);
            setNotice({ kind: 'success', text: `Deleted "${selected.name}".` });
            setSelectedId(null);
            await load();
        } catch (err) {
            setNotice({ kind: 'error', text: err.message });
        } finally {
            setBusy(false);
        }
    };

    return (
        <div>
            <div className="page-toolbar">
                <div className="page-heading">
                    <h2>Listing moderation</h2>
                    <p>New and edited listings wait here until an administrator approves them.</p>
                </div>
                <div className="toolbar-actions">
                    <button type="button" className="btn-secondary" onClick={load}>Refresh</button>
                </div>
            </div>

            {notice && (
                <div className={`banner ${notice.kind === 'success' ? 'banner-success' : 'banner-error'}`} role={notice.kind === 'success' ? 'status' : 'alert'}>
                    {notice.text}
                </div>
            )}

            <div className="filter-toolbar moderation-toolbar">
                <div className="filter-search">
                    <label htmlFor="moderation-search">Search listings</label>
                    <input id="moderation-search" type="search" className="form-input" value={search}
                        placeholder="Part, vehicle, part number or seller" onChange={(e) => setSearch(e.target.value)} />
                </div>
                <div className="filter-status">
                    <label htmlFor="moderation-status">Status</label>
                    <select id="moderation-status" className="form-input" value={status} onChange={(e) => setStatus(e.target.value)}>
                        {(meta?.statuses ?? [{ value: 'pending', label: 'In review' }]).map((s) => (
                            <option key={s.value} value={s.value}>{s.label} ({counts[s.value] ?? 0})</option>
                        ))}
                        <option value="">All statuses ({counts[''] ?? 0})</option>
                    </select>
                </div>
            </div>

            <div className="moderation-grid">
                <div className="card moderation-table-card">
                    {loading ? (
                        <p className="card-subtitle">Loading…</p>
                    ) : (
                        <table className="data-table">
                            <thead>
                                <tr>
                                    <th scope="col">Listing / seller</th>
                                    <th scope="col">Status</th>
                                    <th scope="col">Submitted</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filtered.length === 0 ? (
                                    <tr><td colSpan="3">{status === 'pending' && !search ? 'Nothing is waiting for review.' : 'No matching listings.'}</td></tr>
                                ) : (
                                    filtered.map((l) => (
                                        <tr key={l.id} className={l.id === selectedId ? 'selected-listing-row' : ''}
                                            onClick={() => select(l)} style={{ cursor: 'pointer' }}>
                                            <td>
                                                <button type="button" className="text-button" style={{ fontWeight: 700, padding: 0, textAlign: 'left' }}
                                                    aria-pressed={l.id === selectedId} onClick={(e) => { e.stopPropagation(); select(l); }}>
                                                    {l.name}
                                                </button>
                                                <div className="listing-meta">{l.make} {l.model} · {l.year}</div>
                                                <div className="listing-meta">{l.seller ? `${l.seller.name} · ${l.seller.email}` : 'Seller account deleted'}</div>
                                            </td>
                                            <td><span className="status-badge">{statusLabel(l.status)}</span></td>
                                            <td className="listing-meta">{formatDate(l.updatedAt)}</td>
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
                            <h3 className="card-title">Select a listing</h3>
                            <p className="card-subtitle">Choose a listing to see everything the seller submitted and approve or reject it.</p>
                        </>
                    ) : (
                        <>
                            {selected.imageUrl && <img src={selected.imageUrl} alt={`Photo of ${selected.name}`} className="moderation-photo" />}
                            <h3 className="card-title">{selected.name}</h3>
                            <p className="listing-meta" style={{ marginTop: 0 }}>
                                <span className="status-badge">{statusLabel(selected.status)}</span> · {selected.category} · {selected.condition}
                            </p>
                            <dl style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '0.35rem 1rem', margin: '0.75rem 0' }}>
                                <dt>Vehicle</dt><dd style={{ margin: 0 }}>{selected.make} {selected.model} · {selected.year}</dd>
                                {selected.partNumber && <><dt>Part number</dt><dd style={{ margin: 0 }}>{selected.partNumber}</dd></>}
                                <dt>Price</dt><dd style={{ margin: 0 }}>{formatBHD(selected.price)}</dd>
                                <dt>Quantity</dt><dd style={{ margin: 0 }}>{selected.quantity}</dd>
                                <dt>Seller</dt><dd style={{ margin: 0 }}>{selected.seller ? `${selected.seller.name} (${selected.seller.email})` : 'Account deleted'}</dd>
                                <dt>Submitted</dt><dd style={{ margin: 0 }}>{formatDate(selected.updatedAt)}</dd>
                                {selected.moderatedAt && (
                                    <><dt>Last decision</dt><dd style={{ margin: 0 }}>{formatDate(selected.moderatedAt)}{selected.moderatedBy && ` by ${selected.moderatedBy}`}</dd></>
                                )}
                            </dl>
                            <p style={{ whiteSpace: 'pre-wrap' }}>{selected.description || <span className="listing-meta">No description.</span>}</p>
                            {selected.status === 'rejected' && selected.moderationNote && (
                                <p className="moderation-note"><strong>Reason sent to the seller:</strong> {selected.moderationNote}</p>
                            )}

                            {rejecting ? (
                                <div className="form-group">
                                    <label htmlFor="reject-reason">Reason for the seller (required)</label>
                                    <textarea id="reject-reason" className="form-input" rows={3} maxLength={REASON_MAX} value={reason}
                                        onChange={(e) => { setReason(e.target.value); setReasonError(''); }}
                                        placeholder="e.g. Add a clear photo of the part and its part number"
                                        {...(reasonError && { 'aria-invalid': 'true', 'aria-describedby': 'reject-reason-error' })} />
                                    {reasonError && <p className="field-error" id="reject-reason-error">⚠ {reasonError}</p>}
                                    <p className="field-hint">The seller sees this in My listings. Editing the listing sends it back for review.</p>
                                    <div className="user-management-actions">
                                        <button type="button" className="btn-primary" disabled={busy} onClick={() => decide('rejected')}>Confirm rejection</button>
                                        <button type="button" className="btn-secondary" disabled={busy} onClick={() => { setRejecting(false); setReasonError(''); }}>Cancel</button>
                                    </div>
                                </div>
                            ) : (
                                <div className="user-management-actions">
                                    {selected.status !== 'active' && (
                                        <button type="button" className="btn-primary" disabled={busy} onClick={() => decide('active')}>Approve listing</button>
                                    )}
                                    {selected.status !== 'rejected' && (
                                        <button type="button" className="btn-secondary" disabled={busy} onClick={() => setRejecting(true)}>
                                            {selected.status === 'active' ? 'Take down (reject)' : 'Reject listing'}
                                        </button>
                                    )}
                                    {selected.status === 'active' && (
                                        <Link to={`/parts/${selected.id}`} className="btn-secondary btn-link">View in marketplace</Link>
                                    )}
                                </div>
                            )}

                            <p className="user-management-note">
                                <button type="button" className="text-button" disabled={busy} onClick={remove}>Delete listing permanently</button>
                                {' '}· Decisions are recorded in the audit log.
                            </p>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}
