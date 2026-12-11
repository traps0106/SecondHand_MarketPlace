import { useEffect } from 'react';
import { Navigate, Outlet, useLocation, useNavigationType } from 'react-router-dom';
import { getCurrentUser, homePathFor, isSignedIn } from '../auth';

// New pages open at the top; Back/Forward keep the browser's own scroll position.
export function ScrollToTop() {
    const { pathname } = useLocation();
    const type = useNavigationType();
    useEffect(() => {
        if (type !== 'POP') window.scrollTo(0, 0);
    }, [pathname, type]);
    return null;
}

// Sign-in, sign-up and password reset are for signed-out visitors. A signed-in
// user who reaches them (for example with the Back button) goes to their home
// page instead of seeing the form again.
export function GuestOnly() {
    if (isSignedIn()) return <Navigate to={homePathFor(getCurrentUser())} replace />;
    return <Outlet />;
}
