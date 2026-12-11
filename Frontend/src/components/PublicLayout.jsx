import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { isAdmin, isSignedIn, rememberReturnPath, signOut } from '../auth';

// Pages for buying: administrators are staff accounts and never buy or sell.
const SHOPPING_ONLY = ['/cart', '/wishlist', '/order-confirmation'];

// Header + main landmark for public / buyer-facing pages (browse, details, errors).
export default function PublicLayout({ requireAuth = false }) {
    const navigate = useNavigate();
    const location = useLocation();
    const signedIn = isSignedIn();
    const admin = isAdmin();

    if (requireAuth && !signedIn) {
        rememberReturnPath(location.pathname + location.search);
        return <Navigate to="/login" replace />;
    }
    if (admin && SHOPPING_ONLY.includes(location.pathname)) {
        return <Navigate to="/browse" replace state={{ adminNotice: true }} />;
    }

    const handleLogout = () => {
        signOut();
        navigate('/login');
    };

    return (
        <div>
            <a href="#main-content" className="skip-link">Skip to main content</a>
            <header className="app-header public-header">
                <h1>
                    <Link to="/browse" className="brand-link">Parts Market<span className="brand-tag">pre-loved car parts</span></Link>
                </h1>
                <nav aria-label="Main" className="public-nav">
                    <Link to="/browse" className="public-nav-link">Browse parts</Link>
                    {admin ? (
                        <>
                            <Link to="/admin/dashboard" className="btn-primary btn-link">Admin portal</Link>
                            <button type="button" className="btn-secondary" onClick={handleLogout}>Log out</button>
                        </>
                    ) : signedIn ? (
                        <>
                            <Link to="/cart" className="public-nav-link">Cart</Link>
                            <Link to="/wishlist" className="public-nav-link">Saved items</Link>
                            <Link to="/account/overview" className="public-nav-link">My account</Link>
                            <button type="button" className="btn-secondary" onClick={handleLogout}>Log out</button>
                        </>
                    ) : (
                        <>
                            <Link to="/cart" className="public-nav-link">Cart</Link>
                            <Link to="/login" className="public-nav-link">Log in</Link>
                            <Link to="/register" className="btn-primary btn-link">Create account</Link>
                        </>
                    )}
                </nav>
            </header>
            {admin && (
                <div className="admin-strip" role="note">
                    You're viewing the marketplace as an administrator. Buying, selling and saving items are turned off for staff accounts.{' '}
                    <Link to="/admin/dashboard" className="text-link">Back to the admin portal</Link>
                </div>
            )}
            <main id="main-content" tabIndex={-1} className="public-main">
                <Outlet />
            </main>
        </div>
    );
}
