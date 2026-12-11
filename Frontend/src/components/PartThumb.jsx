// A part's photo for list cards (cart, saved items), or the gear placeholder
// Browse uses when the seller hasn't added one. Decorative: the card's title
// already names the part.
export default function PartThumb({ part }) {
    return part.imageUrl
        ? <img className="item-card-photo" src={part.imageUrl} alt="" loading="lazy" />
        : <div className="item-card-photo item-card-photo-empty" aria-hidden="true"><span>⚙</span></div>;
}
