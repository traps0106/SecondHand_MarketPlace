import { useCallback, useEffect, useState } from 'react';
import { getRevenue } from '../../api/admin';
import { BarList, ColumnChart } from '../../components/Charts';
import { StatusBadge } from '../../components/OrderTracking';
import useAutoRefresh from '../../hooks/useAutoRefresh';
import { percent } from '../../utils/fees';
import { formatAmount, formatDate, orderNumber } from '../../utils/format';

const PERIODS = [7, 30, 90];
const bhd = (n) => `BHD ${formatAmount(n)}`;
const bhdAxis = (n) => (n >= 1000 ? `${Math.round(n / 100) / 10}K` : String(Math.round(n * 10) / 10));

function StatTile({ label, value, sub }) {
    return (
        <div className="stat-tile">
            <p className="stat-label">{label}</p>
            <p className="stat-value">{value}</p>
            {sub && <p className="stat-sub">{sub}</p>}
        </div>
    );
}

// How one sale's money is split: the buyer pays the price plus the service fee,
// the seller receives the price minus the commission, and the marketplace keeps both.
function SaleSplit({ price, rates }) {
    const fee = Math.round(price * rates.serviceFee * 1000) / 1000;
    const commission = Math.round(price * rates.sellerCommission * 1000) / 1000;
    return (
        <dl className="order-money revenue-split">
            <dt>Part price</dt><dd>{bhd(price)}</dd>
            <dt>Buyer pays (+{percent(rates.serviceFee)} service fee)</dt><dd>{bhd(price + fee)}</dd>
            <dt>Seller receives (−{percent(rates.sellerCommission)} commission)</dt><dd>{bhd(price - commission)}</dd>
            <dt className="order-money-total">Parts Market keeps</dt><dd className="order-money-total">{bhd(fee + commission)}</dd>
        </dl>
    );
}

// What Parts Market earns: buyers' service fees plus sellers' commissions,
// on orders that were paid and not cancelled (cancelled orders are refunded).
export default function Revenue() {
    const [days, setDays] = useState(30);
    const [report, setReport] = useState(null);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);

    const load = useCallback(() => {
        setLoading(true);
        return getRevenue(days)
            .then((res) => {
                setReport(res);
                setError('');
            })
            .catch((err) => setError(err.message))
            .finally(() => setLoading(false));
    }, [days]);

    useEffect(() => {
        let cancelled = false;
        getRevenue(days)
            .then((res) => !cancelled && (setReport(res), setError('')))
            .catch((err) => !cancelled && setError(err.message));
        return () => {
            cancelled = true;
        };
    }, [days]);
    useAutoRefresh(load);

    const r = report;
    const example = r?.transactions[0]?.sale || 18;

    return (
        <div>
            <div className="page-toolbar">
                <div className="page-heading">
                    <h2>Revenue</h2>
                    <p>What Parts Market earns from every sale: the buyer’s service fee plus the seller’s commission.</p>
                </div>
                <div className="toolbar-actions">
                    <div className="filter-status">
                        <label htmlFor="revenue-period">Period</label>
                        <select id="revenue-period" className="form-input" value={days} onChange={(e) => setDays(Number(e.target.value))}>
                            {PERIODS.map((d) => <option key={d} value={d}>Last {d} days</option>)}
                        </select>
                    </div>
                    <button type="button" className="btn-secondary" onClick={load} disabled={loading}>
                        {loading ? 'Refreshing…' : 'Refresh'}
                    </button>
                </div>
            </div>
            {r && <p className="updated-at">Updated {new Date(r.generatedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} · days in {r.timeZone}</p>}
            {error && <div className="banner banner-error" role="alert">{error}</div>}

            {!r ? (
                !error && <p className="card-subtitle">Loading…</p>
            ) : (
                <>
                    <div className="stat-grid">
                        <StatTile label={`Marketplace earnings (${days} days)`} value={bhd(r.period.earnings)}
                            sub={`${bhd(r.allTime.earnings)} all time`} />
                        <StatTile label={`Buyer service fees (${percent(r.rates.serviceFee)})`} value={bhd(r.period.buyerFees)}
                            sub="Added on top at checkout" />
                        <StatTile label={`Seller commissions (${percent(r.rates.sellerCommission)})`} value={bhd(r.period.sellerCommissions)}
                            sub="Taken from each sale" />
                        <StatTile label="Parts sold" value={bhd(r.period.sales)} sub={`${r.period.orders} ${r.period.orders === 1 ? 'order' : 'orders'}`} />
                        <StatTile label="Buyers paid" value={bhd(r.period.buyersPaid)} sub="Parts plus service fees" />
                        <StatTile label="Paid to sellers" value={bhd(r.period.paidToSellers)} sub="Parts minus commissions" />
                    </div>

                    <div className="chart-grid">
                        <section className="card">
                            <h3 className="card-title">Earnings per day (BHD)</h3>
                            <ColumnChart data={r.daily} valueKey="earnings" valueLabel="BHD earned" format={bhdAxis}
                                summary={`Marketplace earnings per day: ${bhd(r.period.earnings)} over ${days} days`} />
                        </section>
                        <section className="card">
                            <h3 className="card-title">How a sale is split</h3>
                            <p className="card-subtitle">
                                {r.transactions.length ? 'The latest sale' : 'Example'}: a part for {bhd(example)}.
                            </p>
                            <SaleSplit price={example} rates={r.rates} />
                            <h3 className="card-title" style={{ marginTop: '1.25rem' }}>Settled and in progress</h3>
                            <dl className="order-money">
                                <dt>Settled (completed orders)</dt><dd>{bhd(r.settled.earnings)}</dd>
                                <dt>In progress (can still be cancelled)</dt><dd>{bhd(r.inProgress.earnings)}</dd>
                                <dt>Refunded ({r.refunded.orders} {r.refunded.orders === 1 ? 'order' : 'orders'})</dt><dd>{bhd(r.refunded.value)}</dd>
                            </dl>
                        </section>
                        <section className="card">
                            <h3 className="card-title">Top sellers by commission</h3>
                            <BarList rows={r.topSellers.map((s) => ({ label: s.seller ?? 'Deleted account', value: s.sellerCommissions }))}
                                format={bhd} emptyText="No sales in this period." />
                        </section>
                    </div>

                    <section className="card">
                        <h3 className="card-title">Sales</h3>
                        {r.transactions.length === 0 ? (
                            <p className="empty-state">No sales in the last {days} days.</p>
                        ) : (
                            <>
                                <p className="card-subtitle">Newest first · {r.transactions.length === r.period.orders ? `${r.period.orders} sales` : `latest ${r.transactions.length} of ${r.period.orders} sales`} · cancelled orders are left out</p>
                                <div className="table-scroll">
                                    <table className="data-table revenue-table">
                                        <thead>
                                            <tr>
                                                <th scope="col">Order</th>
                                                <th scope="col">Date</th>
                                                <th scope="col">Seller</th>
                                                <th scope="col">Buyer</th>
                                                <th scope="col" className="num">Sale</th>
                                                <th scope="col" className="num">Buyer paid</th>
                                                <th scope="col" className="num">Seller receives</th>
                                                <th scope="col" className="num">We earn</th>
                                                <th scope="col">Status</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {r.transactions.map((t) => (
                                                <tr key={t.id} title={t.items}>
                                                    <td><strong>{orderNumber(t.id)}</strong></td>
                                                    <td>{formatDate(t.createdAt)}</td>
                                                    <td>{t.seller ?? 'Deleted account'}</td>
                                                    <td>{t.buyer ?? 'Deleted account'}</td>
                                                    <td className="num">{formatAmount(t.sale)}</td>
                                                    <td className="num">{formatAmount(t.buyerPaid)}</td>
                                                    <td className="num">{formatAmount(t.sellerReceives)}</td>
                                                    <td className="num"><strong>{formatAmount(t.earnings)}</strong></td>
                                                    <td><StatusBadge status={t.status} /></td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </>
                        )}
                    </section>
                </>
            )}
        </div>
    );
}
