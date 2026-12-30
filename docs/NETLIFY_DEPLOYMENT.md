# FRIENDZ GIFT SHOP — Netlify Deployment Guide

This guide deploys the existing **FRIENDZ GIFT SHOP** platform (HTML/CSS/JS + Express 5 + MongoDB/Mongoose) to **Netlify** with **zero redesign or feature removal**. Local development (`npm start` / `node server.js`) continues to work identically.

---

## 1. Architecture on Netlify

| Layer | Local Development | Netlify Production |
| :--- | :--- | :--- |
| Frontend (`public/`) | Served by Express | Served directly by Netlify CDN |
| API (`/api/*`) | Express (`server.js`) | Netlify Function `netlify/functions/api.js` (`serverless-http`) |
| Sitemap (`/sitemap.xml`) | Redirects to `/api/seo/sitemap.xml` | Proxied directly to `api.js` → `/api/seo/sitemap.xml` |
| Database | Local MongoDB (`friendz_shop`) | **MongoDB Atlas** via `MONGO_URI` (cached per warm container) |
| Image Uploads (Admin) | Local `uploads/` folder fallback (or Cloudinary if set) | **Cloudinary** REST API (returns honest `503 STORAGE_NOT_CONFIGURED` if missing) |
| PDF Invoices | Buffered `PDFDocument` | Buffered `PDFDocument` returned as base64 binary (`application/pdf`) |
| Telegram Alerts | `node-telegram-bot-api` (`polling: false`) | Same (`polling: false`, no background worker needed) |
| Caching | Local dev `maxAge: 0` | Static assets cached; `/api/*` forced `no-store, private` |

---

## 2. Prerequisites (External Services & Credentials)

Before deploying live, prepare:

1. **MongoDB Atlas (required)**
   - Create a cluster (M0 free tier or higher).
   - Migrate/restore your existing `friendz_shop` collections (`products`, `payments`, `dailyreports`, `categories`, `brands`, `storesettings`, `sitecontents`, `giftcollections`, `users`, etc.) into Atlas using `mongodump` / `mongorestore` — **do not wipe existing records**.
   - Network Access: add `0.0.0.0/0` (required because Netlify Functions use dynamic outbound IPs) and use a strong database user password.
   - Note: Atlas replica sets automatically enable MongoDB transactions (`supportsTransactions()` detects `hello.setName` at connection time).
2. **JWT Secret (required)**
   - Generate a random 64+ character hex string:
     ```bash
     node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
     ```
3. **Cloudinary (required for permanent Admin image uploads)**
   - Existing store/product images in `public/assets/images/` are served directly from Netlify CDN and already work with zero configuration.
   - For uploading *new* product or category images via Admin in production, Netlify's filesystem is read-only/ephemeral, so set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`.
4. **Optional Integrations**
   - **Telegram:** `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` (legacy `BOT_TOKEN` / `CHAT_ID` still supported).
   - **Razorpay:** `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`.
   - **WhatsApp Business Cloud API:** `WHATSAPP_CLOUD_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET` (click-to-chat `wa.me/918838632600` works without these).
   - **SMTP (optional password reset emails):** `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`.

---

## 3. Netlify Environment Variables

Set these in **Netlify → Site configuration → Environment variables**:

### Required
- `NODE_ENV` = `production`
- `MONGO_URI` = `mongodb+srv://<user>:<password>@<cluster>/<db>?retryWrites=true&w=majority`
- `JWT_SECRET` = `<64+ char random string>`
- `COOKIE_SECURE` = `true`

### Recommended
- `APP_URL` = `https://<your-custom-domain-or-site>.netlify.app` *(falls back automatically to Netlify `URL` / `DEPLOY_PRIME_URL`)*
- `CORS_ORIGIN` = `https://<your-custom-domain-or-site>.netlify.app` *(comma-separated if multiple domains)*
- `STORE_NAME` = `FRIENDZ GIFT SHOP`
- `DEFAULT_SHOP_NAME` = `glory`
- `WHATSAPP_NUMBER` = `918838632600`

### Required for Admin Image Uploads
- `CLOUDINARY_CLOUD_NAME`
- `CLOUDINARY_API_KEY`
- `CLOUDINARY_API_SECRET`
- `CLOUDINARY_FOLDER` = `friendz-gift-shop`

### Optional
- `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `TELEGRAM_SEND_STARTUP_NOTICE=false`
- `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
- `WHATSAPP_CLOUD_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_API_VERSION=v21.0`
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`
- `UPI_ID`, `SUPPORT_EMAIL`, `SUPPORT_PHONE`, `STORE_ADDRESS`, `GST_NUMBER`

> **Never** upload `.env` to Git or place secrets in `public/` frontend files.

---

## 4. Deploy to Netlify

1. Ensure `netlify.toml` is at the repository root (already configured):
   - Build command: `npm run build`
   - Publish directory: `public`
   - Functions directory: `netlify/functions`
   - Node version: `20`
   - Bundler: `nft` with `included_files` for `public/assets/logo-512.png`, `public/404.html`, and `node_modules/pdfkit/js/data/**`
2. Connect the repository to Netlify (or run `npx netlify deploy --prod` after installing/authenticating the Netlify CLI).
3. Add the environment variables above, then trigger a deploy.
4. Create/verify your admin user against Atlas (once, from your machine):
   ```bash
   MONGO_URI="<atlas-uri>" ADMIN_NAME="Owner" ADMIN_EMAIL="admin@yourdomain.com" ADMIN_PASSWORD="<strong-password>" npm run create-admin
   ```
5. Register webhook URLs (only if using Razorpay or WhatsApp Business Cloud API):
   - Razorpay webhook: `https://<your-site>.netlify.app/api/orders/webhook/razorpay`
   - WhatsApp Cloud API webhook: `https://<your-site>.netlify.app/api/whatsapp/webhook`

---

## 5. Operational Notes & Serverless Limits

- **Multipart payload limit:** Netlify Functions (API Gateway v1) cap synchronous request bodies at **6 MB** (with base64 encoding overhead, keep single upload requests under ~**4 MB**).
- **In-memory cache:** `settingsService.js` uses a 10-second TTL cache per warm container; edits saved in Admin propagate across all containers within ~10 seconds.
- **Rate limiter:** `express-rate-limit` runs per container instance in memory using `x-nf-client-connection-ip`. For distributed global throttling, enable Netlify Edge rate limiting rules in the Netlify dashboard.
- **No silent fake successes:** If `MONGO_URI` or `JWT_SECRET` is missing in production, `/api/health` returns `503` with `status: "degraded"` and `configErrors`, and API routes return `503 CONFIG_ERROR`. If Cloudinary is missing on Netlify, upload routes return `503 STORAGE_NOT_CONFIGURED`.
- **No background cron inside Lambda:** Daily closing summaries remain triggered via Admin → Close Shop / Daily Summary button (which works identically on serverless).

---

## 6. Post-Deploy Verification Checklist

1. `GET https://<your-site>/api/health` → `200`, `status: "ok"`, `db: "connected"`, `storage.provider: "cloudinary"`, `Cache-Control: no-store, private`.
2. Homepage (`/`), `/shop`, `/product/teddy`, `/cart`, `/checkout`, `/account`, `/wishlist`, `/orders`, `/track-order`, `/contact`, `/faq`, `/policies`, `/admin/` load directly and survive hard refresh (`F5`).
3. Customer login/signup, cart persistence, checkout (COD), and PDF invoice download work end-to-end.
4. Admin login, dashboard KPIs, Close Shop/Reopen Shop, WhatsApp Hub, Image Audit, and Cloudinary image upload succeed.
5. `GET https://<your-site>/sitemap.xml` returns valid XML pointing to your production domain (never `localhost`).
6. Non-existent URLs serve `/404.html` with HTTP `404`.
