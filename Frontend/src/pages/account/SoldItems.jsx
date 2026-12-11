import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import useConfirm from '../../hooks/useConfirm';
import { listSoldOrders, setOrderStatus } from '../../api/orders';
import OrderDetail, { StatusBadge } from '../../components/OrderTracking';
import { Rating } from '../../components/Rating';
import { formatAmount, formatBHD, formatDate, orderNumber } from '../../utils/format';
import { percent, sellerEarningsSummary } from '../../utils/fees';
import useOrderUpdates from '../../hooks/useOrderUpdates';

// Seller side: orders for my parts, with fulfilment (ship, complete, cancel).
export default function SoldItems() {
    const [orders, setOrders] = useState(null);
    const [error, setError] = useState('');
    const [search, setSearch] = useState('');
    const [status, setStatus] = useState('all');
    // ?order=<id> (from Overview) opens that order straight away.
    const [params] = useSearchParams();
    const [selectedId, setSelectedId] = useState(params.get('order'));
    const confirm = useConfirm();
    const [busy, setBusy] = useState(false);

    const load = useCallback(() => {
        listSoldOrders()
            .then((r) => {
                setOrders(r.items);
                setSelectedId((id) => (r.items.some((o) => o.id === id) ? id : r.items[0]?.id ?? null));
            })
            .catch((e) => setError(e.message));
    }, []);

    useEffect(load, [load]);
    useOrderUpdates(orders, load);

    const shown = useMemo(() => {
        const q = search.trim().toLowerCase();
        return (orders ?? []).filter(
            (o) =>
                (status === 'all' || o.status === status) &&
                (!q ||
                    orderNumber(o.id).toLowerCase().includes(q) ||
                    (o.buyer ?? '').toLowerCase().includes(q) ||
                    o.items.some((i) => i.title.toLowerCase().includes(q)))
        );
    }, [orders, search, status]);

    const selected = orders?.find((o) => o.id === selectedId) ?? null;
    const earnings = useMemo(() => sellerEarningsSummary(orders), [orders]);
    const commissionRate = orders?.find((o) => o.sellerCommissionRate)?.sellerCommissionRate;

    const cancelSelected = async () => {
        const ok = await confirm({
            title: `Cancel order ${orderNumber(selected.id)}?`,
            message: selected.payment?.status === 'captured'
                ? `The buyer is refunded USD ${selected.payment.amountUsd} through PayPal, and the stock goes back on your listing.`
                : 'The stock goes back on your listing.',
            confirmLabel: 'Cancel order',
            cancelLabel: 'Keep order',
            tone: 'danger',
        });
        if (ok) change(selected, 'cancelled');
    };

    const change = async (order, next) => {
        setBusy(true);
        setError('');
        try {
            const updated = await setOrderStatus(order.id, next);
            setOrders((list) => list.map((o) => (o.id === updated.id ? updated : o)));
        } catch (e) {
            setError(e.message);
        } finally {
            setBusy(false);
        }
    };

    return (
        <div>
            <div className="page-heading">
                <h2>Sold items</h2>
                <p>Review received orders for your secondhand car parts and mark them as shipped or completed.</p>
            </div>

            {error && <div className="banner" role="alert">{error}</div>}

            {orders && orders.length > 0 && (
                <div className="stat-grid">
                    <div className="stat-tile">
                        <p className="stat-label">You earned</p>
                        <p className="stat-value">{formatBHD(earnings.earnings)}</p>
                        <p className="stat-sub">From {earnings.orders} {earnings.orders === 1 ? 'sale' : 'sales'} · cancelled orders are refunded and not counted</p>
                    </div>
                    <div className="stat-tile">
                        <p className="stat-label">Settled</p>
                        <p className="stat-value">{formatBHD(earnings.settled)}</p>
                        <p className="stat-sub">Completed orders</p>
                    </div>
                    <div className="stat-tile">
                        <p className="stat-label">On the way</p>
                        <p className="stat-value">{formatBHD(earnings.onTheWay)}</p>
                        <p className="stat-sub">Processing or shipped</p>
                    </div>
                    <div className="stat-tile">
                        <p className="stat-label">Sales and commission</p>
                        <p className="stat-value">{formatBHD(earnings.sales)}</p>
                        <p className="stat-sub">−{formatBHD(earnings.commission)} Parts Market commission{commissionRate ? ` (${percent(commissionRate)})` : ''}</p>
                    </div>
                </div>
            )}

            <div className="filter-toolbar">
                <div className="filter-search">
                    <label htmlFor="sold-search">Search received orders</label>
                    <input id="sold-search" type="text" className="form-input" placeholder="Order number, buyer or part name"
                        value={search} onChange={(e) => setSearch(e.target.value)} />
                </div>
                <div className="filter-status">
                    <label htmlFor="sold-status">Order status</label>
                    <select id="sold-status" className="form-input" value={status} onChange={(e) => setStatus(e.target.value)}>
                        <option value="all">All statuses</option>
                        <option value="pending">Processing</option>
                        <option value="shipped">Shipped</option>
                        <option value="completed">Completed</option>
                        <option value="cancelled">Cancelled</option>
                    </select>
                </div>
            </div>

            <div className="card">
                <h3 className="card-title">Received orders</h3>
                {orders === null ? (
                    <p>{error ? '' : 'Loading orders…'}</p>
                ) : orders.length === 0 ? (
                    <p>No orders for your parts yet.</p>
                ) : (
                    <>
                        <p className="card-subtitle">{shown.length} of {orders.length} orders · Newest first · Only orders for your parts are shown</p>
                        <table className="data-table">
                            <thead>
                                <tr>
                                    <th scope="col">Order</th>
                                    <th scope="col">Date</th>
                                    <th scope="col">Buyer</th>
                                    <th scope="col">Secondhand car part</th>
                                    <th scope="col">Qty</th>
                                    <th scope="col" className="num">Sale</th>
                                    <th scope="col" className="num">You earn</th>
                                    <th scope="col">Status</th>
                                </tr>
                            </thead>
                            <tbody>
                                {shown.length === 0 && <tr><td colSpan="8">No matching orders found.</td></tr>}
                                {shown.map((o) => (
                                    <tr key={o.id} className={o.id === selectedId ? 'selected-order-row' : ''} tabIndex={0}
                                        aria-label={`View order ${orderNumber(o.id)}`}
                                        onClick={() => setSelectedId(o.id)}
                                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedId(o.id); } }}>
                                        <td><strong>{orderNumber(o.id)}</strong></td>
                                        <td>{formatDate(o.createdAt)}</td>
                                        <td>{o.buyer ?? 'Unknown'}</td>
                                        <td>{o.items.map((i) => i.title).join(', ')}</td>
                                        <td>{o.items.reduce((n, i) => n + i.quantity, 0)}</td>
                                        <td className="num">{formatAmount(o.totalAmount)}</td>
                                        <td className="num">{o.status === 'cancelled' ? <span title="Refunded to the buyer">—</span> : <strong>{formatAmount(o.sellerEarnings ?? o.totalAmount)}</strong>}</td>
                                        <td><StatusBadge status={o.status} /></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </>
                )}
            </div>

            {selected && (
                <OrderDetail order={selected} counterpart={<>Buyer: {selected.buyer ?? 'Unknown'} <Rating rating={selected.buyerRating} /></>}>
                    <div className="inline-actions">
                        {selected.status === 'pending' && (
                            <button type="button" className="btn-primary" disabled={busy} onClick={() => change(selected, 'shipped')}>Mark as shipped</button>
                        )}
                        {selected.status === 'shipped' && (
                            <button type="button" className="btn-primary" disabled={busy} onClick={() => change(selected, 'completed')}>Mark as completed</button>
                        )}
                        {(selected.status === 'pending' || selected.status === 'shipped') && (
                            <button type="button" className="btn-secondary" disabled={busy}
                                onClick={cancelSelected}>
                                Cancel order
                            </button>
                        )}
                    </div>
                </OrderDetail>
            )}
        </div>
    );
}
