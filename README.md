# SecondHand MarketPlace (Parts Market)

A marketplace for secondhand car parts: a React + Vite frontend and a Node.js (Express) API backed by MongoDB Atlas.

Browse, part details, cart and the seller pages (My listings, Create/Edit listing, Inventory) read and write
the database, and sign-in uses JWT authentication. Checkout, order history and tracking, sold items, saved items, password
reset, the account pages and the admin audit log also use the API. Administrators sign in with a password and an
authenticator-app code, and new administrators join only by invitation from the root administrator.

## Running the project

### Prerequisites
- [Node.js](https://nodejs.org/) **v20.19 or newer** (v22 LTS recommended). Check with `node -v`.
- npm (installed with Node.js).
- A MongoDB Atlas connection string. A free cluster of your own works, or use the team's if you have access to it.

### 1. Backend (API)
```bash
cd Backend
npm install
cp .env.example .env   # then fill in MONGO_URI (never commit .env)
npm run dev            # http://localhost:5000
```

| Variable | Purpose |
|---|---|
| `MONGO_URI` | Atlas connection string |
| `DB_NAME` | Database name (default `marketplace`) |
| `PORT` | API port (default `5000`) |
| `CLIENT_ORIGIN` | Frontend origin allowed by CORS (default `http://localhost:5173`) |
| `JWT_SECRET` | **Required.** 32+ random characters used to sign tokens (the server refuses to start without it) |
| `JWT_EXPIRES_IN` | Token lifetime (default `1h`) |
| `IMGBB_API_KEY` | ImgBB API key for listing photo uploads (free from <https://api.imgbb.com/>). Without it, requests that include a photo get `503`; everything else works |
| `MFA_ENCRYPTION_KEY` | **Required.** 32 random bytes (64 hex characters) that encrypt administrators' authenticator secrets. Keep it stable: changing it locks every admin out until their authenticator is reset |
| `ADMIN_JWT_EXPIRES_IN` | Administrator session lifetime (default `15m`) |
| `TRUST_PROXY` | Number of proxies in front of the API when hosted (usually `1`), so rate limits and audit logs see real client IPs |
| `SMTP_*`, `MAIL_FROM` | Email for password resets and admin invitations (see below) |

Generate the two secrets with:
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"   # JWT_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # MFA_ENCRYPTION_KEY
```

#### The root administrator
The first administrator (the *root* administrator) is created once, from a terminal that can reach the database:
```bash
npm run create-root-admin
```
It asks for the email, name and password (the password is not shown, and nothing is written to `.env` or shell
history), then shows a QR code to scan with an authenticator app (Google Authenticator, Microsoft Authenticator,
1Password...). The account is only created after you type a correct 6-digit code. There can only ever be one root
administrator: the script refuses to run again, and a unique index in MongoDB enforces the same rule.
If the root administrator loses their phone, replace the authenticator with
`npm run create-root-admin -- --reset-mfa` (asks for the root password first).

The database must be a replica set (Atlas is), because accepting an invitation uses a transaction.

### 2. Frontend
In a second terminal:
```bash
cd Frontend
npm install
npm run dev            # http://localhost:5173
```
Set `VITE_API_URL` in `Frontend/.env` if the API is not on `http://localhost:5000` (see `Frontend/.env.example`).

### 3. Tests (optional)
```bash
cd Backend
npm test
```
The API tests need `MONGO_URI` in `Backend/.env`. They use throw-away databases whose names start with
`<DB_NAME>_test` and drop them afterwards. If `SMTP_HOST` is set, the tests may send real email, so leave it unset
when running them.

## Exploring the app

### Signing in
Register at `/register`, then sign in with email and password. The API returns a JWT that the frontend sends as
`Authorization: Bearer <token>`. Seed accounts that still hold placeholder password hashes cannot sign in until an
admin sets a password (`PATCH /api/admin/users/:id` with `{ "password": "..." }`).

Administrators use the same `/login` page. After the password, they are asked for the 6-digit code from their
authenticator app, and only then do they get a session (15 minutes) and the administrator portal.

### Adding administrators
1. The root administrator opens **Admin portal → Administrators** (`/admin/administrators`) and enters an email
   address that has no Parts Market account yet.
2. The invitee receives a link (`/accept-invite#token=...`) that works once and expires in 48 hours. Without SMTP
   set up, the link is printed in the API terminal; for local demos `INVITE_LINK_IN_RESPONSE=true` also shows it on
   the page.
3. On that page they choose a name and password (12+ characters), scan a QR code with an authenticator app and enter
   a code. The account is created only after a correct code; five wrong codes lock the invitation.

The root administrator can resend (new link, old one stops working) or revoke open invitations. Only the root
administrator can invite, change or remove other administrators, and nobody can change the root administrator
through the website.

### Suggested walkthrough
1. **Browse parts** (`/browse`): search, filter and sort live listings from the database.
2. Open a part (click anywhere on its card), add it to the **cart** and change quantities; the cart icon's badge
   updates as you go. The bookmark icon in the header opens **Saved items**, the person icon **My account**.
3. Sign in as a seller and open **My listings**: search, filter by moderation status, delete with confirmation.
4. **Create listing**: submit empty to see validation, then submit a valid part, optionally with a photo. New listings start
   **In review** and only appear in Browse once approved (`status: "active"`).
5. **Edit** a listing: changing details sends it back to review; changing only the stock does not.
6. **Inventory**: update stock for several listings at once (1 or more). Once every unit has been bought the listing
   shows **Sold** and is final: it can't be edited or restocked (the API answers `409 LISTING_SOLD`). If the buyer
   cancels, the stock comes back and the listing is on sale again.
7. As a normal user, open an admin URL such as `/admin/users` to see **Access denied**.
8. As an admin: the **Dashboard** shows live counts and charts; **Revenue** shows what the marketplace earns from
   buyer fees and seller commissions; **Listing moderation** approves or rejects listings
   (a rejection needs a reason, which the seller sees in My listings); **User management** suspends or deletes buyer
   and seller accounts; **Administrators** (root) invites, suspends and removes staff. Administrators can browse the
   marketplace but can't buy, sell or save items, and their `/account` pages open the admin portal instead.

### Page map
| Area | Routes |
|---|---|
| Public | `/browse` (filters are kept in the URL), `/parts/:id`, `/cart`, `/checkout` (order summary and payment; `?part=<id>&qty=<n>` for Buy now), `/saved` (saved items) and `/order-confirmation` (need sign-in), `/access-denied` |
| Auth | `/login`, `/register`, `/forgot-password`, `/accept-invite` (from an invitation email) |
| Account | `/account/overview`, `/listings`, `/listings/new`, `/listings/:id/edit`, `/inventory`, `/sold-items`, `/order-history`, `/personal-details`, `/security` |
| Admin | `/admin/dashboard`, `/admin/revenue`, `/admin/users` (buyers and sellers), `/admin/moderation`, `/admin/administrators`, `/admin/audit-logs`, `/admin/account` |

## API

All responses are JSON. Errors use `{ "error": "message" }`, plus `details` (field -> message) for validation errors.

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/meta` | Reference data: categories, conditions, statuses, currency, field limits |
| POST | `/api/auth/register` | Create a normal user (`name`, `email`, `password`, optional `accountType` buyer/seller) |
| POST | `/api/auth/login` | `{ email, password }` -> `{ token, user }`; for administrators `{ mfaRequired, mfaToken }` |
| POST | `/api/auth/login/mfa` | `{ mfaToken, code }` -> `{ token, user }` (administrators' second step) |
| GET / PATCH | `/api/auth/me` | Current account / change own `name` (nothing else) |
| PATCH | `/api/auth/me/password` | `{ currentPassword, newPassword }` |
| DELETE | `/api/auth/me` | `{ password }` — delete own account, listings, cart and saved items |
| POST | `/api/auth/forgot-password` | `{ email }` — same answer whether or not the account exists; sends a single-use, 30-minute link |
| POST | `/api/auth/reset-password` | `{ token, password }` |
| GET | `/api/session` | Current account (same as `/api/auth/me`) |
| GET | `/api/admin/stats?days=7\|30\|90` | **Admin only.** Dashboard counts and daily series |
| GET | `/api/admin/revenue?days=7\|30\|90` | **Admin only.** Marketplace earnings: buyer fees and seller commissions, settled vs in progress, refunds, per day, top sellers and every sale with its split |
| GET | `/api/admin/users?role=user\|admin`, `/api/admin/users/:id` | **Admin only.** Marketplace accounts or staff (with authenticator status and who invited them) |
| PATCH / DELETE | `/api/admin/users/:id` | **Admin only.** Change `name`, `accountType`, `status`, `password`, demote (`role: "user"`); delete the account with its listings, cart and saved items. Optional `reason` goes to the audit log. Other admins: root only. Root: never |
| GET / POST | `/api/admin/invites` | **Root only.** List invitations / invite `{ email }` |
| POST / DELETE | `/api/admin/invites/:id/resend`, `/api/admin/invites/:id` | **Root only.** New link / revoke |
| GET | `/api/admin/audit-logs?action=&page=&limit=` | **Admin only.** Audit trail (read-only) |
| GET | `/api/admin/audit-logs/actions` | **Admin only.** Action names present in the audit log, for filtering |
| POST | `/api/invites/lookup`, `/enroll`, `/accept` | Public, behind an invitation link: invited email / authenticator QR code / create the account `{ token, name, password, code }` |
| GET | `/api/admin/listings?status=`, `/api/admin/listings/pending-count` | **Admin only.** All listings with their seller / number waiting for review |
| PATCH / DELETE | `/api/admin/listings/:id` | **Admin only.** Edit, moderate (`status`; `rejected` needs a `reason` the seller sees as `moderationNote`) or delete any listing |
| GET | `/api/parts` | Active listings for Browse |
| GET | `/api/parts/:id` | One active listing |
| GET/POST/PATCH/DELETE | `/api/cart`, `/api/cart/items/:listingId` | The signed-in account's cart |
| GET/PUT/DELETE | `/api/wishlist`, `/api/wishlist/:listingId` | Saved items (`/ids` lists saved ids) |
| POST / GET | `/api/orders` | Place an order without payment (only when PayPal is not configured) / my orders |
| POST | `/api/checkout` | Start a PayPal checkout `{ items }`: holds stock, returns `paypalOrderId` |
| GET / POST | `/api/checkout/:id`, `/api/checkout/:id/capture`, `/api/checkout/:id/cancel` | Checkout status / take the approved payment / release the stock |
| GET | `/api/orders/sold` | Orders for my parts (seller view) |
| POST | `/api/orders/:id/review` | Buyer rates the seller of a completed order: `{ rating: 1-5, comment? }`, once |
| GET | `/api/sellers/:id` | Seller name, rating and latest reviews; contact details (email, mobile) for signed-in callers |
| GET / PATCH | `/api/orders/:id`, `/api/orders/:id/status` | Buyer or seller only. `shipped`, `completed`, `cancelled` (cancelling restores stock) |
| GET | `/api/seller/listings?search=&status=` | The caller's listings |
| GET | `/api/seller/listings/:id` | One of the caller's listings |
| POST | `/api/seller/listings` | Create a listing (starts `pending`; stock 1 or more) |
| PATCH | `/api/seller/listings/:id` | Update fields and/or replace the photo; anything but `quantity` re-submits for review. A sold listing (every unit bought) can't be changed: `409 LISTING_SOLD` |
| DELETE | `/api/seller/listings/:id` | Delete a listing and remove it from carts |

Seller endpoints require a valid JWT (`401` otherwise). `PATCH`/`DELETE` on a listing owned by someone else
return `403`; reading another seller's listing returns `404`. Non-admins get `403` on `/api/admin/*`, and an admin
token that did not pass the code step gets `401`. Administrator accounts get `403` (`ADMIN_NOT_ALLOWED`) on cart, orders,
saved items and seller listings: staff accounts never buy or sell.

### Payments (PayPal sandbox)
Checkout uses PayPal in **sandbox mode**: PayPal's test system with test accounts and fake money. Nothing real is
charged.

1. Sign in at <https://developer.paypal.com>, open **Apps & Credentials**, choose **Sandbox** and create an app.
2. Put its credentials in `Backend/.env` (never commit them): `PAYPAL_CLIENT_ID=...`, `PAYPAL_CLIENT_SECRET=...`
   (`PAYPAL_ENV` defaults to `sandbox`).
3. Restart the API. Under **Testing tools > Sandbox accounts** PayPal lists a sandbox *personal* (buyer) account;
   use its email and password in PayPal's window when paying.

How it works:
- **Checkout** (`POST /api/checkout`) reserves the stock, creates the orders as `awaiting_payment` and a PayPal order.
  Stock is held for `PAYMENT_HOLD_MINUTES` (15); unpaid checkouts are released automatically.
- The buyer approves in PayPal's window; the **server** then captures the payment (`POST /api/checkout/:id/capture`)
  and checks the currency and amount before marking the orders paid. A mismatched payment is refunded in full.
- PayPal doesn't support BHD, so amounts are charged in **USD** at the fixed peg (1 USD = 0.376 BHD).
- One PayPal payment can cover parts from several sellers: each seller still gets their own order, with its share.
  All payments go to the marketplace's (sandbox) account; paying sellers out is outside this project.
- Cancelling a paid order refunds that order's share through PayPal before the order is cancelled.
- Without PayPal credentials, the app keeps the earlier simulated "Place order". With them, unpaid orders can't be
  created (`POST /api/orders` answers `409 PAYMENT_REQUIRED`).

### Business model: fees
Parts Market earns money from both sides of each sale, worked out per seller order and rounded to the fils:

| Who | What | Default | Setting |
|---|---|---|---|
| Buyer | **Service fee** added at checkout: Subtotal → Service fee → Total | 5% | `SERVICE_FEE_RATE=0.05` |
| Seller | **Commission** taken from the sale: Sale → Commission → You earn | 5% | `SELLER_COMMISSION_RATE=0.05` |

Example: parts worth BHD 41.000. The buyer pays 41.000 + 2.050 = **43.050** (through PayPal), the seller earns
41.000 − 2.050 = **38.950**, and the marketplace keeps **4.100**. Cancelled orders earn nothing: the buyer is refunded in
full (items and fee). Sellers see their commission on Sold items and a preview on the listing form; only the order's
seller ever sees its commission.

- **Admin → Revenue** (`GET /api/admin/revenue?days=7|30|90`): earnings for the period and all time, split into buyer
  fees and seller commissions; what buyers paid and what sellers received; settled (completed) vs in-progress earnings
  and refunds; earnings per day; top sellers by commission; and every sale with its split.
- **Seller → Sold items**: what they earned in total, settled and on the way, plus a "You earn" figure on each order
  (an 18.000 sale shows 17.100). The account overview shows the total earned.

### Listing photos
`POST` and `PATCH` on `/api/seller/listings` accept JSON, or `multipart/form-data` with the same fields plus one
optional `image` file (JPEG, PNG or WebP, up to 5 MB). The backend validates the request, uploads the file to
[ImgBB](https://api.imgbb.com/) and stores the returned URL as `imageUrl` on the listing document. The API key stays
on the server, and an `imageUrl` sent by a client is ignored. If the upload fails (`502`), nothing is saved.
```bash
curl -X PATCH http://localhost:5000/api/seller/listings/<id> \
  -H "Authorization: Bearer <token>" -F "image=@photo.jpg"
```
Images on ImgBB are public to anyone with the URL, and replacing a photo or deleting a listing does not remove the
old image from ImgBB.

### Authorization
- **Role** (`admin` | `user`) controls permissions; **account type** (`buyer` | `seller`) is separate. Older user
  records that stored the account type in `role` are read correctly without a migration.
- The token holds only the user id; role and status are loaded from MongoDB on every request, so promotions,
  demotions and suspensions take effect immediately. Nobody can be promoted to admin: administrators are created only
  by the root-admin script or by accepting an invitation, and demoting an admin also removes their authenticator.
- Passwords are hashed with bcrypt (after a SHA-256 pre-hash, so long passphrases and Unicode are fully used) and never
  returned. Policy: 8 to 128 characters and nothing else. Spaces, symbols and Unicode are allowed, and there are no
  composition rules.
- Password reset emails are sent over SMTP when `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` (and optionally
  `MAIL_FROM`) are set in `Backend/.env`; for Gmail use an App password. Without them nothing is emailed and the link is
  printed in the API terminal. For local demos `RESET_LINK_IN_RESPONSE=true` also shows the link on the page
  (ignored when `NODE_ENV=production`).

### Administrator security
- **Two factors:** password + TOTP code (RFC 6238, works with any authenticator app). Each code works once, five wrong
  codes pause sign-in for 15 minutes, and admin sessions last 15 minutes.
- **Secrets at rest:** authenticator secrets are encrypted with AES-256-GCM (`MFA_ENCRYPTION_KEY`); invitation tokens
  are stored only as SHA-256 hashes and travel in the URL fragment, so they never reach server logs.
- **Abuse limits:** per-IP rate limits on sign-in, codes, password reset, registration and invitations
  (`express-rate-limit`), plus standard security headers (`helmet`).
- **Audit log:** admin sign-ins and failed codes, invitations, role and status changes, user deletions, moderation and
  denied admin access are recorded in `audit_logs` (alongside the original seed entries) and shown at `/admin/audit-logs`.

### Input validation
- Request bodies are read through a field whitelist (`validators/listing.js`); fields like `status` or
  `sellerId` sent by a client are ignored.
- Every value must be a primitive of the expected type, so query operators such as `{ "$gt": "" }` are rejected
  (NoSQL injection).
- Prices are validated as strings with up to 3 decimals and stored as `Decimal128`.
- Search text is regex-escaped and length-limited.

## Project structure
```
Backend/
  config/         db connection, reference data (categories, statuses, limits)
  middleware/     currentUser (JWT -> req.user), authorize (roles, root, listing ownership), rate limits
  repositories/   MongoDB data access (users, listings, orders, reviews, revenue, admin invites, audit logs...)
  services/       external services (ImgBB image upload, PayPal payments)
  routes/         Express routers: meta, auth, admin, admin invites, invites, session, parts, cart, wishlist,
                  checkout, orders, sellers, seller listings
  scripts/        create-root-admin
  tests/          API integration tests
  validators/     request validation
  utils/          auth (passwords, tokens), totp, secretBox (encryption), mailer, listing helpers
  server.js       app setup, error handling, startup indexes
Frontend/
  src/
    api/          API client and one module per resource (pages never call fetch directly)
    hooks/        useMeta (reference data), useOrderUpdates, useAutoRefresh, useConfirm
    components/   shared layouts (DashboardLayout, PublicLayout), charts, PayPal checkout, order and listing widgets
    data/         sample parts data (kept for reference; pages load data from the API)
    pages/        auth/, account/, admin/, public/
    utils/        formatting and fee helpers
    auth.js       client-side session helper
```

## Notes
- Payments run in PayPal's sandbox (test money only); without PayPal credentials orders are simulated. Delivery is
  simulated: an order ships 20 seconds after it is placed (or paid) and completes 20 seconds after shipping (`ORDER_SIM_SHIP_SECONDS`, `ORDER_SIM_DELIVER_SECONDS`;
  `ORDER_SIMULATION=false` turns it off). Sellers can still ship earlier by hand, and buyers can cancel while an order
  is processing. The order pages update by themselves as each step happens.
- Once an order is completed, the buyer can rate the seller from 1 to 5 stars with an optional review (once per order),
  from the order confirmation page or Order history. A seller's average rating shows next to their name across the
  site (catalogue, part page, cart, saved items, orders, admin user list). Administrators never have a rating.
- Signed-in users see a seller's email, and mobile number if the seller added one (at registration or under Personal
  details), on the part page, and the buyer also sees them on the order. Visitors who are not signed in see neither.
- Performance: only the catalogue is in the first JavaScript download (other pages load on demand), the header is
  in `index.html` so it shows before the app starts, fonts don't block rendering and API responses are compressed.
  Run Lighthouse against a production build (`npm run build && npm run preview`), not `npm run dev`, which serves
  unbundled source files and always scores low.
- When the last unit of a part is bought it leaves the catalogue at once, shows as sold on its page and in other
  people's carts and saved items, and cannot be ordered again. Cancelling the order puts it back on sale.
- Each listing has at most one photo, hosted on ImgBB.
