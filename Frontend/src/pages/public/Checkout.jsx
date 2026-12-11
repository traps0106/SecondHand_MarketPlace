import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { clearCart, getCart } from '../../api/cart';
import { placeOrder } from '../../api/orders';
import { getPart } from '../../api/parts';
import BackButton from '../../components/BackButton';
import PartThumb from '../../components/PartThumb';
import PayPalCheckout from '../../components/PayPalCheckout';
import useMeta from '../../hooks/useMeta';
import { bhdToUsd, formatBHD, formatUSD, yearRange } from '../../utils/format';
import { checkoutTotals, percent } from '../../utils/fees';

// Checkout: review the order, then pay.
//   /checkout                       -> everything in the cart
//   /checkout?part=<id>&qty=<n>     -> "Buy now" for one part (the cart is left as it is)
// Prices and stock shown here come from the server; the server checks them
// again when the payment starts.
export default function Checkout() {
    const navigate = useNavigate();
    const [params] = useSearchParams();
    const buyNowId = params.get('part');
    const buyNowQty = Math.max(1, Number.parseInt(params.get('qty') ?? '1', 10) || 1);
    const { meta } = useMeta();
    const payments = meta?.payments ?? null; // null: PayPal not configured, orders are simulated

    const [lines, setLines] = useState(null); // [{ part, qty, lineTotal, stockIssue }]
    const [error, setError] = useState('');
    const [placing, setPlacing] = useState(false);

    useEffect(() => {
        let cancelled = false;
        const load = buyNowId
            ? getPart(buyNowId).then((part) => {
                  if (!part) throw new Error('This part is no longer available.');
                  const qty = Math.min(buyNowQty, Math.max(part.stock, 1));
                  return [{ part, qty, lineTotal: part.price * qty, stockIssue: part.stock < 1 ? 'out_of_stock' : null }];
              })
            : getCart().then((cart) => cart.items);
        load.then((l) => !cancelled && setLines(l)).catch((e) => !cancelled && setError(e.message));
        return () => {
            cancelled = true;
        };
    }, [buyNowId, buyNowQty]);

    // Subtotal, the buyer's service fee and the total, worked out like the server does.
    const feeRate = meta?.serviceFeeRate ?? null;
    const totals = useMemo(() => checkoutTotals(lines ?? [], feeRate ?? 0), [lines, feeRate]);
    const total = totals.total;
    const count = (lines ?? []).reduce((n, l) => n + l.qty, 0);
    const sellers = new Set((lines ?? []).map((l) => l.part.seller)).size;
    const blocked = (lines ?? []).some((l) => l.stockIssue === 'out_of_stock');
    const items = (lines ?? []).map(({ part, qty }) => ({ listingId: part.id, quantity: qty }));

    const back = buyNowId
        ? <BackButton to={`/parts/${buyNowId}`} label="Back to the part" />
        : <BackButton to="/cart" label="Back to cart" />;

    const showReceipt = (order) => navigate('/order-confirmation', { state: { order }, replace: true });

    // Paid with PayPal: the server confirmed the capture.
    const paid = async (result) => {
        if (!buyNowId) await clearCart().catch(() => {});
        showReceipt({ orders: result.orders, grandTotal: result.totalBhd, amount: result.amount });
    };

    // Without PayPal: the simulated order the project used before.
    const placeSimulated = async () => {
        setPlacing(true);
        try {
            const order = await placeOrder(items);
            if (!buyNowId) await clearCart().catch(() => {});
            showReceipt(order);
        } catch (e) {
            setError(e.message);
            setPlacing(false);
        }
    };

    if (!lines) {
        return (
            <div className="checkout-page">
                {back}
                {error ? <div className="banner banner-error" role="alert">{error}</div> : <p>Loading your order…</p>}
            </div>
        );
    }

    if (lines.length === 0) {
        return (
            <div className="checkout-page">
                {back}
                <h2 className="page-heading">Checkout</h2>
                <p>Your cart is empty. <Link to="/browse" className="text-link">Browse parts</Link></p>
            </div>
        );
    }

    return (
        <div className="checkout-page">
            {back}
            <h2 className="page-heading">Checkout</h2>
            {error && <div className="banner banner-error" role="alert">{error}</div>}

            <section className="card" aria-labelledby="summary-title">
                <h3 className="card-title" id="summary-title">Order summary</h3>
                <ul className="summary-list">
                    {lines.map(({ part, qty, lineTotal, stockIssue }) => (
                        <li key={part.id} className="summary-item">
                            <PartThumb part={part} />
                            <div className="summary-item-body">
                                <Link to={`/parts/${part.id}`} className="summary-item-name">{part.name}</Link>
                                <span className="listing-meta">{yearRange(part)} · {part.make} {part.model} · Seller: {part.seller}</span>
                                <span className="listing-meta">{qty} × {formatBHD(part.price)}</span>
                                {stockIssue === 'out_of_stock' && <span className="field-error">No longer in stock</span>}
                                {stockIssue === 'reduced' && <span className="field-error">Only {part.stock} left; quantity reduced</span>}
                            </div>
                            <strong className="summary-item-total">{formatBHD(lineTotal)}</strong>
                        </li>
                    ))}
                </ul>

                <dl className="summary-totals">
                    <dt>Subtotal ({count} {count === 1 ? 'item' : 'items'})</dt><dd>{formatBHD(totals.subtotal)}</dd>
                    <dt>Service fee{feeRate !== null && ` (${percent(feeRate)})`}</dt>
                    <dd>{feeRate === null ? '…' : formatBHD(totals.serviceFee)}</dd>
                    <dt>Delivery</dt><dd>Arranged with the seller</dd>
                    <dt className="summary-grand">Total</dt><dd className="summary-grand">{feeRate === null ? '…' : formatBHD(total)}</dd>
                    {payments && (
                        <>
                            <dt>Charged by PayPal</dt>
                            <dd>about {formatUSD(bhdToUsd(total, payments.bhdToUsdRate))}</dd>
                        </>
                    )}
                </dl>
                {sellers > 1 && (
                    <p className="listing-meta">These parts come from {sellers} sellers: you pay once, and each seller gets their own order.</p>
                )}
                <p className="listing-meta">
                    The service fee keeps Parts Market running: it covers secure payment and buyer support.
                </p>
            </section>

            <section className="card order-total-card" aria-labelledby="pay-title">
                <h3 className="card-title" id="pay-title">Payment</h3>
                {blocked ? (
                    <p className="summary-line" role="alert">
                        Some parts are no longer in stock. {buyNowId ? 'Go back to the part.' : 'Remove them from your cart to continue.'}
                    </p>
                ) : feeRate === null ? (
                    <p className="listing-meta">Loading…</p>
                ) : payments ? (
                    <>
                        <p className="listing-meta">Your parts are held for {payments.holdMinutes} minutes while you pay with PayPal.</p>
                        <PayPalCheckout payments={payments} totalBhd={total} items={items} onPaid={paid} />
                    </>
                ) : (
                    <>
                        <p className="listing-meta">Simulated order: no payment is taken. Stock is checked when you place the order.</p>
                        <button type="button" className="btn-primary" disabled={placing} onClick={placeSimulated}>
                            {placing ? 'Placing order…' : 'Place order'}
                        </button>
                    </>
                )}
            </section>
        </div>
    );
}
