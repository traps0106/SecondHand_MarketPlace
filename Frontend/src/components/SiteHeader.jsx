import { useEffect } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { getCurrentUser, isAdmin, isSignedIn, signOut } from '../auth';
import { getCart } from '../api/cart';
import { useCartCount } from '../store/cartCount';
import { BookmarkIcon, LogoutIcon, StoreIcon, UserIcon } from './Icons';
import MiniCart from './MiniCart';

// One header for the whole site, so moving between the shop, the account
// pages and the admin portal always keeps the same navigation.
//   portal: undefined (shop pages) | 'user' (My account) | 'admin' (admin portal)
export default function SiteHeader({ portal }) {
    const location = useLocation();
    const navigate = useNavigate();
    const signedIn = isSignedIn();
    const admin = isAdmin();
    const user = getCurrentUser();
    const { count, bump } = useCartCount();
    const onBrowse = location.pathname === '/browse';
    const path = location.pathname;

    // Load the cart once per sign-in so the badge is right on every page.
    useEffect(() => {
        if (signedIn && !admin) getCart().catch(() => {});
    }, [signedIn, admin]);

    const logout = () => {
        signOut();
        navigate('/login', { replace: true });
    };

    const iconClass = (active) => `icon-link${active ? ' active' : ''}`;
    const onSaved = path.startsWith('/account/saved');
    const onAccount = path.startsWith('/account') && !onSaved;

    return (
        <header className="app-header site-header">
            <h1>
                <Link to={portal === 'admin' ? '/admin/dashboard' : '/browse'} className="brand-link">
                    Parts Market{portal !== 'admin' && <span className="brand-tag">pre-loved car parts</span>}
                </Link>
                {portal === 'admin' && <span className="portal-label">Admin portal</span>}
            </h1>

            <nav aria-label="Main" className="public-nav">
                {/* Order: browse → saved → cart → account, so the two shopping
                    icons sit together and the cart is next to the account. */}
                {!onBrowse && (
                    <Link to="/browse" className="icon-link" title={admin ? 'View marketplace' : 'Browse parts'}
                        aria-label={admin ? 'View marketplace' : 'Browse parts'}>
                        <StoreIcon />
                    </Link>
                )}

                {admin ? (
                    portal !== 'admin' && <Link to="/admin/dashboard" className="btn-primary btn-link">Admin portal</Link>
                ) : (
                    <>
                        {signedIn && (
                            <NavLink to="/account/saved" className={() => iconClass(onSaved)} title="Saved items" aria-label="Saved items">
                                <BookmarkIcon filled={onSaved} />
                            </NavLink>
                        )}
                        <MiniCart />
                        {signedIn && (
                            <NavLink to="/account/overview" className={() => iconClass(onAccount)} title="My account"
                                aria-label={`My account${user?.name ? ` (${user.name})` : ''}`}>
                                <UserIcon />
                            </NavLink>
                        )}
                    </>
                )}

                {signedIn ? (
                    <button type="button" className="btn-logout" onClick={logout}>
                        <LogoutIcon /> Log out
                    </button>
                ) : (
                    <>
                        <Link to="/login" className="public-nav-link">Log in</Link>
                        <Link to="/register" className="btn-primary btn-link">Create account</Link>
                    </>
                )}
            </nav>

            {/* Screen readers hear cart changes; sighted users see the badge pop. */}
            <span className="sr-only" role="status" aria-live="polite">
                {bump > 0 ? `Cart updated: ${count} ${count === 1 ? 'item' : 'items'}` : ''}
            </span>
        </header>
    );
}
