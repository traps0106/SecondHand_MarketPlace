import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';

import DashboardLayout from './components/DashboardLayout';
import PublicLayout from './components/PublicLayout';
import { ConfirmProvider } from './components/ConfirmDialog';
import { GuestOnly, ScrollToTop } from './components/RouteHelpers';

// Auth Pages
import Login from './pages/auth/Login';
import Register from './pages/auth/Register';
import ForgotPassword from './pages/auth/ForgotPassword';
import AcceptInvite from './pages/auth/AcceptInvite';

// Public / Buyer Pages
import Browse from './pages/public/Browse';
import Cart from './pages/public/Cart';
import Checkout from './pages/public/Checkout';
import PartDetails from './pages/public/PartDetails';
import OrderConfirmation from './pages/public/OrderConfirmation';
import Wishlist from './pages/public/Wishlist';
import AccessDenied from './pages/public/AccessDenied';
import NotFound from './pages/public/NotFound';

// User / Seller Account Pages
import AccountOverview from './pages/account/AccountOverview';
import MyListings from './pages/account/MyListings';
import Inventory from './pages/account/Inventory';
import SoldItems from './pages/account/SoldItems';
import OrderHistory from './pages/account/OrderHistory';
import PersonalDetails from './pages/account/PersonalDetails';
import Security from './pages/account/Security';
import ListingForm from './pages/account/ListingForm';

// Admin Pages
import UserManagement from './pages/admin/UserManagement';
import ListingModeration from './pages/admin/ListingModeration';
import AuditLogs from './pages/admin/AuditLogs';
import AdminDashboard from './pages/admin/AdminDashboard';
import Administrators from './pages/admin/Administrators';
import AdminAccount from './pages/admin/AdminAccount';

export default function App() {
  return (
    <BrowserRouter>
      <ConfirmProvider>
      <ScrollToTop />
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
      </ConfirmProvider>
    </BrowserRouter>
  );
}