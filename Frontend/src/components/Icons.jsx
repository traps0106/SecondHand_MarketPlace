// Line icons (24px grid, 2px stroke, currentColor) for the header. Decorative:
// the link or button around each icon carries the accessible name.
const base = {
    width: 24,
    height: 24,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
    focusable: false,
};

export const CartIcon = () => (
    <svg {...base}>
        <circle cx="9" cy="20" r="1.5" />
        <circle cx="18" cy="20" r="1.5" />
        <path d="M2.5 3h2.6l2.4 11.2a1.5 1.5 0 0 0 1.5 1.2h8.6a1.5 1.5 0 0 0 1.5-1.1L21 7H6" />
    </svg>
);

// Bookmark, like the "saved" tab in photo apps. Filled when `filled`.
export const BookmarkIcon = ({ filled = false }) => (
    <svg {...base} fill={filled ? 'currentColor' : 'none'}>
        <path d="M6 3.5h12a.5.5 0 0 1 .5.5v16.2a.3.3 0 0 1-.5.24L12 16l-6 4.44a.3.3 0 0 1-.5-.24V4a.5.5 0 0 1 .5-.5Z" />
    </svg>
);

export const UserIcon = () => (
    <svg {...base}>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21c.8-4 4-6 8-6s7.2 2 8 6" />
    </svg>
);

export const LogoutIcon = () => (
    <svg {...base} width={18} height={18}>
        <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3" />
        <path d="M10 17l-5-5 5-5" />
        <path d="M5 12h11" />
    </svg>
);

// Shop front with an awning: "browse the marketplace".
export const StoreIcon = () => (
    <svg {...base}>
        <path d="M3.5 9.5 5 4h14l1.5 5.5" />
        <path d="M3.5 9.5a2.8 2.8 0 0 0 5.67 0 2.8 2.8 0 0 0 5.66 0 2.8 2.8 0 0 0 5.67 0" />
        <path d="M5 12.2V20h14v-7.8" />
        <path d="M10 20v-4.5h4V20" />
    </svg>
);

export const ArrowLeftIcon = () => (
    <svg {...base} width={18} height={18}>
        <path d="M19 12H5" />
        <path d="M11 18l-6-6 6-6" />
    </svg>
);
