import { Suspense, useCallback, useEffect, useState } from 'react';
import PageLoading from './PageLoading';
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { getCurrentUser, isAdmin as hasAdminRole, isSignedIn, rememberReturnPath, signOut } from '../auth';
import { countPendingListings } from '../api/admin';
import useAutoRefresh from '../hooks/useAutoRefresh';

const navClass = ({ isActive }) => `nav-item ${isActive ? 'active' : ''}`;

// Account pages that also exist for administrators, inside the admin portal.
// Every other page here (the /account pages, cart, saved items) is for buying
// and selling, which admins don't do.
const ADMIN_EQUIVALENT = {
    'personal-details': '/admin/account',
    security: '/admin/account',
};

function AdminNav({ pending }) {
    return (
        <>
            <NavLink to="/admin/dashboard" className={navClass}>Dashboard</NavLink>
            <NavLink to="/admin/users" className={navClass}>User management</NavLink>
            <NavLink to="/admin/moderation" className={navClass}>
                Listing moderation
                {pending > 0 && (
                    <span className="nav-badge" aria-label={`${pending} waiting for review`}>{pending}</span>
                )}
            </NavLink>
            <NavLink to="/admin/administrators" className={navClass}>Administrators</NavLink>
            <NavLink to="/admin/audit-logs" className={navClass}>Audit logs</NavLink>
            <div className="nav-separator" />
            <div className="sidebar-title">Your account</div>
            <NavLink to="/admin/account" className={navClass}>My account</NavLink>
        </>
    );
}

function UserNav() {
    return (
        <>
            <NavLink to="/account/overview" className={navClass}>Overview</NavLink>
            <NavLink to="/cart" className={navClass}>Shopping cart</NavLink>
            <NavLink to="/wishlist" className={navClass}>Saved items</NavLink>
            <NavLink to="/account/listings" className={navClass}>My listings</NavLink>
            <NavLink to="/account/inventory" className={navClass}>Inventory</NavLink>
            <NavLink to="/account/sold-items" className={navClass}>Sold items</NavLink>
            <NavLink to="/account/order-history" className={navClass}>Order history</NavLink>
            <NavLink to="/account/personal-details" className={navClass}>Personal details</NavLink>
            <NavLink to="/account/security" className={navClass}>Security</NavLink>
        </>
    );
}

export default function DashboardLayout({ isAdmin = false }) {
    const navigate = useNavigate();
    const location = useLocation();
    const signedIn = isSignedIn();
    const admin = hasAdminRole();
    const user = getCurrentUser();
    const [pending, setPending] = useState(0);

    const loadPending = useCallback(() => {
        if (!isAdmin || !admin) return;
        countPendingListings().then((res) => setPending(res.pending)).catch(() => {});
    }, [isAdmin, admin]);

    // Re-count on every admin page change, and when the tab becomes visible.
    useEffect(loadPending, [loadPending, location.pathname]);
    useAutoRefresh(loadPending);

    const handleLogout = () => {
        signOut();
        navigate('/login');
    };

    if (!signedIn) {
        rememberReturnPath(location.pathname + location.search);
        return <Navigate to="/login" replace />;
    }
    if (isAdmin && !admin) return <Navigate to="/access-denied" replace />;
    // Administrators have one home: the admin portal.
    if (!isAdmin && admin) {
        const page = location.pathname.split('/')[2];
        return <Navigate to={ADMIN_EQUIVALENT[page] ?? '/admin/dashboard'} replace />;
    }

    return (
        <div>
            <a href="#main-content" className="skip-link">Skip to main content</a>
            <header className="app-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <h1>
                    <Link to={isAdmin ? '/admin/dashboard' : '/browse'} className="brand-link">Parts Market</Link>
                </h1>
                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                    <Link to="/browse" className="public-nav-link">{isAdmin ? 'View marketplace' : 'Browse parts'}</Link>
                    <span className="portal-label">{isAdmin ? 'Admin Portal' : 'User Portal'}</span>
                </div>
            </header>

            <div className="layout-container">
                <aside className="sidebar">
                    <div>
                        <div className="sidebar-title">{isAdmin ? 'Administration' : 'My account'}</div>
                        <nav className="nav-list" aria-label={isAdmin ? 'Administration' : 'My account'}>
                            {isAdmin ? <AdminNav pending={pending} /> : <UserNav />}
                            <div className="nav-separator" />
                            {user && (
                                <p className="sidebar-user">
                                    Signed in as <strong>{user.name}</strong>
                                    {isAdmin && <span>{user.isRoot ? 'Root administrator' : 'Administrator'}</span>}
                                </p>
                            )}
                            <button onClick={handleLogout} className="nav-item" type="button">Log out</button>
                        </nav>
                    </div>
                </aside>

                <main className="main-content" id="main-content" tabIndex={-1}>
                    <Suspense fallback={<PageLoading />}><Outlet /></Suspense>
                </main>
            </div>
        </div>
    );
}
