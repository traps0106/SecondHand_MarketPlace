import { useRef, useState } from 'react';
import { PayPalButtons, PayPalScriptProvider, usePayPalScriptReducer } from '@paypal/react-paypal-js';
import { cancelCheckout, captureCheckout, startCheckout } from '../api/checkout';
import { bhdToUsd, formatBHD, formatUSD } from '../utils/format';

// PayPal's own buttons (PayPal account, or card as a guest). The flow:
//   click  -> our server reserves the stock and creates the PayPal order
//   PayPal -> the buyer signs in and approves in PayPal's window
//   back   -> our server captures the payment and confirms the amount
// The page is told "paid" only after the server has confirmed the capture.
//
// `payments` is meta.payments from /api/meta; `items` are [{ listingId, quantity }].
export default function PayPalCheckout({ payments, items, totalBhd, onPaid, disabled = false }) {
    return (
        <PayPalScriptProvider
            options={{ clientId: payments.clientId, currency: payments.currency, intent: 'capture', components: 'buttons' }}>
            <Checkout payments={payments} items={items} totalBhd={totalBhd} onPaid={onPaid} disabled={disabled} />
        </PayPalScriptProvider>
    );
}

function Checkout({ payments, items, totalBhd, onPaid, disabled }) {
    const [{ isPending, isRejected }] = usePayPalScriptReducer();
    const [message, setMessage] = useState(null); // { kind: 'error' | 'info', text }
    const [working, setWorking] = useState(false);
    const checkout = useRef(null); // the checkout the PayPal window belongs to

    const close = async () => {
        const id = checkout.current?.checkoutId;
        checkout.current = null;
        if (id) await cancelCheckout(id).catch(() => {});
    };

    return (
        <div className="paypal-checkout">
            <p className="paypal-amount">
                {formatBHD(totalBhd)} <span>is charged as about {formatUSD(bhdToUsd(totalBhd, payments.bhdToUsdRate))} by PayPal</span>
            </p>
            {payments.environment === 'sandbox' && (
                <p className="paypal-sandbox" role="note">
                    <strong>Test mode:</strong> payments use PayPal's sandbox. Sign in with a sandbox buyer account; no real money is charged.
                </p>
            )}

            {message && (
                <div className={`banner ${message.kind === 'info' ? 'banner-success' : 'banner-error'}`} role={message.kind === 'info' ? 'status' : 'alert'}>
                    {message.text}
                </div>
            )}
            {working && <p className="listing-meta" role="status">Confirming your payment with PayPal…</p>}
            {isPending && <p className="listing-meta">Loading PayPal…</p>}
            {isRejected && <div className="banner banner-error" role="alert">PayPal couldn't load. Check your connection and reload the page.</div>}

            <PayPalButtons
                style={{ layout: 'vertical', shape: 'rect', label: 'pay', height: 45 }}
                disabled={disabled || working}
                forceReRender={[JSON.stringify(items), totalBhd]}
                createOrder={async () => {
                    setMessage(null);
                    try {
                        checkout.current = await startCheckout(items);
                        return checkout.current.paypalOrderId;
                    } catch (err) {
                        setMessage({ kind: 'error', text: err.message });
                        throw err; // tells PayPal not to open its window
                    }
                }}
                onApprove={async (data, actions) => {
                    setWorking(true);
                    try {
                        const result = await captureCheckout(checkout.current.checkoutId);
                        checkout.current = null;
                        onPaid(result);
                    } catch (err) {
                        // PayPal's guidance: on a declined card, let the buyer pick another way to pay.
                        if (err.code === 'INSTRUMENT_DECLINED') return actions.restart();
                        checkout.current = null;
                        setMessage({ kind: 'error', text: err.message });
                    } finally {
                        setWorking(false);
                    }
                }}
                onCancel={async () => {
                    await close();
                    setMessage({ kind: 'info', text: 'Payment cancelled. Nothing was charged and the parts are available again.' });
                }}
                onError={async () => {
                    await close();
                    setMessage((m) => m ?? { kind: 'error', text: 'Something went wrong with PayPal. Nothing was charged; please try again.' });
                }}
            />
        </div>
    );
}
