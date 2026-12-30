const assert = require("assert");
const http = require("http");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

// Isolate tests strictly in friendz_shop_test — NEVER touches real friendz_shop data!
process.env.NODE_ENV = "test";
process.env.MONGO_URI = "mongodb://localhost:27017/friendz_shop_test";
process.env.PORT = "5099";
process.env.JWT_SECRET = "test-suite-ephemeral-secret-key-min-24-chars-long";
process.env.TELEGRAM_BOT_TOKEN = "";
process.env.TELEGRAM_CHAT_ID = "";
process.env.BOT_TOKEN = "";
process.env.CHAT_ID = "";
process.env.RAZORPAY_KEY_ID = "";
process.env.RAZORPAY_KEY_SECRET = "";
process.env.RAZORPAY_WEBHOOK_SECRET = "test-wh-secret";

const { app } = require("../server");
const { connectDB } = require("../src/config/db");
const {
    User, Product, Category, Order, Coupon, Expense, InventoryMovement, StoreSetting
} = require("../src/models");
const { escapeHtml, csvCell } = require("../src/utils/escape");

let server;
let baseUrl;
let passed = 0;
let failed = 0;

async function req(method, path, { body, token, headers = {} } = {}) {
    const h = { ...headers };
    if (token) h.Authorization = `Bearer ${token}`;
    if (body && typeof body === "object") h["Content-Type"] = "application/json";
    const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: h,
        body: body ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined
    });
    const ct = res.headers.get("content-type") || "";
    const data = ct.includes("application/json") ? await res.json() : await res.arrayBuffer();
    return { status: res.status, headers: res.headers, data };
}

async function test(name, fn) {
    try {
        await fn();
        passed++;
        console.log(`  PASS  ${name}`);
    } catch (err) {
        failed++;
        console.error(`  FAIL  ${name}\n        -> ${err.message}`);
    }
}

async function main() {
    await connectDB();
    // Clean isolated test DB only
    await mongoose.connection.db.dropDatabase();

    // Seed minimal isolated test records
    await StoreSetting.create({ key: "default", storeName: "FRIENDZ Test", shippingCharge: 40, freeShippingThreshold: 499, isShopOpen: true });
    const catPens = await Category.create({ name: "Pens and Pencils", slug: "pens-and-pencils", image: "/assets/images/categories/pens-pencils.webp" });
    const catGifts = await Category.create({ name: "Gift Items", slug: "gift-items", image: "/assets/images/categories/gift-items.webp" });

    const adminHash = await bcrypt.hash("AdminPass123", 10);
    await User.create({ name: "Test Admin", email: "admin@test.local", passwordHash: adminHash, role: "admin" });

    const pen = await Product.create({
        sku: "TEST-PEN-1", name: "XO Test Blue Pen", slug: "xo-test-blue-pen",
        price: 100, mrp: 120, cost_price: 60, quantity: 10, reorder_threshold: 5,
        category: catPens._id, categorySlug: catPens.slug, categoryName: catPens.name, brandName: "Hauser XO"
    });
    const lastOne = await Product.create({
        sku: "TEST-LAST-1", name: "Limited Gift Teddy", slug: "limited-gift-teddy",
        price: 300, mrp: 350, cost_price: 180, quantity: 1, reorder_threshold: 2,
        category: catGifts._id, categorySlug: catGifts.slug, categoryName: catGifts.name, brandName: "FRIENDZ"
    });

    await Coupon.create({
        code: "SAVE20", type: "percentage", value: 20, minOrderValue: 100, maxDiscount: 100, isActive: true
    });
    await Coupon.create({
        code: "EXPIRED10", type: "fixed", value: 10, expiryDate: new Date("2020-01-01"), isActive: true
    });

    server = http.createServer(app);
    await new Promise(resolve => server.listen(5099, "127.0.0.1", resolve));
    baseUrl = "http://127.0.0.1:5099";
    console.log("\n=== Running FRIENDZ Automated QA Suite ===\n");

    let adminToken = "";
    let custToken = "";
    let createdOrderNum = "";

    await test("Health endpoint works & exposes no X-Powered-By", async () => {
        const r = await req("GET", "/api/health");
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.data.status, "ok");
        assert.strictEqual(r.headers.get("x-powered-by"), null);
    });

    await test("Static server blocks .env and server.js", async () => {
        const r1 = await req("GET", "/.env");
        const r2 = await req("GET", "/server.js");
        assert.strictEqual(r1.status, 404);
        assert.strictEqual(r2.status, 404);
    });

    await test("Admin & legacy sensitive routes require auth (401)", async () => {
        for (const [m, p] of [
            ["GET", "/api/admin/dashboard"],
            ["GET", "/api/products"],
            ["GET", "/api/payments"],
            ["GET", "/api/daily-reports"],
            ["POST", "/api/close-shop"],
            ["DELETE", "/api/products/TEST-PEN-1"]
        ]) {
            const r = await req(m, p);
            assert.strictEqual(r.status, 401, `${m} ${p} should return 401, got ${r.status}`);
        }
    });

    await test("Public catalog hides cost_price and sales", async () => {
        const r = await req("GET", "/api/catalog/products");
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.data.products.length, 2);
        assert.strictEqual(r.data.products[0].cost_price, undefined);
        assert.strictEqual(r.data.products[0].sales, undefined);
    });

    await test("NoSQL operator injection is stripped safely", async () => {
        const r = await req("POST", "/api/auth/login", { body: { email: { $ne: "" }, password: { $ne: "" } } });
        assert.strictEqual(r.status, 400);
    });

    await test("Customer registration, duplicate block, login & RBAC denial", async () => {
        const reg = await req("POST", "/api/auth/register", {
            body: { name: "Asha Kumar", email: "asha@test.local", phone: "9876543210", password: "Password123", role: "admin" }
        });
        assert.strictEqual(reg.status, 201);
        assert.strictEqual(reg.data.user.role, "customer", "Role escalation must be blocked!");
        custToken = reg.data.token;

        const dup = await req("POST", "/api/auth/register", {
            body: { name: "Asha Dup", email: "asha@test.local", password: "Password123" }
        });
        assert.strictEqual(dup.status, 409);

        const adminAttempt = await req("GET", "/api/admin/dashboard", { token: custToken });
        assert.strictEqual(adminAttempt.status, 403);
    });

    await test("Admin login works with real bcrypt account", async () => {
        const r = await req("POST", "/api/auth/login", { body: { email: "admin@test.local", password: "AdminPass123" } });
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.data.user.role, "admin");
        adminToken = r.data.token;
    });

    await test("Price preview ignores forged client price & applies valid coupon", async () => {
        const r = await req("POST", "/api/cart/price-preview", {
            body: { items: [{ sku: "TEST-PEN-1", quantity: 2, price: 1, unitPrice: 1 }], couponCode: "SAVE20" }
        });
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.data.subtotal, 200);
        assert.strictEqual(r.data.couponDiscount, 40);
        assert.strictEqual(r.data.shippingCharge, 40);
        assert.strictEqual(r.data.grandTotal, 200);
    });

    await test("Expired coupon is rejected", async () => {
        const r = await req("POST", "/api/cart/price-preview", {
            body: { items: [{ sku: "TEST-PEN-1", quantity: 2 }], couponCode: "EXPIRED10" }
        });
        assert.strictEqual(r.data.couponValid, false);
        assert.strictEqual(r.data.couponDiscount, 0);
    });

    await test("Cart add, stock cap (409), and guest cart merge", async () => {
        const over = await req("POST", "/api/cart/items", { token: custToken, body: { sku: "TEST-PEN-1", quantity: 50 } });
        assert.strictEqual(over.status, 409);

        const merge = await req("POST", "/api/cart/merge", { token: custToken, body: { items: [{ sku: "TEST-PEN-1", quantity: 2 }] } });
        assert.strictEqual(merge.status, 200);
        assert.strictEqual(merge.data.items[0].quantity, 2);
    });

    await test("Wishlist toggle works", async () => {
        const t1 = await req("POST", "/api/wishlist/toggle", { token: custToken, body: { productId: String(pen._id) } });
        assert.strictEqual(t1.data.added, true);
        const t2 = await req("POST", "/api/wishlist/toggle", { token: custToken, body: { productId: String(pen._id) } });
        assert.strictEqual(t2.data.added, false);
    });

    await test("Razorpay returns honest 503 when credentials not configured", async () => {
        const r = await req("POST", "/api/orders", {
            token: custToken,
            body: {
                customer: { name: "Asha", phone: "9876543210", email: "asha@test.local" },
                shippingAddress: { line1: "12 MG Road", city: "Chennai", state: "TN", pincode: "600001" },
                paymentMethod: "RAZORPAY",
                items: [{ sku: "TEST-PEN-1", quantity: 1 }]
            }
        });
        assert.strictEqual(r.status, 503);
        assert.strictEqual(r.data.code, "PAYMENT_GATEWAY_NOT_CONFIGURED");
    });

    await test("Invalid Razorpay webhook signature is rejected (400)", async () => {
        const r = await req("POST", "/api/orders/webhook/razorpay", {
            headers: { "x-razorpay-signature": "invalid-sig" },
            body: { event: "payment.captured" }
        });
        assert.strictEqual(r.status, 400);
    });

    await test("RACE CONDITION: 2 simultaneous orders for last 1 unit -> exactly 1 succeeds!", async () => {
        const payload = idKey => ({
            idempotencyKey: idKey,
            customer: { name: "Buyer", phone: "9876543211", email: "buyer@test.local" },
            shippingAddress: { line1: "1 Main St", city: "Chennai", state: "TN", pincode: "600001" },
            paymentMethod: "COD",
            items: [{ sku: "TEST-LAST-1", quantity: 1 }]
        });
        const [r1, r2] = await Promise.all([
            req("POST", "/api/orders", { body: payload("race-key-1") }),
            req("POST", "/api/orders", { body: payload("race-key-2") })
        ]);
        const statuses = [r1.status, r2.status].sort();
        assert.deepStrictEqual(statuses, [201, 409], `Expected [201,409], got ${statuses}`);
        const fresh = await Product.findOne({ sku: "TEST-LAST-1" });
        assert.strictEqual(fresh.quantity, 0, "Stock must be exactly 0, never negative!");
    });

    await test("Idempotent duplicate submission returns existing order without double stock deduction", async () => {
        const payload = {
            idempotencyKey: "idem-test-123",
            customer: { name: "Asha Kumar", phone: "9876543210", email: "asha@test.local" },
            shippingAddress: { line1: "12 MG Road", city: "Chennai", state: "TN", pincode: "600001" },
            paymentMethod: "COD",
            couponCode: "SAVE20",
            items: [{ sku: "TEST-PEN-1", quantity: 2 }]
        };
        const r1 = await req("POST", "/api/orders", { token: custToken, body: payload });
        const r2 = await req("POST", "/api/orders", { token: custToken, body: payload });
        assert.strictEqual(r1.status, 201);
        assert.strictEqual(r2.status, 200);
        assert.strictEqual(r2.data.duplicate, true);
        assert.strictEqual(r1.data.order.orderNumber, r2.data.order.orderNumber);
        createdOrderNum = r1.data.order.orderNumber;
        const freshPen = await Product.findOne({ sku: "TEST-PEN-1" });
        assert.strictEqual(freshPen.quantity, 8, "Should deduct 2 exactly once (10 -> 8)");
    });

    await test("PDF Invoice generates valid PDF binary", async () => {
        const r = await req("GET", `/api/orders/${createdOrderNum}/invoice`, { token: custToken });
        assert.strictEqual(r.status, 200);
        assert.ok(r.headers.get("content-type").includes("application/pdf"));
        const buf = Buffer.from(r.data);
        assert.strictEqual(buf.slice(0, 5).toString("ascii"), "%PDF-");
    });

    await test("Unified profit math with COGS & MongoDB Expenses is exact", async () => {
        await req("POST", "/api/admin/expenses", {
            token: adminToken,
            body: { category: "Packaging", amount: 30, notes: "Boxes" }
        });
        const d = await req("GET", "/api/admin/dashboard?range=all", { token: adminToken });
        assert.strictEqual(d.status, 200);
        // Online order 1: Teddy (300 - 180 COGS = 120 GP)
        // Online order 2: 2x Pen (200 - 40 coupon = 160 prodRev, 120 COGS = 40 GP)
        // Total GP = 160, Expenses = 30, Net Profit = 130
        assert.strictEqual(d.data.kpis.grossProfit, 160);
        assert.strictEqual(d.data.kpis.totalExpenses, 30);
        assert.strictEqual(d.data.kpis.netProfit, 130);
    });

    await test("Order cancellation restores stock exactly once", async () => {
        const c1 = await req("POST", `/api/orders/${createdOrderNum}/cancel`, { token: custToken, body: { reason: "Changed mind" } });
        assert.strictEqual(c1.status, 200);
        const c2 = await req("POST", `/api/orders/${createdOrderNum}/cancel`, { token: custToken, body: { reason: "Retry" } });
        assert.strictEqual(c2.status, 400);
        const freshPen = await Product.findOne({ sku: "TEST-PEN-1" });
        assert.strictEqual(freshPen.quantity, 10, "Stock should restore back to 10 exactly once");
    });

    await test("Admin product update persists cost_price & logs inventory movement", async () => {
        const upd = await req("POST", "/api/products/TEST-PEN-1/update", {
            token: adminToken,
            body: { name: "XO Test Blue Pen", price: 105, cost_price: 65, reorder_threshold: 5 }
        });
        assert.strictEqual(upd.status, 200);
        assert.strictEqual(upd.data.cost_price, 65, "cost_price must persist!");
        const mvCount = await InventoryMovement.countDocuments({ sku: "TEST-PEN-1" });
        assert.ok(mvCount >= 2, "Inventory movements must be logged");
    });

    await test("Close Shop persists closed state & blocks checkout until reopened", async () => {
        const cs = await req("POST", "/api/close-shop", { token: adminToken, body: {} });
        assert.strictEqual(cs.status, 200);
        assert.strictEqual(cs.data.success, true);

        const pub = await req("GET", "/api/settings/public");
        assert.strictEqual(pub.data.isShopOpen, false);

        const blocked = await req("POST", "/api/orders", {
            body: {
                customer: { name: "Late Buyer", phone: "9876543212" },
                shippingAddress: { line1: "1 St", city: "Chennai", state: "TN", pincode: "600001" },
                paymentMethod: "COD",
                items: [{ sku: "TEST-PEN-1", quantity: 1 }]
            }
        });
        assert.strictEqual(blocked.status, 503);
        assert.strictEqual(blocked.data.code, "STORE_CLOSED");

        const re = await req("POST", "/api/reopen-shop", { token: adminToken });
        assert.strictEqual(re.status, 200);
        assert.strictEqual(re.data.isShopOpen, true);
    });

    await test("Review submission + moderation updates product ratingAvg", async () => {
        const sub = await req("POST", `/api/catalog/products/${pen._id}/reviews`, {
            token: custToken,
            body: { rating: 5, title: "Super smooth", comment: "Writes cleanly without smudging!" }
        });
        assert.strictEqual(sub.status, 201);
        await req("PUT", `/api/admin/reviews/${sub.data.review._id}`, { token: adminToken, body: { status: "approved" } });
        const fresh = await Product.findById(pen._id);
        assert.strictEqual(fresh.ratingAvg, 5);
        assert.strictEqual(fresh.ratingCount, 1);
    });

    await test("CSV export & HTML escaping guard against injection", async () => {
        assert.strictEqual(escapeHtml("<script>alert(1)</script>"), "&lt;script&gt;alert(1)&lt;/script&gt;");
        assert.strictEqual(csvCell("=CMD|' /C calc'!A0"), `"'=CMD|' /C calc'!A0"`);
        const exp = await req("GET", "/api/admin/products/export/csv", { token: adminToken });
        assert.strictEqual(exp.status, 200);
        assert.ok(exp.headers.get("content-type").includes("text/csv"));
    });

    await test("Brand APIs: SiteContent draft isolation, Collections, Campaigns auto-expiry, Gift Finder & Back-in-Stock", async () => {
        // Draft preview must NOT leak to anonymous users
        await req("PUT", "/api/admin/brand/content/draft", {
            token: adminToken,
            body: { hero: { heading: "SECRET DRAFT HEADING" } }
        });
        const anon = await req("GET", "/api/brand/content?preview=1");
        assert.strictEqual(anon.status, 200);
        assert.notStrictEqual(anon.data.hero?.heading, "SECRET DRAFT HEADING", "Draft leaked to public!");
        const admPrev = await req("GET", "/api/brand/content?preview=1", { token: adminToken });
        assert.strictEqual(admPrev.data.hero?.heading, "SECRET DRAFT HEADING");

        // Expired campaign must NOT appear
        const { Campaign, GiftCollection } = require("../src/models");
        await Campaign.create({ title: "Old Diwali", startDate: new Date("2020-01-01"), endDate: new Date("2020-12-31"), isActive: true });
        await Campaign.create({ title: "Live Festive Edit", startDate: new Date(Date.now() - 86400000), endDate: new Date(Date.now() + 86400000 * 7), isActive: true });
        const camps = await req("GET", "/api/brand/campaigns");
        assert.strictEqual(camps.status, 200);
        assert.strictEqual(camps.data.length, 1);
        assert.strictEqual(camps.data[0].title, "Live Festive Edit");

        await GiftCollection.create({ name: "Pens Edit", slug: "pens-edit", categorySlugs: ["pens-and-pencils"], isActive: true });
        const colRes = await req("GET", "/api/brand/collections/pens-edit");
        assert.strictEqual(colRes.status, 200);
        assert.ok(colRes.data.products.length >= 1);

        const gf = await req("GET", "/api/brand/gift-finder?budget=under-150");
        assert.strictEqual(gf.status, 200);
        assert.ok(Array.isArray(gf.data.products));

        const bis = await req("POST", "/api/brand/back-in-stock", { body: { sku: "TEST-LAST-1", email: "alert@test.local" } });
        assert.strictEqual(bis.status, 201);
    });

    await test("Gift Wrapping fee calculated strictly server-side & Gift Message saved on Order", async () => {
        await req("POST", "/api/admin/brand/content/publish", {
            token: adminToken,
            body: { giftWrapping: { enabled: true, fee: 35, label: "Emerald Ribbon Wrap" } }
        });
        const prev = await req("POST", "/api/cart/price-preview", {
            body: { items: [{ sku: "TEST-PEN-1", quantity: 1 }], giftWrapRequested: true, giftWrapFee: 0 }
        });
        assert.strictEqual(prev.data.giftWrapping.enabled, true);
        assert.strictEqual(prev.data.giftWrapping.fee, 35, "Must use server fee ₹35, never client ₹0!");

        const ord = await req("POST", "/api/orders", {
            token: custToken,
            body: {
                idempotencyKey: "gift-wrap-test-1",
                customer: { name: "Asha Kumar", phone: "9876543210", email: "asha@test.local" },
                shippingAddress: { line1: "12 MG Road", city: "Chennai", state: "TN", pincode: "600001" },
                paymentMethod: "COD",
                giftWrapRequested: true,
                giftMessage: "Happy Birthday!",
                items: [{ sku: "TEST-PEN-1", quantity: 1 }]
            }
        });
        assert.strictEqual(ord.status, 201);
        assert.strictEqual(ord.data.order.giftWrapping.fee, 35);
        assert.strictEqual(ord.data.order.giftMessage, "Happy Birthday!");
    });

    await test("WhatsApp Enquiries persistence, official wa.me encoding, Cloud API webhook & Admin workflow", async () => {
        const pubSet = await req("GET", "/api/settings/public");
        assert.strictEqual(pubSet.data.whatsappNumber, "918838632600");

        const enq = await req("POST", "/api/whatsapp/enquiries", {
            body: {
                customerName: "Priya", phone: "9876543210", enquiryType: "product",
                sku: "TEST-PEN-1", quantity: 3, message: "FRIENDZ GIFT SHOP\nInterested in XO Test Blue Pen"
            }
        });
        assert.strictEqual(enq.status, 201);
        assert.ok(enq.data.waUrl.startsWith("https://wa.me/918838632600?text="));

        // Admin RBAC required
        const anonList = await req("GET", "/api/admin/whatsapp/enquiries");
        assert.strictEqual(anonList.status, 401);

        const admList = await req("GET", "/api/admin/whatsapp/enquiries", { token: adminToken });
        assert.strictEqual(admList.status, 200);
        assert.strictEqual(admList.data.enquiries.length, 1);

        const upd = await req("PUT", `/api/admin/whatsapp/enquiries/${enq.data.id}`, {
            token: adminToken, body: { status: "Contacted", adminNotes: "Sent price on WhatsApp" }
        });
        assert.strictEqual(upd.status, 200);
        assert.strictEqual(upd.data.status, "Contacted");

        // Unconfigured webhook must return 503 honestly, invalid POST signature must return 401
        const whGet = await req("GET", "/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=bad");
        assert.strictEqual(whGet.status, 503);
        const whPost = await req("POST", "/api/whatsapp/webhook", { headers: { "x-hub-signature-256": "sha256=bad" }, body: {} });
        assert.strictEqual(whPost.status, 401);
    });

    await test("Admin Product Image Audit & Gallery Management API (reorder, main, alt, verified)", async () => {
        const audit = await req("GET", "/api/admin/whatsapp/image-audit", { token: adminToken });
        assert.strictEqual(audit.status, 200);
        assert.strictEqual(audit.data.summary.totalProducts, 2);

        const upd = await req("PUT", "/api/admin/whatsapp/products/TEST-PEN-1/images", {
            token: adminToken,
            body: {
                images: ["/assets/images/products/stapler.webp", "/assets/images/products/crayons.webp"],
                mainImage: "/assets/images/products/crayons.webp",
                imageAlt: "Crayons test main",
                imageVerified: true
            }
        });
        assert.strictEqual(upd.status, 200);
        assert.strictEqual(upd.data.img, "/assets/images/products/crayons.webp");
        assert.strictEqual(upd.data.imageVerified, true);
        assert.strictEqual(upd.data.imageStatus, "unique");
    });

    await test("Security: .env and server.js are never exposed statically & API disables CDN caching", async () => {
        const envRes = await req("GET", "/.env");
        assert.strictEqual(envRes.status, 404);
        const srvRes = await req("GET", "/server.js");
        assert.strictEqual(srvRes.status, 404);
        const hRes = await req("GET", "/api/health");
        assert.strictEqual(hRes.status, 200);
        assert.strictEqual(hRes.data.db, "connected");
        assert.ok(hRes.data.storage && typeof hRes.data.storage.provider === "string");
        assert.ok((hRes.headers.get("cache-control") || "").includes("no-store"));
        const shopRes = await req("GET", "/shop");
        assert.strictEqual(shopRes.status, 200);
        assert.ok((shopRes.headers.get("content-type") || "").includes("text/html"));
    });

    await test("Storage adapter rejects bad magic bytes & returns 503 STORAGE_NOT_CONFIGURED on serverless without Cloudinary", async () => {
        const { saveUploadedImage } = require("../src/services/storageService");
        const cfg = require("../src/config/env");

        // Bad magic bytes (text file pretending to be JPEG)
        let badErr = null;
        try {
            await saveUploadedImage({
                buffer: Buffer.from("not a real jpeg image at all!"),
                mimetype: "image/jpeg",
                originalname: "fake.jpg"
            }, "products");
        } catch (e) { badErr = e; }
        assert.ok(badErr && badErr.status === 400, "Must reject spoofed image with 400");

        // Serverless without Cloudinary must refuse honestly with 503 (minimal valid PNG header + padding)
        const minPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);
        const prevServerless = cfg.isServerless;
        const prevCloud = { ...cfg.cloudinary };
        cfg.isServerless = true;
        cfg.cloudinary = { cloudName: "", apiKey: "", apiSecret: "", folder: "friendz-gift-shop" };
        let storageErr = null;
        try {
            await saveUploadedImage({ buffer: minPng, mimetype: "image/png", originalname: "ok.png" }, "products");
        } catch (e) { storageErr = e; } finally {
            cfg.isServerless = prevServerless;
            cfg.cloudinary = prevCloud;
        }
        assert.ok(storageErr && storageErr.status === 503 && storageErr.code === "STORAGE_NOT_CONFIGURED",
            "Serverless upload without Cloudinary must throw 503 STORAGE_NOT_CONFIGURED");
    });

    await test("Netlify Function handler (serverless-http) serves API, sitemap, WhatsApp enquiry & base64 PDF invoice", async () => {
        const { handler } = require("../netlify/functions/api");
        const makeEvent = (method, evPath, { headers = {}, body = null, queryStringParameters = null } = {}) => ({
            httpMethod: method,
            path: evPath,
            headers: { host: "friendz-test.netlify.app", ...headers },
            queryStringParameters,
            body: body ? (typeof body === "string" ? body : JSON.stringify(body)) : null,
            isBase64Encoded: false
        });
        const ctx = { callbackWaitsForEmptyEventLoop: true };

        // 1. Direct prefixed health path
        const h = await handler(makeEvent("GET", "/.netlify/functions/api/api/health"), ctx);
        assert.strictEqual(h.statusCode, 200);
        const hBody = JSON.parse(h.body);
        assert.strictEqual(hBody.status, "ok");
        assert.strictEqual(hBody.db, "connected");
        assert.strictEqual(ctx.callbackWaitsForEmptyEventLoop, false);

        // 2. Proxy-style /api/* path (products)
        const prods = await handler(makeEvent("GET", "/api/catalog/products"), ctx);
        assert.strictEqual(prods.statusCode, 200);
        const prodsBody = JSON.parse(prods.body);
        assert.ok(Array.isArray(prodsBody.products) && prodsBody.products.length >= 2);
        const ccHeader = prods.headers?.["cache-control"] || prods.headers?.["Cache-Control"] || "";
        assert.ok(ccHeader.includes("no-store"), "API function must set Cache-Control: no-store");

        // 3. Sitemap XML through Netlify function path
        const sm = await handler(makeEvent("GET", "/.netlify/functions/api/api/seo/sitemap.xml"), ctx);
        assert.strictEqual(sm.statusCode, 200);
        assert.ok(sm.body.includes("<urlset"));

        // 4. WhatsApp POST enquiry through Netlify function path
        const wa = await handler(makeEvent("POST", "/.netlify/functions/api/api/whatsapp/enquiries", {
            headers: { "content-type": "application/json" },
            body: { customerName: "Netlify Test", phone: "9876543210", enquiryType: "support", message: "Testing serverless WhatsApp enquiry" }
        }), ctx);
        assert.strictEqual(wa.statusCode, 201);
        assert.ok(JSON.parse(wa.body).waUrl.startsWith("https://wa.me/918838632600?text="));

        // 5. PDF Invoice binary through serverless-http
        const pdfRes = await handler(makeEvent("GET", `/.netlify/functions/api/api/orders/${createdOrderNum}/invoice`, {
            headers: { authorization: `Bearer ${custToken}` }
        }), ctx);
        assert.strictEqual(pdfRes.statusCode, 200);
        assert.strictEqual(pdfRes.isBase64Encoded, true, "PDF response must be base64-encoded for Netlify binary delivery");
        const pdfBuf = Buffer.from(pdfRes.body, "base64");
        assert.strictEqual(pdfBuf.slice(0, 5).toString("ascii"), "%PDF-");

        // 6. CORS OPTIONS preflight & public settings
        const pubSet = await handler(makeEvent("GET", "/api/settings/public"), ctx);
        assert.strictEqual(pubSet.statusCode, 200);
        assert.strictEqual(JSON.parse(pubSet.body).whatsappNumber, "918838632600");

        // 7. Invalid JSON returns 400 cleanly via serverless-http adapter
        const badJson = await handler(makeEvent("POST", "/api/whatsapp/enquiries", {
            headers: { "content-type": "application/json" },
            body: "{bad json"
        }), ctx);
        assert.strictEqual(badJson.statusCode, 400);

        // 8. Razorpay webhook rawBody signature rejection works through serverless-http
        const wh = await handler(makeEvent("POST", "/api/orders/webhook/razorpay", {
            headers: { "content-type": "application/json", "x-razorpay-signature": "invalid-sig" },
            body: { event: "payment.captured" }
        }), ctx);
        assert.strictEqual(wh.statusCode, 400);

        // 9. Multipart upload through serverless-http + multer returns honest 503 STORAGE_NOT_CONFIGURED on serverless
        const cfg = require("../src/config/env");
        const prevSrv = cfg.isServerless;
        const prevCl = { ...cfg.cloudinary };
        cfg.isServerless = true;
        cfg.cloudinary = { cloudName: "", apiKey: "", apiSecret: "", folder: "friendz-gift-shop" };
        try {
            const boundary = "----FriendzMultipartBoundary";
            const minPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);
            const mp = Buffer.concat([
                Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="images"; filename="item.png"\r\nContent-Type: image/png\r\n\r\n`),
                minPng,
                Buffer.from(`\r\n--${boundary}--\r\n`)
            ]);
            const up = await handler({
                httpMethod: "POST",
                path: "/.netlify/functions/api/api/admin/upload/products",
                headers: {
                    host: "friendz-test.netlify.app",
                    authorization: `Bearer ${adminToken}`,
                    "content-type": `multipart/form-data; boundary=${boundary}`
                },
                body: mp.toString("base64"),
                isBase64Encoded: true
            }, ctx);
            assert.strictEqual(up.statusCode, 503, `Expected 503 STORAGE_NOT_CONFIGURED, got ${up.statusCode}: ${up.body}`);
            assert.strictEqual(JSON.parse(up.body).code, "STORAGE_NOT_CONFIGURED");
        } finally {
            cfg.isServerless = prevSrv;
            cfg.cloudinary = prevCl;
        }
    });

    console.log(`\n=== Results: ${passed} passed, ${failed} failed ===\n`);
    server.close();
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
    process.exit(failed > 0 ? 1 : 0);
}

main().catch(err => {
    console.error("Test harness fatal error:", err);
    process.exit(1);
});
