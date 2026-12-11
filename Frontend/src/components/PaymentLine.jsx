import { formatDateTime, formatUSD } from '../utils/format';

// One line saying how an order was paid. Orders from before online payments
// (or with payments switched off) say they were simulated.
export default function PaymentLine({ payment }) {
    if (!payment) return <p className="order-summary-note">Simulated order: no payment was taken.</p>;
    const amount = payment.amountUsd ? ` · ${formatUSD(payment.amountUsd)}` : '';
    switch (payment.status) {
        case 'captured':
            return (
                <p className="payment-line payment-ok">
                    <strong>Paid with PayPal</strong>{amount} · {formatDateTime(payment.capturedAt)}
                    {payment.captureId && <span className="payment-ref">Transaction {payment.captureId}</span>}
                </p>
            );
        case 'refunded':
            return (
                <p className="payment-line">
                    <strong>Refunded to PayPal</strong>{amount} · {formatDateTime(payment.refundedAt)}
                    {payment.refundId && <span className="payment-ref">Refund {payment.refundId}</span>}
                </p>
            );
        case 'awaiting':
            return (
                <p className="payment-line payment-wait">
                    <strong>Waiting for PayPal payment</strong>{amount} · parts held until {formatDateTime(payment.holdUntil)}
                </p>
            );
        case 'expired':
            return <p className="payment-line">Not paid in time: the parts were released and nothing was charged.</p>;
        case 'abandoned':
            return <p className="payment-line">Payment cancelled: nothing was charged.</p>;
        default:
            return null;
    }
}
