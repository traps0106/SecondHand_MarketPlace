import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getStats } from '../../api/admin';
import { BarList, ColumnChart } from '../../components/Charts';
import useAutoRefresh from '../../hooks/useAutoRefresh';
import useMeta from '../../hooks/useMeta';
import { formatAmount, orderStatusLabel } from '../../utils/format';

const PERIODS = [7, 30, 90];

function StatTile({ label, value, sub, to }) {
    const body = (
        <>
            <p className="stat-label">{label}</p>
            <p className="stat-value">{value}</p>
            {sub && <p className="stat-sub">{sub}</p>}
        </>
    );
    return <div className="stat-tile">{to ? <Link to={to} style={{ textDecoration: 'none' }}>{body}</Link> : body}</div>;
}

const count = (n) => n.toLocaleString('en-GB');
const bhd = (n) => `BHD ${formatAmount(n)}`;
const bhdAxis = (n) => (n >= 1000 ? `${Math.round(n / 100) / 10}K` : String(Math.round(n * 10) / 10));

// Live figures from the database: accounts, listings, orders and revenue.
export default function AdminDashboard() {
    const { statusLabel } = useMeta();
    const [days, setDays] = useState(30);
    const [stats, setStats] = useState(null);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);

    const load = useCallback(() => {
        setLoading(true);
        return getStats(days)
            .then((res) => {
                setStats(res);
                setError('');
            })
            .catch((err) => setError(err.message))
            .finally(() => setLoading(false));
    }, [days]);

    useEffect(() => {
        let cancelled = false;
        getStats(days)
            .then((res) => !cancelled && (setStats(res), setError('')))
            .catch((err) => !cancelled && setError(err.message));
        return () => {
            cancelled = true;
        };
    }, [days]);
    useAutoRefresh(load);

    const s = stats;

    return (
        <div>
            <div className="page-toolbar">
                <div className="page-heading">
                    <h2>Dashboard</h2>
                    <p>How Parts Market is being used, straight from the database.</p>
                </div>
                <div className="toolbar-actions">
                    <div className="filter-status">
                        <label htmlFor="period">Period</label>
                        <select id="period" className="form-input" value={days} onChange={(e) => setDays(Number(e.target.value))}>
                            {PERIODS.map((d) => <option key={d} value={d}>Last {d} days</option>)}
                        </select>
                    </div>
                    <button type="button" className="btn-secondary" onClick={load} disabled={loading}>
                        {loading ? 'Refreshing…' : 'Refresh'}
                    </button>
                </div>
            </div>
            {s && <p className="updated-at">Updated {new Date(s.generatedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} · days in {s.timeZone}</p>}
            {error && <div className="banner banner-error" role="alert">{error}</div>}

            {!s ? (
                !error && <p className="card-subtitle">Loading…</p>
            ) : (
                <>
                    <div className="stat-grid">
                        <StatTile label="Marketplace users" value={count(s.users.total)}
                            sub={`${count(s.users.buyers)} buyers · ${count(s.users.sellers)} sellers${s.users.suspended ? ` · ${s.users.suspended} suspended` : ''}`}
                            to="/admin/users" />
                        <StatTile label={`New sign-ups (${days} days)`} value={count(s.users.newInPeriod)} />
                        <StatTile label="Waiting for review" value={count(s.listings.byStatus.pending)}
                            sub="Open listing moderation" to="/admin/moderation" />
                        <StatTile label="Active listings" value={count(s.listings.byStatus.active)} sub={`${count(s.listings.total)} listings in total`} />
                        <StatTile label={`Orders (${days} days)`} value={count(s.orders.inPeriod)} sub={`${count(s.orders.total)} all time`} />
                        <StatTile label={`Order value (${days} days)`} value={bhd(s.orders.revenueInPeriod)}
                            sub={`${bhd(s.orders.lifetimeRevenue)} all time · excludes cancelled`} />
                        <StatTile label={`Marketplace earnings (${days} days)`} value={bhd(s.orders.earningsInPeriod ?? 0)}
                            sub={`${bhd(s.orders.feesInPeriod ?? 0)} buyer fees + ${bhd(s.orders.commissionsInPeriod ?? 0)} seller commissions · ${bhd(s.orders.lifetimeEarnings ?? 0)} all time`} />
                    </div>

                    <div className="chart-grid">
                        <section className="card">
                            <h3 className="card-title">New sign-ups per day</h3>
                            <ColumnChart data={s.daily} valueKey="signups" valueLabel="Sign-ups" />
                        </section>
                        <section className="card">
                            <h3 className="card-title">Orders per day</h3>
                            <ColumnChart data={s.daily} valueKey="orders" valueLabel="Orders" />
                        </section>
                        <section className="card">
                            <h3 className="card-title">Order value per day (BHD)</h3>
                            <ColumnChart data={s.daily} valueKey="revenue" valueLabel="BHD" format={bhdAxis}
                                summary={`Order value per day: ${bhd(s.orders.revenueInPeriod)} over ${days} days`} />
                        </section>
                        <section className="card">
                            <h3 className="card-title">Marketplace earnings per day (BHD)</h3>
                            <ColumnChart data={s.daily} valueKey="earnings" valueLabel="BHD earned" format={bhdAxis}
                                summary={`Marketplace earnings per day: ${bhd(s.orders.earningsInPeriod ?? 0)} over ${days} days`} />
                        </section>
                        <section className="card">
                            <h3 className="card-title">Orders by status (all time)</h3>
                            <BarList rows={Object.entries(s.orders.byStatus).map(([k, v]) => ({ label: orderStatusLabel(k), value: v }))}
                                emptyText="No orders yet." />
                        </section>
                        <section className="card">
                            <h3 className="card-title">Listings by status</h3>
                            <BarList rows={Object.entries(s.listings.byStatus).map(([k, v]) => ({ label: statusLabel(k), value: v }))}
                                emptyText="No listings yet." />
                        </section>
                        <section className="card">
                            <h3 className="card-title">Active listings by category</h3>
                            <BarList rows={s.listings.activeByCategory.map((c) => ({ label: c.category, value: c.count }))}
                                emptyText="No active listings yet." />
                        </section>
                    </div>
                </>
            )}
        </div>
    );
}
