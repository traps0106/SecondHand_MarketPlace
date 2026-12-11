import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { addToCart } from '../../api/cart';
import BackButton from '../../components/BackButton';
import PartThumb from '../../components/PartThumb';
import { getWishlist, unsaveItem } from '../../api/wishlist';
import { formatBHD, yearRange } from '../../utils/format';
import { Rating } from '../../components/Rating';

export default function Wishlist() {
    const [list, setList] = useState(null);
    const [message, setMessage] = useState(null);

    useEffect(() => {
        getWishlist().then(setList).catch((e) => setMessage({ ok: false, text: e.message }));
    }, []);

    const remove = async (id) => {
        try {
            setList(await unsaveItem(id));
        } catch (e) {
            setMessage({ ok: false, text: e.message });
        }
    };

    const moveToCart = async (part) => {
        try {
            await addToCart(part.id, 1);
            setMessage({ ok: true, text: `Added ${part.name} to your cart.` });
        } catch (e) {
            setMessage({ ok: false, text: e.message });
        }
    };

    if (!list) return message ? <div className="banner" role="alert">{message.text}</div> : <p>Loading saved items…</p>;

    return (
        <div className="checkout-page">
            <BackButton to="browse" label="Back to browse" />
            <h2 className="page-heading">Saved items</h2>
            {message && (
                <div className={`banner ${message.ok ? 'banner-success' : ''}`} role={message.ok ? 'status' : 'alert'}>
                    {message.text} {message.ok && <Link to="/cart" className="text-link">View cart</Link>}
                </div>
            )}

            {list.items.length === 0 ? (
                <p>Nothing saved yet. <Link to="/browse" className="text-link">Browse parts</Link> and press the bookmark on the ones you like.</p>
            ) : (
                list.items.map(({ part }) => (
                    <section className="card clickable-card item-card" key={part.id} aria-label={part.name}>
                        <div className="item-card-body">
                            <h3 className="card-title"><Link to={`/parts/${part.id}`} className="card-link">{part.name}</Link></h3>
                            <p className="summary-line">{yearRange(part)} · {part.make} {part.model} · Seller: {part.seller} <Rating rating={part.sellerRating} /></p>
                            <p className="summary-line">{formatBHD(part.price)} · {part.stock > 0 ? `${part.stock} in stock` : part.status === 'active' ? 'Sold' : 'Currently unavailable'}</p>
                            <div className="inline-actions">
                                <button type="button" className="btn-primary" disabled={part.stock < 1} onClick={() => moveToCart(part)}>Add to cart</button>
                                <button type="button" className="btn-secondary" onClick={() => remove(part.id)}>Remove</button>
                            </div>
                        </div>
                        <PartThumb part={part} />
                    </section>
                ))
            )}
        </div>
    );
}
