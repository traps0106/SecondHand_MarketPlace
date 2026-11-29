import React from 'react';
import { formatBHD, formatDateTime, orderNumber, orderStatusLabel } from '../utils/format';

// Status steps shown in the tracking line, in order. A cancelled order shows its own history instead.
const STEPS = ['pending', 'shipped', 'completed'];

export function StatusBadge({ status }) {
    return <span className={`status-badge ${status === 'cancelled' ? 'status-cancelled' : ''}`}>{orderStatusLabel(status)}</span>;
}

// Detail card for one order: items, totals and a tracking timeline.
// `children` holds the action buttons (cancel, ship, ...).
export default function OrderDetail({ order, counterpart, children }) {
    const reached = new Map(order.history.map((h) => [h.status, h.at]));
    const steps = order.status === 'cancelled' ? order.history.map((h) => h.status) : STEPS;

    return (
        <div className="card" aria-live="polite">
            <h3 className="card-title">Order {orderNumber(order.id)}</h3>
            {order.items.map((item) => (
                <p className="order-summary-part" key={item.listingId}>
                    {item.title} × {item.quantity} · {formatBHD(item.unitPrice)} each
                </p>
            ))}
            <p className="order-summary-details">
                {counterpart} · Placed {formatDateTime(order.createdAt)} · Total {formatBHD(order.totalAmount)}
            </p>

            <ol className="timeline" aria-label="Order tracking">
                {steps.map((step) => (
                    <li key={step} className={reached.has(step) ? '' : 'pending-step'}>
                        <strong>{orderStatusLabel(step)}</strong>
                        {reached.has(step) ? formatDateTime(reached.get(step)) : 'Not yet'}
                    </li>
                ))}
            </ol>

            <p className="order-summary-note">Simulated order — no payment is taken.</p>
            {children}
        </div>
    );
}
