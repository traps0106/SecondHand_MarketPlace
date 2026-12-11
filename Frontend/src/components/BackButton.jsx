import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeftIcon } from './Icons';

// "Back" button for pages reached from another page (a part, the listing
// editor, the cart). When the visitor came from inside the site it steps back
// in history, so filters and scroll position are kept; when they arrived
// directly (a shared link, a new tab) it goes to `to` and says where.
export default function BackButton({ to, label }) {
    const navigate = useNavigate();
    const location = useLocation();
    const hasHistory = location.key !== 'default' && (window.history.state?.idx ?? 0) > 0;

    return (
        <button type="button" className="btn-back" onClick={() => (hasHistory ? navigate(-1) : navigate(to))}>
            <ArrowLeftIcon /> {hasHistory ? 'Back' : label}
        </button>
    );
}
