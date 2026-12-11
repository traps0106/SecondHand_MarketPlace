import React from 'react';
import { StatusBadge } from './OrderTracking';
import { Rating } from './Rating';
import { formatDate, orderNumber } from '../utils/format';

// Compact "recent orders" table. `who` is the other party to show: "buyer" or "seller".
export default function OrderRow({ orders, who, empty }) {
    if (orders === null) return <p>Loading…</p>;
    if (orders.length === 0) return <p>{empty}</p>;
    return (
        <table className="data-table">
            <thead>
                <tr><th>Order</th><th>Date</th><th>Secondhand car part</th><th>{who === 'buyer' ? 'Buyer' : 'Seller'}</th><th>Status</th></tr>
            </thead>
            <tbody>
                {orders.slice(0, 5).map((o) => (
                    <tr key={o.id}>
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
