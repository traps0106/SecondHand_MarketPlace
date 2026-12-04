# SecondHand MarketPlace (Parts Market)

A marketplace for secondhand car parts: a React + Vite frontend and a Node.js (Express) API backed by MongoDB Atlas.

Browse, part details, cart and the seller pages (My listings, Create/Edit listing, Inventory) read and write
the database, and sign-in uses JWT authentication. Checkout, order history and tracking, sold items, saved items, password
reset and the account pages also use the API. Only the admin audit log still shows mock data.

## Running the project

### Prerequisites
- [Node.js](https://nodejs.org/) **v20.19 or newer** (v22 LTS recommended). Check with `node -v`.
- npm (installed with Node.js).
- Access to the team's MongoDB Atlas cluster.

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
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | Only read by `npm run create-admin` |

Create the first administrator (registration never creates admins; an existing email is promoted and its password reset):
```bash
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='at-least-12-chars' npm run create-admin
```
Run the API tests (`npm test`, in `Backend/`): they use a throw-away `<DB_NAME>_test` database and drop it afterwards.

### 2. Frontend
In a second terminal:
```bash
cd Frontend
npm install
npm run dev            # http://localhost:5173
```
Set `VITE_API_URL` in `Frontend/.env` if the API is not on `http://localhost:5000` (see `Frontend/.env.example`).

## Exploring the app

### Signing in
Register at `/register`, then sign in with email and password. The API returns a JWT that the frontend sends as
`Authorization: Bearer <token>`. Accounts with role `admin` open the administrator portal. Seed accounts that
still hold placeholder password hashes cannot sign in until an admin sets a password
(`PATCH /api/admin/users/:id` with `{ "password": "..." }`) or `create-admin` is run for that email.

### Suggested walkthrough
1. **Browse parts** (`/browse`): search, filter and sort live listings from the database.
2. Open a part, add it to the **cart** (`/cart`) and change quantities.
3. Sign in as a seller and open **My listings**: search, filter by moderation status, delete with confirmation.
4. **Create listing**: submit empty to see validation, then submit a valid part, optionally with a photo. New listings start
   **In review** and only appear in Browse once approved (`status: "active"`).
5. **Edit** a listing: changing details sends it back to review; changing only the stock does not.
6. **Inventory**: update stock for several listings at once.
7. As a normal user, open an admin URL such as `/admin/users` to see **Access denied**.

### Page map
| Area | Routes |
|---|---|
| Public | `/browse`, `/parts/:id`, `/cart`, `/order-confirmation` (needs sign-in), `/access-denied` |
| Auth | `/login`, `/register`, `/forgot-password` |
| Account | `/account/overview`, `/listings`, `/listings/new`, `/listings/:id/edit`, `/inventory`, `/sold-items`, `/order-history`, `/personal-details`, `/security` |
| Admin | `/admin/users`, `/admin/moderation`, `/admin/audit-logs`, `/admin/security` |

## API

All responses are JSON. Errors use `{ "error": "message" }`, plus `details` (field -> message) for validation errors.

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/meta` | Reference data: categories, conditions, statuses, currency, field limits |
| POST | `/api/auth/register` | Create a normal user (`name`, `email`, `password`, optional `accountType` buyer/seller) |
| POST | `/api/auth/login` | `{ email, password }` -> `{ token, user }` |
| GET / PATCH | `/api/auth/me` | Current account / change own `name` (nothing else) |
| PATCH | `/api/auth/me/password` | `{ currentPassword, newPassword }` |
| DELETE | `/api/auth/me` | `{ password }` — delete own account, listings, cart and saved items |
| POST | `/api/auth/forgot-password` | `{ email }` — same answer whether or not the account exists; sends a single-use, 30-minute link |
| POST | `/api/auth/reset-password` | `{ token, password }` |
| GET | `/api/session` | Current account (same as `/api/auth/me`) |
| GET | `/api/admin/users`, `/api/admin/users/:id` | **Admin only.** View users |
| PATCH / DELETE | `/api/admin/users/:id` | **Admin only.** Change `name`, `role`, `accountType`, `status`, `password`; delete |
| GET | `/api/admin/listings?status=` | **Admin only.** All listings |
| PATCH / DELETE | `/api/admin/listings/:id` | **Admin only.** Edit, moderate (`status`) or delete any listing |
| GET | `/api/parts` | Active listings for Browse |
| GET | `/api/parts/:id` | One active listing |
| GET/POST/PATCH/DELETE | `/api/cart`, `/api/cart/items/:listingId` | The signed-in account's cart |
| GET/PUT/DELETE | `/api/wishlist`, `/api/wishlist/:listingId` | Saved items (`/ids` lists saved ids) |
| POST / GET | `/api/orders` | Place an order (one order per seller) / my orders |
| GET | `/api/orders/sold` | Orders for my parts (seller view) |
| GET / PATCH | `/api/orders/:id`, `/api/orders/:id/status` | Buyer or seller only. `shipped`, `completed`, `cancelled` (cancelling restores stock) |
| GET | `/api/seller/listings?search=&status=` | The caller's listings |
| GET | `/api/seller/listings/:id` | One of the caller's listings |
| POST | `/api/seller/listings` | Create a listing (starts `pending`) |
| PATCH | `/api/seller/listings/:id` | Update fields and/or replace the photo; anything but `quantity` re-submits for review |
| DELETE | `/api/seller/listings/:id` | Delete a listing and remove it from carts |

Seller endpoints require a valid JWT (`401` otherwise). `PATCH`/`DELETE` on a listing owned by someone else
return `403`; reading another seller's listing returns `404`. Non-admins get `403` on `/api/admin/*`.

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
  demotions and suspensions take effect immediately. Roles are changed only through `PATCH /api/admin/users/:id`.
- Passwords are hashed with bcrypt (after a SHA-256 pre-hash, so long passphrases and Unicode are fully used) and never
  returned. Policy: 8 to 128 characters and nothing else. Spaces, symbols and Unicode are allowed, and there are no
  composition rules.
- Password reset emails are sent over SMTP when `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` (and optionally
  `MAIL_FROM`) are set in `Backend/.env`; for Gmail use an App password. Without them nothing is emailed and the link is
  printed in the API terminal. For local demos `RESET_LINK_IN_RESPONSE=true` also shows the link on the page
  (never enable it in production).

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
  middleware/     currentUser (JWT -> req.user), authorize (roles, listing ownership)
  repositories/   MongoDB data access (users, seller listings)
  services/       external services (ImgBB image upload)
  routes/         Express routers: meta, auth, admin, session, parts, cart, seller listings
  scripts/        create-admin
  tests/          API integration tests
  validators/     request validation
  utils/          shared listing helpers for the public catalogue
  server.js       app setup, error handling, startup indexes
Frontend/
  src/
    api/          API client and one module per resource (pages never call fetch directly)
    hooks/        useMeta (reference data)
    components/   shared layouts (DashboardLayout, PublicLayout)
    data/         sample parts data (kept for reference; pages load data from the API)
    pages/        auth/, account/, admin/, public/
    utils/        formatting helpers
    auth.js       client-side session helper
```

## Notes
- Orders are simulated and no payment is taken.
- Each listing has at most one photo, hosted on ImgBB.
