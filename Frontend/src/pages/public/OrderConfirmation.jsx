import { Link, Navigate, useLocation } from 'react-router-dom';
import { formatBHD, formatDateTime, formatUSD, orderNumber, orderStatusLabel } from '../../utils/format';
import PaymentLine from '../../components/PaymentLine';

// Shows the order(s) the server just created. Nothing here is computed on the
// client: totals, status and stock come from the API response.
export default function OrderConfirmation() {
    const { state } = useLocation();
    // Reached by Back or a refresh, there is no fresh order to show: open the order history instead.
    if (!state?.order) return <Navigate to="/account/order-history" replace />;
    const orders = state.order.orders ?? [state.order];

    return (
        <div className="checkout-page">
            <div className="banner banner-success" role="status">
                {state.order.amount
                    ? `✓ Payment received: ${formatUSD(state.order.amount.value)} through PayPal`
                    : '✓ Order placed successfully (simulated)'}
            </div>

            <h2 className="page-heading">
                {orders.length === 1 ? `Order ${orderNumber(orders[0].id)}` : `${orders.length} orders placed`}
            </h2>
            {orders.length > 1 && (
                <p className="listing-meta">Your parts come from {orders.length} sellers, so each seller has their own order.</p>
            )}

            {orders.map((order) => (
                <section className="card" key={order.id} aria-label={`Order ${orderNumber(order.id)}`}>
                    <h3 className="card-title">{orderNumber(order.id)} · {order.seller ?? 'Seller'}</h3>
                    {order.items.map((item) => (
                        <p className="summary-line" key={item.listingId}>
                            {item.title} × {item.quantity} · {formatBHD(item.lineTotal)}
                        </p>
                    ))}
                    <p className="summary-line">Total: {formatBHD(order.totalAmount)}</p>
                    <PaymentLine payment={order.payment} />
                    <p className="summary-line">
                        Status: {orderStatusLabel(order.status)} · Placed {formatDateTime(order.createdAt)}
                    </p>
                </section>
            ))}

            {orders.length > 1 && <p className="price-large">Grand total: {formatBHD(state.order.grandTotal)}</p>}

            <div className="delete-actions">
                <Link to="/account/order-history" className="btn-primary btn-link">Track my orders</Link>
                <Link to="/browse" className="btn-secondary btn-link">Keep browsing</Link>
            </div>
        </div>
    );
}
