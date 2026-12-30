# FRIENDZ Stationery & Gift Shop — E-Commerce Platform v2.0

A full-stack, production-quality e-commerce storefront, POS inventory management system, payment ledger, analytics console, and Telegram notification suite built for **FRIENDZ Stationery Shop**.

Preserves the existing stack (**Plain HTML, CSS, JavaScript + Node.js / Express 5 + MongoDB / Mongoose + Telegram Bot API**) and maintains **100% non-destructive compatibility** with all existing `friendz_shop` products, payments, and daily reports.

---

## Brand Identity

Uses the official FRIENDZ logo (`logo.png`) across header, hero, footer, login/registration, cart, checkout, order confirmation, admin console, PDF invoices, loading splash, and favicons. Colors are derived directly from the logo:

- Deep Emerald Night: `#031913` / `#07261B`
- Primary Forest Emerald: `#0B3D2C`
- Metallic Gold: `#C9A24B` / Champagne Gold `#E9C987`
- Gift Ribbon Crimson Accent: `#9E2A2B`
- Warm Ivory Canvas: `#FAF7F0`

---

## Project Architecture

```text
Friendz/
├── logo.png                          # Original official brand asset (preserved)
├── server.js                         # Express 5 entry point (Helmet, CORS, rate-limit, safe static serving)
├── package.json
├── .env / .env.example
├── backups/                          # Pre-transformation app & MongoDB JSON backup (gitignored, not served)
├── uploads/                          # Validated uploaded product & category images
│   ├── products/
│   └── categories/
├── src/
│   ├── config/
│   │   ├── env.js                    # Centralized config (supports TELEGRAM_* & legacy BOT_TOKEN/CHAT_ID)
│   │   └── db.js                     # MongoDB connection + replica-set detection
│   ├── models/                       # 20 Mongoose models (backward-compatible with existing collections)
│   ├── middleware/
│   │   ├── auth.js                   # JWT (httpOnly cookie + Bearer) & RBAC
│   │   ├── rateLimit.js              # Endpoint-specific rate limits
│   │   ├── upload.js                 # Multer v2 + MIME + magic-byte validation
│   │   └── errorHandler.js
│   ├── services/
│   │   ├── inventoryService.js       # Atomic stock adjust + exact-once order deduct/restore + alert dedup
│   │   ├── pricingService.js         # Server-side price, coupon, shipping & tax math
│   │   ├── paymentService.js         # Razorpay REST API + HMAC-SHA256 verification
│   │   ├── invoiceService.js         # Branded PDFKit invoices with official logo
│   │   ├── reportService.js          # Single source of truth for revenue, COGS, profits & daily close
│   │   ├── telegramService.js        # HTML-escaped, deduplicated Telegram notifications
│   │   ├── settingsService.js        # Cached StoreSetting singleton
│   │   └── auditService.js           # Admin/security AuditLog writer
│   ├── routes/
│   │   ├── authRoutes.js             # /api/auth/*
│   │   ├── catalogRoutes.js          # /api/catalog/*
│   │   ├── cartRoutes.js             # /api/cart/*
│   │   ├── wishlistRoutes.js         # /api/wishlist/*
│   │   ├── orderRoutes.js            # /api/orders/* (+ Razorpay webhook & PDF invoice)
│   │   ├── supportRoutes.js          # /api/settings/public, /api/newsletter, /api/contact, sitemap
│   │   ├── legacyRoutes.js           # Backward-compatible /api/products, /api/payments, /api/close-shop
│   │   └── adminRoutes.js            # /api/admin/* (full management suite)
│   └── scripts/
│       ├── migrate.js                # Non-destructive idempotent enrichment of existing 78 products
│       └── createAdmin.js            # Interactive/CLI admin creator (zero hardcoded passwords)
├── public/
│   ├── index.html                    # Homepage
│   ├── shop.html                     # Catalog with filters, sorting & pagination
│   ├── product.html                  # Product Details (zoom, variants, reviews, PIN check, JSON-LD)
│   ├── cart.html                     # Full Shopping Cart + coupon
│   ├── checkout.html                 # 6-Step Checkout (COD / UPI / Razorpay)
│   ├── account.html                  # Auth + Profile + Addresses + Change Password
│   ├── orders.html                   # My Orders + Timeline + PDF Invoice + Cancel / Return
│   ├── wishlist.html                 # Wishlist
│   ├── track-order.html              # Guest Order Tracking
│   ├── contact.html                  # Contact Us + WhatsApp link (configurable)
│   ├── faq.html                      # FAQ
│   ├── policies.html                 # Shipping, Return, Refund, Privacy, Terms
│   ├── 404.html & robots.txt
│   ├── css/ (theme.css, pages.css)
│   ├── js/core.js
│   ├── assets/ (logo.png, logo-512.png, logo-400.webp, favicons, images/categories/*)
│   └── admin/ (index.html, admin.css, admin.js)
└── tests/run-tests.js                # 22-test isolated end-to-end QA suite
```

---

## Customer Pages

- `/` (`index.html`) — Homepage
- `/shop.html` — Filterable & sortable product catalog
- `/product.html?slug=...` — Product details, variants, zoom gallery, PIN check, reviews, related & FBT
- `/cart.html` — Shopping cart, coupons, live server-side totals
- `/checkout.html` — Multi-step checkout (idempotency-protected)
- `/account.html` — Registration, Login, Forgot/Reset Password, Profile, Addresses
- `/orders.html` — My Orders, tracking timeline, PDF invoice download, cancel & return
- `/wishlist.html` — Wishlist & Move to Cart
- `/track-order.html` — Public guest tracking (Order ID + Phone)
- `/contact.html`, `/faq.html`, `/policies.html`

## Admin Modules (`/admin/` — legacy `/stationary.html` redirects here)

Dashboard Overview (Chart.js + date filters), Orders Management, Product Management (multi-image upload + CSV import/export), Inventory & QR POS (`html5-qrcode` + atomic `SOLD`), Dead Stock Analysis, Categories, Profits & Expenses (MongoDB-backed), Aadhaar & Payment Ledger (`APS`, `CASH`, `GPAY`), Daily Reports & CSV Exports, Customers, Coupons, Reviews & Returns Moderation, Contact Inquiries & Newsletter, Telegram Logs & Test, Store Settings (incl. Open/Close Shop), Audit Logs.

---

## Database Collections (`friendz_shop`)

Preserved legacy collections: `products`, `payments`, `dailyreports`.  
New collections: `users`, `addresses`, `categories`, `brands`, `carts`, `wishlists`, `orders`, `coupons`, `reviews`, `inventorymovements`, `expenses`, `returnrequests`, `newslettersubscribers`, `contactmessages`, `notificationlogs`, `storesettings`, `auditlogs`.

---

## Authoritative Calculation Formulas

- **Total Revenue** = `POS Sales + Online Order Grand Totals` (excluding `Cancelled` and `Refunded`)
- **Gross Profit** = `(POS Sales + Online Product Subtotal net of Coupon) − Cost of Goods Sold (COGS)`
- **Net Profit** = `Gross Profit − Operating Expenses`
- **Profit Margin** = `(Net Profit / Product Revenue) × 100`
- **Inventory Valuation** = At Cost: `Σ(qty × cost_price)` | At Retail: `Σ(qty × price)`

> Note: Existing legacy products initialized with `cost_price: 0` remain untouched until you enter real purchase costs under **Admin → Products**, ensuring no financial data is fabricated.

---

## Setup & Local Development

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables
# Copy .env.example -> .env and set MONGO_URI, JWT_SECRET, Telegram & optional Razorpay keys.

# 3. Run the non-destructive migration (safe to run multiple times)
npm run migrate

# 4. Create your Admin account (never hardcoded!)
npm run create-admin

# 5. Start the server
npm start        # http://localhost:5000  |  Admin: http://localhost:5000/admin/

# 6. Run the isolated automated QA test suite
npm test
```

## External Integrations Requiring Credentials

1. **Telegram Bot (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`)** — legacy `BOT_TOKEN` & `CHAT_ID` also supported automatically. Startup message is opt-in (`TELEGRAM_SEND_STARTUP_NOTICE=true`).
2. **Razorpay (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`)** — when unset, checkout displays a clear activation message and never simulates fake online payment. Configure webhook URL to `https://yourdomain.com/api/orders/webhook/razorpay`.
3. **UPI / Support Contact / GST** — editable under **Admin → Settings** (no phone, address, or GSTIN is invented).
4. **SMTP Email (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`)** — optional for emailing password reset links (in dev mode when unset, reset link is logged to server console only).

## Production Deployment Checklist

- Set `NODE_ENV=production`, `COOKIE_SECURE=true`, strong 64+ char `JWT_SECRET`, and exact `APP_URL` / `CORS_ORIGIN`.
- Run MongoDB as a replica set (or MongoDB Atlas) for multi-document ACID transactions.
- Place Node behind HTTPS reverse proxy (Nginx / Caddy / Render / Railway).
- Persist `/uploads/` on durable object storage or mounted volume.
- Schedule regular `mongodump` backups.

## Netlify Deployment

This project includes full Netlify serverless deployment compatibility (`netlify.toml`, `netlify/functions/api.js`, `serverless-http`, Cloudinary upload adapter, buffered PDF invoices, and `npm run build` syntax/asset verification). See [docs/NETLIFY_DEPLOYMENT.md](docs/NETLIFY_DEPLOYMENT.md) for complete setup instructions and required environment variables.
