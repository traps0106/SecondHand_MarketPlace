import { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';

import PublicLayout from './components/PublicLayout';
import PageLoading from './components/PageLoading';
import { ConfirmProvider } from './components/ConfirmDialog';
import { GuestOnly, ScrollToTop } from './components/RouteHelpers';

// The catalogue (the landing page) is in the main bundle; every other page is
// loaded on demand, so a first visit downloads only what it needs.
import Browse from './pages/public/Browse';
import NotFound from './pages/public/NotFound';

const DashboardLayout = lazy(() => import('./components/DashboardLayout'));
const PartDetails = lazy(() => import('./pages/public/PartDetails'));

// Auth Pages
const Login = lazy(() => import('./pages/auth/Login'));
const Register = lazy(() => import('./pages/auth/Register'));
const ForgotPassword = lazy(() => import('./pages/auth/ForgotPassword'));
const AcceptInvite = lazy(() => import('./pages/auth/AcceptInvite'));

// Public / Buyer Pages
const Cart = lazy(() => import('./pages/public/Cart'));
const Checkout = lazy(() => import('./pages/public/Checkout'));
const OrderConfirmation = lazy(() => import('./pages/public/OrderConfirmation'));
const Wishlist = lazy(() => import('./pages/public/Wishlist'));
const AccessDenied = lazy(() => import('./pages/public/AccessDenied'));

// User / Seller Account Pages
const AccountOverview = lazy(() => import('./pages/account/AccountOverview'));
const MyListings = lazy(() => import('./pages/account/MyListings'));
const Inventory = lazy(() => import('./pages/account/Inventory'));
const SoldItems = lazy(() => import('./pages/account/SoldItems'));
const OrderHistory = lazy(() => import('./pages/account/OrderHistory'));
const PersonalDetails = lazy(() => import('./pages/account/PersonalDetails'));
const Security = lazy(() => import('./pages/account/Security'));
const ListingForm = lazy(() => import('./pages/account/ListingForm'));

// Admin Pages
const UserManagement = lazy(() => import('./pages/admin/UserManagement'));
const ListingModeration = lazy(() => import('./pages/admin/ListingModeration'));
const AuditLogs = lazy(() => import('./pages/admin/AuditLogs'));
const AdminDashboard = lazy(() => import('./pages/admin/AdminDashboard'));
const Revenue = lazy(() => import('./pages/admin/Revenue'));
const Administrators = lazy(() => import('./pages/admin/Administrators'));
const AdminAccount = lazy(() => import('./pages/admin/AdminAccount'));

export default function App() {
  return (
    <BrowserRouter>
      <ConfirmProvider>
      <ScrollToTop />
      <Suspense fallback={<PageLoading />}>
      <Routes>
        {/* Public / Buyer Routes */}
        <Route path="/" element={<Navigate to="/browse" replace />} />
        <Route element={<PublicLayout />}>
          <Route path="/browse" element={<Browse />} />
          <Route path="/parts/:id" element={<PartDetails />} />
          <Route path="/access-denied" element={<AccessDenied />} />
          <Route path="*" element={<NotFound />} />
        </Route>
        <Route element={<PublicLayout requireAuth />}>
          <Route path="/cart" element={<Cart />} />
          <Route path="/checkout" element={<Checkout />} />
          <Route path="/order-confirmation" element={<OrderConfirmation />} />
          <Route path="/saved" element={<Wishlist />} />
        </Route>

        {/* Earlier addresses of Saved items */}
        <Route path="/wishlist" element={<Navigate to="/saved" replace />} />

        {/* Auth Routes (signed-in users are sent to their home page) */}
        <Route element={<GuestOnly />}>
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
        </Route>
        <Route path="/accept-invite" element={<AcceptInvite />} />

        {/* User / Seller Portal */}
        <Route path="/account" element={<DashboardLayout isAdmin={false} />}>
          <Route index element={<Navigate to="overview" replace />} />
          <Route path="overview" element={<AccountOverview />} />
          <Route path="listings" element={<MyListings />} />
          <Route path="listings/new" element={<ListingForm mode="create" />} />
          <Route path="listings/:id/edit" element={<ListingForm mode="edit" />} />
          <Route path="inventory" element={<Inventory />} />
          <Route path="sold-items" element={<SoldItems />} />
          <Route path="order-history" element={<OrderHistory />} />
          <Route path="saved" element={<Navigate to="/saved" replace />} />
          <Route path="personal-details" element={<PersonalDetails />} />
          <Route path="security" element={<Security />} />
          <Route path="*" element={<Navigate to="overview" replace />} />
        </Route>

        {/* Admin Portal */}
        <Route path="/admin" element={<DashboardLayout isAdmin={true} />}>
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<AdminDashboard />} />
          <Route path="revenue" element={<Revenue />} />
          <Route path="users" element={<UserManagement />} />
          <Route path="moderation" element={<ListingModeration />} />
          <Route path="administrators" element={<Administrators />} />
          <Route path="audit-logs" element={<AuditLogs />} />
          <Route path="account" element={<AdminAccount />} />
          {/* Earlier addresses */}
          <Route path="invites" element={<Navigate to="/admin/administrators" replace />} />
          <Route path="security" element={<Navigate to="/admin/account" replace />} />
          <Route path="*" element={<Navigate to="dashboard" replace />} />
        </Route>

      </Routes>
      </Suspense>
      </ConfirmProvider>
    </BrowserRouter>
  );
}