// The marketplace's fees, worked out the same way as the server (per seller
// order, rounded to the fils) so the checkout preview matches what is charged.
// The server's figures are what count; this is only for showing them early.

const milli = (bhd) => Math.round(bhd * 1000);

// lines: [{ part: { price, sellerId }, qty }] -> { subtotal, serviceFee, total } in BHD
export function checkoutTotals(lines, serviceFeeRate) {
    const bySeller = new Map();
    for (const { part, qty } of lines) {
        bySeller.set(part.sellerId, (bySeller.get(part.sellerId) ?? 0) + milli(part.price) * qty);
    }
    let subtotal = 0;
    let fee = 0;
    for (const sellerMilli of bySeller.values()) {
        subtotal += sellerMilli;
        fee += Math.round(sellerMilli * serviceFeeRate);
    }
    return { subtotal: subtotal / 1000, serviceFee: fee / 1000, total: (subtotal + fee) / 1000 };
}

// What a seller receives for `price` after the marketplace's commission.
export const sellerReceives = (price, commissionRate) => (milli(price) - Math.round(milli(price) * commissionRate)) / 1000;

export const percent = (rate) => `${Math.round(rate * 1000) / 10}%`;

// A seller's takings from their received orders (as the API sends them to the
// seller). Cancelled orders were refunded, so they earn nothing. Completed
// orders are settled; pending and shipped ones are still on their way.
export function sellerEarningsSummary(orders) {
    const sum = (list, key) => list.reduce((n, o) => n + milli(o[key] ?? 0), 0) / 1000;
    const sales = (orders ?? []).filter((o) => o.status !== 'cancelled' && o.sellerEarnings !== undefined);
    const settled = sales.filter((o) => o.status === 'completed');
    const onTheWay = sales.filter((o) => o.status !== 'completed');
    return {
        orders: sales.length,
        sales: sum(sales, 'totalAmount'),
        commission: sum(sales, 'sellerCommission'),
        earnings: sum(sales, 'sellerEarnings'),
        settled: sum(settled, 'sellerEarnings'),
        onTheWay: sum(onTheWay, 'sellerEarnings'),
    };
}
