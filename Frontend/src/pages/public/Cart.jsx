import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { formatBHD, yearRange } from '../../utils/format';
import { clearCart, getCart, removeFromCart, setCartQty } from '../../api/cart';
import { placeOrder } from '../../api/orders';
import BackButton from '../../components/BackButton';
import PartThumb from '../../components/PartThumb';
import PayPalCheckout from '../../components/PayPalCheckout';
import useMeta from '../../hooks/useMeta';

export default function Cart() {
    const [cart, setCart] = useState(null);
    const [error, setError] = useState('');
    const [placing, setPlacing] = useState(false);
    const navigate = useNavigate();
    const { meta } = useMeta();
    const payments = meta?.payments ?? null; // null: PayPal not configured, orders are simulated

    // Paid with PayPal: the server confirmed the capture. Empty the cart and show the receipt.
    const paid = async (result) => {
        await clearCart().catch(() => {});
        navigate('/order-confirmation', {
            state: { order: { orders: result.orders, grandTotal: result.totalBhd, amount: result.amount } },
            replace: true,
        });
    };

    const run = useCallback(async (action) => {
        try {
            setCart(await action());
            setError('');
        } catch (e) {
            setError(e.message);
        }
    }, []);

    useEffect(() => {
        getCart().then(setCart).catch((e) => setError(e.message));
    }, []);

    // Checkout: the server re-checks stock and prices, creates the order(s) and
    // takes the stock in one transaction. Only then is the cart emptied.
    const checkout = async () => {
        setPlacing(true);
        try {
            const order = await placeOrder(cart.items.map(({ part, qty }) => ({ listingId: part.id, quantity: qty })));
            await clearCart().catch(() => {});
            navigate('/order-confirmation', { state: { order }, replace: true });
        } catch (e) {
            setError(e.message);
            getCart().then(setCart).catch(() => {}); // show the latest stock
            setPlacing(false);
        }
    };

    const blocked = cart?.items.some((i) => i.stockIssue === 'out_of_stock');

    if (!cart) {
        return error ? <div className="banner" role="alert">{error}</div> : <p>Loading cart…</p>;
    }

    return (
        <div className="checkout-page">
            <BackButton to="browse" label="Back to browse" />
            <h2 className="page-heading">Shopping cart</h2>
            {error && <div className="banner" role="alert">{error}</div>}

            {cart.items.length === 0 ? (
                <p>
                    Your cart is empty. <Link to="/browse" className="text-link">Browse parts</Link>
                </p>
            ) : (
                <>
                    {cart.items.map(({ part, qty, lineTotal, stockIssue }) => (
                        <section className="card clickable-card item-card" key={part.id} aria-label={part.name}>
                            <div className="item-card-body">
                                <h3 className="card-title">
                                    <Link to={`/parts/${part.id}`} className="card-link">{part.name}</Link>
                                </h3>
                                <p className="summary-line">
                                    {yearRange(part)} · {part.make} {part.model} · Seller: {part.seller}
                                </p>
                                <p className="summary-line">{formatBHD(part.price)} each · {part.stock} in stock</p>
                                {stockIssue === 'out_of_stock' && (
                                    <p className="summary-line" role="alert">This part is now out of stock — remove it to continue.</p>
                                )}
                                {stockIssue === 'reduced' && (
                                    <p className="summary-line" role="alert">Only {part.stock} left, quantity reduced.</p>
                                )}

                                <div className="stepper">
                                    <button type="button" className="btn-secondary" aria-label={`Decrease quantity of ${part.name}`}
                                        disabled={qty <= 1} onClick={() => run(() => setCartQty(part.id, qty - 1))}>−</button>
                                    <span className="stepper-input" aria-live="polite">{qty}</span>
                                    <button type="button" className="btn-secondary" aria-label={`Increase quantity of ${part.name}`}
                                        disabled={qty >= part.stock} onClick={() => run(() => setCartQty(part.id, qty + 1))}>+</button>
                                </div>
                                <p className="summary-line">Subtotal: {formatBHD(lineTotal)}</p>
                                <button type="button" className="btn-secondary" onClick={() => run(() => removeFromCart(part.id))}>
                                    Remove
                                </button>
                            </div>
                            <PartThumb part={part} />
                        </section>
                    ))}

                    <section className="card order-total-card" aria-labelledby="cart-total-title">
                        <h3 className="card-title" id="cart-total-title">Order total</h3>
                        <p className="summary-line">{cart.itemCount} {cart.itemCount === 1 ? 'item' : 'items'}</p>
                        <p className="price-large">{formatBHD(cart.total)}</p>
                        {payments ? (
                            <>
                                <p className="listing-meta">Stock is checked and held for {payments.holdMinutes} minutes while you pay.</p>
                                {blocked
                                    ? <p className="summary-line" role="alert">Remove the out-of-stock parts to pay.</p>
                                    : <PayPalCheckout payments={payments} totalBhd={cart.total}
                                        items={cart.items.map(({ part, qty }) => ({ listingId: part.id, quantity: qty }))}
                                        onPaid={paid} />}
                            </>
                        ) : (
                            <p className="listing-meta">Simulated order — no payment is taken. Stock is checked when you place the order.</p>
                        )}
                    </section>

                    <div className="delete-actions">
                        {!payments && (
                            <button type="button" className="btn-primary" disabled={placing || blocked} onClick={checkout}>
                                {placing ? 'Placing order…' : 'Place order'}
                            </button>
                        )}
                        <button type="button" className="btn-secondary" onClick={() => run(clearCart)}>Clear cart</button>
                        <Link to="/browse" className="btn-secondary btn-link">Keep browsing</Link>
                    </div>
                </>
            )}
        </div>
    );
}
