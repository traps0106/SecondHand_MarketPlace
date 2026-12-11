import { useCallback, useEffect, useMemo, useState } from 'react';
import useConfirm from '../../hooks/useConfirm';
import { Link, useSearchParams } from 'react-router-dom';
import { listMyOrders, setOrderStatus } from '../../api/orders';
import OrderDetail, { StatusBadge } from '../../components/OrderTracking';
import { ContactLinks, Rating, ReviewPanel } from '../../components/Rating';
import { formatDate, orderNumber } from '../../utils/format';
import useOrderUpdates from '../../hooks/useOrderUpdates';

export default function OrderHistory() {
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
        listMyOrders()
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
                (!q || orderNumber(o.id).toLowerCase().includes(q) || o.items.some((i) => i.title.toLowerCase().includes(q)))
        );
    }, [orders, search, status]);

    const selected = orders?.find((o) => o.id === selectedId) ?? null;

    const cancelSelected = async () => {
        const ok = await confirm({
            title: `Cancel order ${orderNumber(selected.id)}?`,
            message: selected.payment?.status === 'captured'
                ? `You get a full refund of USD ${selected.payment.amountUsd} to your PayPal account, and the parts go back on sale.`
                : selected.status === 'awaiting_payment'
                    ? 'Nothing has been charged. The parts are released for other buyers.'
                    : 'The parts go back on sale.',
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
                <h2>My order history</h2>
                <p>Review and track the secondhand car parts you've ordered.</p>
            </div>

            {error && <div className="banner" role="alert">{error}</div>}

            <div className="filter-toolbar">
                <div className="filter-search">
                    <label htmlFor="order-search">Search my orders</label>
                    <input id="order-search" type="text" placeholder="Order number or part name" className="form-input"
                        value={search} onChange={(e) => setSearch(e.target.value)} />
                </div>
                <div className="filter-status">
                    <label htmlFor="order-status">Order status</label>
                    <select id="order-status" className="form-input" value={status} onChange={(e) => setStatus(e.target.value)}>
                        <option value="all">All statuses</option>
                        <option value="pending">Processing</option>
                        <option value="shipped">Shipped</option>
                        <option value="completed">Completed</option>
                        <option value="cancelled">Cancelled</option>
                    </select>
                </div>
            </div>

            <div className="card">
                <h3 className="card-title">Order list</h3>
                {orders === null ? (
                    <p>{error ? '' : 'Loading orders…'}</p>
                ) : orders.length === 0 ? (
                    <p>You haven't ordered anything yet. <Link to="/browse" className="text-link">Browse parts</Link></p>
                ) : (
                    <>
                        <p className="card-subtitle">{shown.length} of {orders.length} orders · Newest first · Only your records are shown</p>
                        <table className="data-table">
                            <thead>
                                <tr>
                                    <th scope="col">Order</th>
                                    <th scope="col">Date</th>
                                    <th scope="col">Secondhand car part</th>
                                    <th scope="col">Qty</th>
                                    <th scope="col">Status</th>
                                </tr>
                            </thead>
                            <tbody>
                                {shown.length === 0 && <tr><td colSpan="5">No matching orders found.</td></tr>}
                                {shown.map((o) => (
                                    <tr key={o.id} className={o.id === selectedId ? 'selected-order-row' : ''} tabIndex={0}
                                        aria-label={`View order ${orderNumber(o.id)}`}
                                        onClick={() => setSelectedId(o.id)}
                                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedId(o.id); } }}>
                                        <td><strong>{orderNumber(o.id)}</strong></td>
                                        <td>{formatDate(o.createdAt)}</td>
                                        <td><strong>{o.items.map((i) => i.title).join(', ')}</strong></td>
                                        <td>{o.items.reduce((n, i) => n + i.quantity, 0)}</td>
                                        <td><StatusBadge status={o.status} /></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </>
                )}
            </div>

            {selected && (
                <OrderDetail order={selected} counterpart={<>Seller: {selected.seller ?? 'Unknown'} <Rating rating={selected.sellerRating} /></>}>
                    <ContactLinks contact={selected.sellerContact} />
                    <div className="inline-actions">
                        {(selected.status === 'pending' || selected.status === 'awaiting_payment') && (
                            <button type="button" className="btn-secondary" disabled={busy}
                                onClick={cancelSelected}>
                                Cancel order
                            </button>
                        )}
                        {selected.status === 'shipped' && (
                            <button type="button" className="btn-primary" disabled={busy} onClick={() => change(selected, 'completed')}>
                                I received it
                            </button>
                        )}
                    </div>
                    <ReviewPanel key={selected.id} order={selected}
                        onReviewed={(updated) => setOrders((list) => list.map((o) => (o.id === updated.id ? updated : o)))} />
                </OrderDetail>
            )}
        </div>
    );
}
