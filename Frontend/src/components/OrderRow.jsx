import { useNavigate } from 'react-router-dom';
import { StatusBadge } from './OrderTracking';
import { Rating } from './Rating';
import { formatDate, orderNumber } from '../utils/format';

// Compact "recent orders" table. `who` is the other party to show: "buyer" or "seller".
// Each row opens that order on its full page (Sold items or Order history).
export default function OrderRow({ orders, who, empty }) {
    const navigate = useNavigate();
    const page = who === 'buyer' ? '/account/sold-items' : '/account/order-history';
    const open = (o) => navigate(`${page}?order=${encodeURIComponent(o.id)}`);
    if (orders === null) return <p>Loading…</p>;
    if (orders.length === 0) return <p>{empty}</p>;
    return (
        <table className="data-table">
            <thead>
                <tr><th>Order</th><th>Date</th><th>Secondhand car part</th><th>{who === 'buyer' ? 'Buyer' : 'Seller'}</th><th>Status</th></tr>
            </thead>
            <tbody>
                {orders.slice(0, 5).map((o) => (
                    <tr key={o.id} className="clickable-row" tabIndex={0} aria-label={`Open order ${orderNumber(o.id)}`}
                        onClick={() => open(o)}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(o); } }}>
                        <td><code>{orderNumber(o.id)}</code></td>
                        <td>{formatDate(o.createdAt)}</td>
                        <td>{o.items.map((i) => `${i.title} × ${i.quantity}`).join(', ')}</td>
                        <td>{o[who] ?? '—'} <Rating rating={o[`${who}Rating`]} /></td>
                        <td><StatusBadge status={o.status} /></td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
}
