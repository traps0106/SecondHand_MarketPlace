import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { getSeller } from '../api/sellers';
import { reviewOrder } from '../api/orders';
import { isSignedIn } from '../auth';
import { formatDate } from '../utils/format';

// "★ 4.6 (12)" next to a seller's name. `rating` is { average, count } from the
// API, or null for administrators, who are never rated: then nothing shows.
// A seller with no reviews shows "New seller" only when `showEmpty` is set.
export function Rating({ rating, showEmpty = false }) {
    if (!rating) return null;
    if (!rating.count) {
        return showEmpty ? <span className="rating rating-empty">New seller · no reviews yet</span> : null;
    }
    const reviews = `${rating.count} ${rating.count === 1 ? 'review' : 'reviews'}`;
    return (
        <span className="rating" title={`Rated ${rating.average} out of 5 from ${reviews}`}>
            <span aria-hidden="true">★ {rating.average.toFixed(1)} <span className="rating-count">({rating.count})</span></span>
            <span className="sr-only">Rated {rating.average} out of 5 from {reviews}</span>
        </span>
    );
}

// Five filled / empty stars for a single review.
export function Stars({ value }) {
    return (
        <span className="stars" role="img" aria-label={`${value} out of 5 stars`}>
            {'★'.repeat(value)}<span className="stars-off">{'★'.repeat(5 - value)}</span>
        </span>
    );
}

const LABELS = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];

// Star picker: a radio group, so it works with the keyboard and screen readers.
function StarPicker({ value, onChange }) {
    const name = useId();
    return (
        <fieldset className="star-picker">
            <legend>Your rating</legend>
            {[1, 2, 3, 4, 5].map((n) => (
                <label key={n} className={n <= value ? 'on' : ''} title={LABELS[n]}>
                    <input type="radio" name={name} value={n} checked={value === n} onChange={() => onChange(n)} className="sr-only" />
                    <span aria-hidden="true">★</span>
                    <span className="sr-only">{n} {n === 1 ? 'star' : 'stars'} ({LABELS[n]})</span>
                </label>
            ))}
            {value > 0 && <span className="star-picker-label">{LABELS[value]}</span>}
        </fieldset>
    );
}

// Shown on a completed order: rate the seller, or the review already given.
// `onReviewed(order)` receives the updated order from the API.
export function ReviewPanel({ order, onReviewed }) {
    const [rating, setRating] = useState(0);
    const [comment, setComment] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    if (order.status !== 'completed') return null;

    if (order.review) {
        return (
            <div className="review-panel">
                <p className="review-panel-title">Your review of {order.seller ?? 'the seller'}</p>
                <Stars value={order.review.rating} />
                {order.review.comment && <p className="review-comment">“{order.review.comment}”</p>}
            </div>
        );
    }

    const submit = async (e) => {
        e.preventDefault();
        if (!rating) return setError('Choose from 1 to 5 stars');
        setBusy(true);
        setError('');
        try {
            onReviewed(await reviewOrder(order.id, rating, comment));
        } catch (err) {
            setError(err.message);
            setBusy(false);
        }
    };

    return (
        <form className="review-panel" onSubmit={submit} noValidate>
            <p className="review-panel-title">How was {order.seller ?? 'the seller'}?</p>
            <StarPicker value={rating} onChange={(n) => { setRating(n); setError(''); }} />
            <div className="form-group">
                <label htmlFor={`review-${order.id}`}>Review (optional)</label>
                <textarea id={`review-${order.id}`} className="form-input" rows={3} maxLength={1000} value={comment}
                    onChange={(e) => setComment(e.target.value)} placeholder="Was the part as described? How was the seller to deal with?" />
            </div>
            {error && <p className="field-error" role="alert">⚠ {error}</p>}
            <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Sending…' : 'Submit review'}</button>
        </form>
    );
}

// Email and mobile number links for getting in touch.
export function ContactLinks({ contact }) {
    if (!contact) return null;
    return (
        <p className="contact-links">
            <span>Contact: </span>
            <a href={`mailto:${contact.email}`} className="text-link">{contact.email}</a>
            {contact.phone && (
                <> · <a href={`tel:${contact.phone.replace(/[^\d+]/g, '')}`} className="text-link">{contact.phone}</a></>
            )}
        </p>
    );
}

// Seller box on a part's page: name, rating, contact details (signed-in only)
// and their latest reviews.
export function SellerCard({ sellerId, fallbackName, children }) {
    const [seller, setSeller] = useState(null);

    useEffect(() => {
        let cancelled = false;
        getSeller(sellerId).then((s) => { if (!cancelled) setSeller(s); }).catch(() => {});
        return () => { cancelled = true; };
    }, [sellerId]);

    const shown = seller?.reviews.slice(0, 3) ?? [];
    return (
        <section className="card" aria-labelledby="seller-info-title">
            <h3 className="card-title" id="seller-info-title">
                Seller: {seller?.name ?? fallbackName} <Rating rating={seller?.rating} showEmpty />
            </h3>
            {seller && (seller.contact
                ? <ContactLinks contact={seller.contact} />
                : !isSignedIn() && (
                    <p className="listing-meta"><Link to="/login" className="text-link">Log in</Link> to see the seller's email and mobile number.</p>
                ))}
            {children}
            {shown.length > 0 && (
                <ul className="review-list" aria-label="Latest reviews">
                    {shown.map((r) => (
                        <li key={r.id}>
                            <Stars value={r.rating} /> <span className="listing-meta">{r.buyer} · {formatDate(r.createdAt)}</span>
                            {r.comment && <p className="review-comment">“{r.comment}”</p>}
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}
