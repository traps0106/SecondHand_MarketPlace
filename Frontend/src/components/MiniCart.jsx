import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { isSignedIn } from '../auth';
import { getCart } from '../api/cart';
import { useCartCount } from '../store/cartCount';
import { formatBHD } from '../utils/format';
import { CartIcon } from './Icons';

const PREVIEW_ITEMS = 4;
const CLOSE_DELAY_MS = 180; // lets the pointer travel from the icon into the panel

// Cart icon with a badge and, on hover or keyboard focus, a preview of what's
// in the cart and a button to the cart page. Clicking the icon itself still
// opens the cart, so touch screens go straight there.
export default function MiniCart() {
    const { pathname } = useLocation();
    const { count, bump, cart } = useCartCount();
    const signedIn = isSignedIn();
    const [open, setOpen] = useState(false);
    const closeTimer = useRef(null);
    const wrapper = useRef(null);
    const onCartPage = pathname === '/cart';

    const show = () => {
        clearTimeout(closeTimer.current);
        if (onCartPage || open) return;
        setOpen(true);
        if (signedIn) getCart().catch(() => {}); // freshest stock and prices
    };
    const hide = (delay = CLOSE_DELAY_MS) => {
        clearTimeout(closeTimer.current);
        closeTimer.current = setTimeout(() => setOpen(false), delay);
    };

    // Close when the page changes (e.g. after "Go to cart").
    const [shownOn, setShownOn] = useState(pathname);
    if (shownOn !== pathname) {
        setShownOn(pathname);
        setOpen(false);
    }
    useEffect(() => () => clearTimeout(closeTimer.current), []);

    const items = cart?.items ?? [];

    return (
        <div className="mini-cart" ref={wrapper}
            onMouseEnter={show} onMouseLeave={() => hide()}
            onFocus={show}
            onBlur={(e) => { if (!wrapper.current.contains(e.relatedTarget)) hide(0); }}
            onKeyDown={(e) => {
                if (e.key === 'Escape' && open) {
                    setOpen(false);
                    wrapper.current.querySelector('.icon-link')?.focus();
                }
            }}>
            <NavLink to="/cart" className={`icon-link${onCartPage ? ' active' : ''}`} title="Cart"
                aria-label={`Cart, ${count} ${count === 1 ? 'item' : 'items'}`}
                aria-controls={open ? 'mini-cart-panel' : undefined} aria-expanded={open}>
                <CartIcon />
                {count > 0 && <span key={bump} className="icon-badge" aria-hidden="true">{count > 99 ? '99+' : count}</span>}
            </NavLink>

            {open && (
                <section id="mini-cart-panel" className="mini-cart-panel" aria-label="Cart preview">
                    {!signedIn ? (
                        <>
                            <p className="mini-cart-title">Your cart</p>
                            <p className="mini-cart-empty">Sign in to add parts to your cart.</p>
                            <Link to="/login" className="btn-primary btn-link btn-block">Sign in</Link>
                        </>
                    ) : !cart ? (
                        <p className="mini-cart-empty">Loading your cart…</p>
                    ) : items.length === 0 ? (
                        <>
                            <p className="mini-cart-title">Your cart is empty</p>
                            <p className="mini-cart-empty">Parts you add show up here.</p>
                            {pathname !== '/browse' && <Link to="/browse" className="btn-secondary btn-link btn-block">Browse parts</Link>}
                        </>
                    ) : (
                        <>
                            <p className="mini-cart-title">
                                Your cart <span className="mini-cart-count">· {count} {count === 1 ? 'item' : 'items'}</span>
                            </p>
                            <ul className="mini-cart-list">
                                {items.slice(0, PREVIEW_ITEMS).map(({ part, qty, lineTotal, stockIssue }) => (
                                    <li key={part.id} className="mini-cart-item">
                                        {part.imageUrl
                                            ? <img src={part.imageUrl} alt="" className="mini-cart-thumb" loading="lazy" />
                                            : <span className="mini-cart-thumb mini-cart-thumb-empty" aria-hidden="true">⚙</span>}
                                        <span className="mini-cart-info">
                                            <Link to={`/parts/${part.id}`} className="mini-cart-name">{part.name}</Link>
                                            <span className="mini-cart-meta">
                                                {qty} × {formatBHD(part.price)}
                                                {stockIssue === 'out_of_stock' && <span className="mini-cart-warn"> · out of stock</span>}
                                                {stockIssue === 'reduced' && <span className="mini-cart-warn"> · only {part.stock} left</span>}
                                            </span>
                                        </span>
                                        <span className="mini-cart-line">{formatBHD(lineTotal)}</span>
                                    </li>
                                ))}
                            </ul>
                            {items.length > PREVIEW_ITEMS && (
                                <p className="mini-cart-more">
                                    + {items.length - PREVIEW_ITEMS} more {items.length - PREVIEW_ITEMS === 1 ? 'part' : 'parts'} in your cart
                                </p>
                            )}
                            <p className="mini-cart-total"><span>Subtotal</span><strong>{formatBHD(cart.total ?? 0)}</strong></p>
                            <Link to="/cart" className="btn-primary btn-link btn-block">Go to cart</Link>
                        </>
                    )}
                </section>
            )}
        </div>
    );
}
