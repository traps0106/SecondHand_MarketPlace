import React, { useEffect, useState } from 'react';
import PaymentLine from './PaymentLine';
import OrderMoney from './OrderMoney';
import { formatBHD, formatDateTime, orderNumber, orderStatusLabel } from '../utils/format';

// Status steps shown in the tracking line, in order. A cancelled order shows its own history instead.
const STEPS = ['pending', 'shipped', 'completed'];
const PAID_STEPS = ['awaiting_payment', ...STEPS];

export function StatusBadge({ status }) {
    return <span className={`status-badge ${status === 'cancelled' ? 'status-cancelled' : ''}`}>{orderStatusLabel(status)}</span>;
}

// "Ships in 12s" style countdown to the order's next simulated step.
function NextStep({ step }) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, []);
    const seconds = Math.ceil((new Date(step.at).getTime() - now) / 1000);
    const what = step.status === 'shipped' ? 'The seller ships it' : 'It is delivered and the order completes';
    return (
        <p className="next-step" role="status">
            <span className="next-step-dot" aria-hidden="true" />
            {seconds > 0 ? `${what} in about ${seconds}s.` : 'Updating…'}
        </p>
    );
}

// Detail card for one order: items, totals and a tracking timeline.
// `children` holds the action buttons (cancel, ship, ...).
export default function OrderDetail({ order, counterpart, children }) {
    const reached = new Map(order.history.map((h) => [h.status, h.at]));
    const steps = order.status === 'cancelled' ? order.history.map((h) => h.status) : order.payment ? PAID_STEPS : STEPS;

    return (
        <div className="card" aria-live="polite">
            <h3 className="card-title">Order {orderNumber(order.id)} <StatusBadge status={order.status} /></h3>
            {order.items.map((item) => (
                <p className="order-summary-part" key={item.listingId}>
                    {item.title} × {item.quantity} · {formatBHD(item.unitPrice)} each
                </p>
            ))}
            <p className="order-summary-details">
                {counterpart} · Placed {formatDateTime(order.createdAt)}
            </p>

            <ol className="timeline" aria-label="Order tracking">
                {steps.map((step) => (
                    <li key={step} className={reached.has(step) ? '' : 'pending-step'}>
                        <strong>{orderStatusLabel(step)}</strong>
                        {reached.has(step) ? formatDateTime(reached.get(step)) : 'Not yet'}
                    </li>
                ))}
            </ol>

            {order.nextStep && <NextStep step={order.nextStep} />}
            {order.status === 'completed' && <p className="next-step next-step-done">✓ Delivered. This order is complete.</p>}
            <OrderMoney order={order} />
            <PaymentLine payment={order.payment} />
            <p className="order-summary-note">Delivery is simulated.</p>
            {children}
        </div>
    );
}
