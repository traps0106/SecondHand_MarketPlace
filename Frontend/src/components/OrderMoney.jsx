import { formatBHD } from '../utils/format';
import { percent } from '../utils/fees';

// An order's money, from the point of view of whoever is looking:
//   seller -> sale, the marketplace's commission, and what they earn
//   buyer  -> items, the service fee, and what they paid
// The API only sends the commission figures to the order's seller.
export default function OrderMoney({ order }) {
    if (order.sellerEarnings !== undefined) {
        return (
            <dl className="order-money">
                <dt>Sale</dt><dd>{formatBHD(order.totalAmount)}</dd>
                {order.sellerCommission > 0 && (
                    <><dt>Commission ({percent(order.sellerCommissionRate)})</dt><dd>−{formatBHD(order.sellerCommission)}</dd></>
                )}
                <dt className="order-money-total">You earn</dt><dd className="order-money-total">{formatBHD(order.sellerEarnings)}</dd>
            </dl>
        );
    }
    if (!order.serviceFee) {
        return <dl className="order-money"><dt className="order-money-total">Total</dt><dd className="order-money-total">{formatBHD(order.totalAmount)}</dd></dl>;
    }
    return (
        <dl className="order-money">
            <dt>Subtotal</dt><dd>{formatBHD(order.totalAmount)}</dd>
            <dt>Service fee ({percent(order.serviceFeeRate)})</dt><dd>{formatBHD(order.serviceFee)}</dd>
            <dt className="order-money-total">Total</dt><dd className="order-money-total">{formatBHD(order.buyerTotal)}</dd>
        </dl>
    );
}
