import { Suspense } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { isAdmin, isSignedIn, rememberReturnPath } from '../auth';
import PageLoading from './PageLoading';
import SiteHeader from './SiteHeader';

// Pages for buying: administrators are staff accounts and never buy or sell.
const SHOPPING_ONLY = ['/cart', '/checkout', '/saved', '/order-confirmation'];

// Header + main landmark for public / buyer-facing pages (browse, details, cart).
// `requireAuth` pages send guests to sign in and bring them back afterwards.
export default function PublicLayout({ requireAuth = false }) {
    const location = useLocation();
    const signedIn = isSignedIn();
    const admin = isAdmin();

    if (requireAuth && !signedIn) {
        rememberReturnPath(location.pathname + location.search);
        return <Navigate to="/login" replace />;
    }
    if (admin && SHOPPING_ONLY.includes(location.pathname)) {
        return <Navigate to="/browse" replace />;
    }

    return (
        <div>
            <a href="#main-content" className="skip-link">Skip to main content</a>
            <SiteHeader />
            {admin && (
                <div className="admin-strip" role="note">
                    You're viewing the marketplace as an administrator. Buying, selling and saving items are turned off for staff accounts.{' '}
                    <Link to="/admin/dashboard" className="btn-secondary btn-link btn-small">Back to the admin portal</Link>
                </div>
            )}
            <main id="main-content" tabIndex={-1} className="public-main">
                <Suspense fallback={<PageLoading />}><Outlet /></Suspense>
            </main>
        </div>
    );
}
