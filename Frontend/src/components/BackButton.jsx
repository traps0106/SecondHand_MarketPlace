import { useNavigate } from 'react-router-dom';
import { lastBrowse } from '../utils/lastBrowse';
import { ArrowLeftIcon } from './Icons';

// "Back" button at the top left of pages that sit under another page. It
// always goes to that parent page (never to whatever was open before), so it
// behaves the same however the visitor arrived. `to="browse"` means Browse
// with the visitor's last filters.
export default function BackButton({ to, label }) {
    const navigate = useNavigate();
    return (
        <button type="button" className="btn-back" onClick={() => navigate(to === 'browse' ? lastBrowse() : to)}>
            <ArrowLeftIcon /> {label}
        </button>
    );
}
