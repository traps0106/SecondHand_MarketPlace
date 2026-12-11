import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { getCurrentUser } from '../../auth';
import { listMyListings } from '../../api/seller';
import { listMyOrders, listSoldOrders } from '../../api/orders';
import useMeta from '../../hooks/useMeta';
import OrderRow from '../../components/OrderRow';
import useOrderUpdates from '../../hooks/useOrderUpdates';
import { getSeller } from '../../api/sellers';
import { Rating } from '../../components/Rating';
import ListingStatus from '../../components/ListingStatus';
import { formatAmount, formatBHD, isSoldOut } from '../../utils/format';
import { sellerEarningsSummary } from '../../utils/fees';

// Account dashboard. Sellers also see their listings and received orders.
export default function AccountOverview() {
    const user = getCurrentUser();
    const { statusLabel } = useMeta();
    const [listings, setListings] = useState(null);
    const [sold, setSold] = useState(null);
    const [bought, setBought] = useState(null);
    const [error, setError] = useState('');
    const [rating, setRating] = useState(null);

    const loadOrders = useCallback(() => {
        const fail = (e) => setError(e.message);
        listMyOrders().then((r) => setBought(r.items)).catch(fail);
        listSoldOrders().then((r) => setSold(r.items)).catch(fail);
    }, []);

    useEffect(() => {
        listMyListings().then((r) => setListings(r.items)).catch((e) => setError(e.message));
        if (user?.id) getSeller(user.id).then((s) => setRating(s.rating)).catch(() => {});
        loadOrders();
    }, [loadOrders, user?.id]);
    const allOrders = useMemo(() => [...(bought ?? []), ...(sold ?? [])], [bought, sold]);
    useOrderUpdates(allOrders, loadOrders);

    const stat = (label, value) => (
        <div className="card" style={{ flex: 1, minWidth: '9rem' }}>
            <p className="card-subtitle" style={{ margin: 0 }}>{label}</p>
            <p className="price-large" style={{ margin: 0 }}>{value ?? '…'}</p>
        </div>
    );

    return (
        <div>
            <div className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                    <h2 className="card-title">{user?.name} <Rating rating={rating} showEmpty /></h2>
                    <p className="card-subtitle" style={{ margin: 0 }}>
                        {user?.email}
                    </p>
                </div>
                <Link to="/account/personal-details" className="btn-secondary" style={{ textDecoration: 'none' }}>
                    Edit personal details
                </Link>
            </div>

            {error && <div className="banner" role="alert">{error}</div>}

            <>
                    <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                        {stat('Listings', listings?.length)}
                        {stat('Active', listings?.filter((l) => l.status === 'active' && !isSoldOut(l)).length)}
                        {stat('Sold', listings?.filter(isSoldOut).length)}
                        {stat('In review', listings?.filter((l) => l.status === 'pending').length)}
                        {stat('Orders to ship', sold?.filter((o) => o.status === 'pending').length)}
                        {stat('You earned', sold && formatBHD(sellerEarningsSummary(sold).earnings))}
                    </div>

                    <div className="card">
                        <h3 className="card-title">Recent listings</h3>
                        {listings && listings.length === 0 ? (
                            <p>No listings yet. <Link to="/account/listings/new" className="text-link">Create your first listing</Link></p>
                        ) : (
                            <table className="data-table">
                                <thead>
                                    <tr><th>Part/vehicle</th><th>Price (BHD)</th><th>Stock</th><th>Status</th><th>Actions</th></tr>
                                </thead>
                                <tbody>
                                    {(listings ?? []).slice(0, 5).map((item) => (
                                        <tr key={item.id}>
                                            <td>
                                                <strong>{item.name}</strong>
                                                <div style={{ fontSize: '0.75rem', color: '#6b7280' }}>{item.year} · {item.make} {item.model}</div>
                                            </td>
                                            <td>{formatAmount(item.price)}</td>
                                            <td>{item.quantity}</td>
                                            <td><ListingStatus listing={item} statusLabel={statusLabel} /></td>
                                            <td><Link to={`/account/listings/${item.id}/edit`} className="text-link" aria-label={`Edit ${item.name}`}>Edit</Link></td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        )}
                        <p style={{ marginTop: '1rem' }}>
                            <Link to="/account/listings" className="text-link">Manage all listings →</Link>{' '}
                            <Link to="/account/listings/new" className="text-link">Create listing →</Link>
                        </p>
                    </div>

                    <div className="card">
                        <h3 className="card-title">Recent received orders</h3>
                        <OrderRow orders={sold} who="buyer" empty="No orders for your parts yet." />
                        <p style={{ marginTop: '1rem' }}>
                            <Link to="/account/sold-items" className="text-link">View all received orders →</Link>
                        </p>
                    </div>
            </>

            <div className="card">
                <h3 className="card-title">Recent purchases</h3>
                <OrderRow orders={bought} who="seller" empty="You haven't ordered anything yet." />
                <p style={{ marginTop: '1rem' }}>
                    <Link to="/account/order-history" className="text-link">View full order history →</Link>
                </p>
            </div>
        </div>
    );
}
