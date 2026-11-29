import { Route, Routes } from 'react-router-dom';
import Layout from './components/Layout';
import Home from './pages/Home';
import Books from './pages/Books';
import BookDetail from './pages/BookDetail';
import Sale from './pages/Sale';
import Bundles from './pages/Bundles';
import Cart from './pages/Cart';
import Checkout from './pages/Checkout';
import Orders from './pages/Orders';
import Order from './pages/Order';
import Author from './pages/Author';
import Login from './pages/Login';
import ContactPage from './pages/ContactPage';
import ForgotPassword from './pages/ForgotPassword';
import TokenAction from './pages/TokenAction';
import Page from './pages/Page';
import Unsubscribe from './pages/Unsubscribe';
import GuestOrder from './pages/guest/GuestOrder';
import GuestLookup from './pages/guest/GuestLookup';
import AccountLayout from './pages/account/AccountLayout';
import Profile from './pages/account/Profile';
import Addresses from './pages/account/Addresses';
import Returns from './pages/account/Returns';
import Support from './pages/account/Support';
import Follows from './pages/account/Follows';
import Preorders from './pages/account/Preorders';
import Security from './pages/account/Security';
import AdminLayout from './pages/admin/AdminLayout';
import Dashboard from './pages/admin/Dashboard';
import AdminBooks from './pages/admin/Books';
import AdminOrders from './pages/admin/Orders';
import AdminRefunds from './pages/admin/Refunds';
import AdminInventory from './pages/admin/Inventory';
import Stocktakes, { StocktakeDetail } from './pages/admin/Stocktakes';
import { AdminPromotions, AdminDiscounts } from './pages/admin/Marketing';
import AdminBundles from './pages/admin/Bundles';
import Exceptions from './pages/admin/Exceptions';
import AdminReturns from './pages/admin/Returns';
import Reconcile from './pages/admin/Reconcile';
import Pos from './pages/admin/Pos';
import Suppliers from './pages/admin/Suppliers';
import Purchasing from './pages/admin/Purchasing';
import StockIssues from './pages/admin/StockIssues';
import Locations from './pages/admin/Locations';
import Lots from './pages/admin/Lots';
import Revenue from './pages/admin/Revenue';
import Reviews from './pages/admin/Reviews';
import StaffSupport from './pages/admin/StaffSupport';
import Staff from './pages/admin/Staff';
import Params from './pages/admin/Params';
import DataScreen from './pages/admin/DataScreen';
import Site from './pages/admin/Site';

const admin = {
  dashboard: Dashboard,
  books: AdminBooks,
  orders: AdminOrders,
  refunds: AdminRefunds,
  inventory: AdminInventory,
  promotions: AdminPromotions,
  'discount-codes': AdminDiscounts,
  bundles: AdminBundles,
  exceptions: Exceptions,
  returns: AdminReturns,
  reconcile: Reconcile,
  pos: Pos,
  suppliers: Suppliers,
  purchasing: Purchasing,
  'stock-issues': StockIssues,
  stocktakes: Stocktakes,
  'stocktakes/:id': StocktakeDetail,
  locations: Locations,
  lots: Lots,
  revenue: Revenue,
  reviews: Reviews,
  support: StaffSupport,
  staff: Staff,
  params: Params,
  site: Site,
  'data/:id': DataScreen,
};

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="books" element={<Books />} />
        <Route path="books/:workId" element={<BookDetail />} />
        <Route path="sale" element={<Sale />} />
        <Route path="combos" element={<Bundles />} />
        <Route path="cart" element={<Cart />} />
        <Route path="checkout" element={<Checkout />} />
        <Route path="orders" element={<Orders />} />
        <Route path="orders/:orderId" element={<Order />} />
        <Route path="authors/:authorId" element={<Author />} />
        <Route path="login" element={<Login />} />
        <Route path="contact" element={<ContactPage />} />
        <Route path="forgot-password" element={<ForgotPassword />} />
        {['verify-email', 'reset-password', 'set-password', 'claim-account'].map((p) => (
          <Route key={p} path={p} element={<TokenAction />} />
        ))}
        <Route path="unsubscribe" element={<Unsubscribe />} />
        <Route path="p/:slug" element={<Page />} />
        <Route path="guest/lookup" element={<GuestLookup />} />
        <Route path="guest/orders/:orderId" element={<GuestOrder />} />
        <Route path="account" element={<AccountLayout />}>
          <Route index element={<Profile />} />
          <Route path="addresses" element={<Addresses />} />
          <Route path="returns" element={<Returns />} />
          <Route path="support" element={<Support />} />
          <Route path="follows" element={<Follows />} />
          <Route path="preorders" element={<Preorders />} />
          <Route path="security" element={<Security />} />
        </Route>
      </Route>
      <Route path="admin" element={<AdminLayout />}>
        {Object.entries(admin).map(([path, C]) => (
          <Route key={path} path={path} element={<C />} />
        ))}
      </Route>
    </Routes>
  );
}
