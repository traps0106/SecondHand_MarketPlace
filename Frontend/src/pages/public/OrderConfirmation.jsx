import { useCallback, useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { getOrder } from '../../api/orders';
import OrderDetail from '../../components/OrderTracking';
import { ContactLinks, Rating, ReviewPanel } from '../../components/Rating';
import useOrderUpdates from '../../hooks/useOrderUpdates';
import { formatBHD, formatUSD } from '../../utils/format';

// Shows the order(s) the server just created, then follows them live as the
// simulated courier ships and delivers them. Nothing here is computed on the
// client: totals, status and tracking come from the API.
export default function OrderConfirmation() {
    const { state } = useLocation();
    const placed = state?.order;
    const [orders, setOrders] = useState(() => (placed ? placed.orders ?? [placed] : []));

    const reload = useCallback(() => {
        Promise.all(orders.map((o) => getOrder(o.id)))
            .then(setOrders)
            .catch(() => {}); // keep showing the last known state
    }, [orders]);
    useOrderUpdates(orders, reload);

    // Reached by Back or a refresh, there is no fresh order to show: open the order history instead.
    if (!placed) return <Navigate to="/account/order-history" replace />;

    const allDone = orders.every((o) => o.status === 'completed');

    return (
        <div className="checkout-page">
            <div className="banner banner-success" role="status">
                {allDone
                    ? '✓ Delivered: your order is complete (simulated). Rate the seller below.'
                    : state.order.amount
                        ? `✓ Payment received: ${formatUSD(state.order.amount.value)} through PayPal`
                        : '✓ Order placed successfully (simulated)'}
            </div>

            <h2 className="page-heading">
                {orders.length === 1 ? 'Thanks for your order' : `${orders.length} orders placed`}
            </h2>
            <p className="listing-meta">
                {orders.length > 1 && `Your parts come from ${orders.length} sellers, so each seller has their own order. `}
                The parts are now reserved for you and no longer on sale to anyone else.
                Watch this page: the order is shipped and then delivered automatically.
            </p>

            {orders.map((order) => (
                <OrderDetail key={order.id} order={order}
                    counterpart={<>Seller: {order.seller ?? 'Unknown'} <Rating rating={order.sellerRating} /></>}>
                    <ContactLinks contact={order.sellerContact} />
                    <ReviewPanel order={order}
                        onReviewed={(updated) => setOrders((list) => list.map((o) => (o.id === updated.id ? updated : o)))} />
                </OrderDetail>
            ))}

            {orders.length > 1 && <p className="price-large">Grand total: {formatBHD(placed.grandTotal)}</p>}

            <div className="delete-actions">
                <Link to="/account/order-history" className="btn-primary btn-link">View order history</Link>
                <Link to="/browse" className="btn-secondary btn-link">Keep browsing</Link>
            </div>
        </div>
    );
}
