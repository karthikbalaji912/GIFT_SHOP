const express = require("express");
const { NewsletterSubscriber, ContactMessage, Coupon, Product, Category } = require("../models");
const { getSettings, getPublicSettings } = require("../services/settingsService");
const { publicFormLimiter } = require("../middleware/rateLimit");
const { isValidEmail, sanitizeString } = require("../utils/validators");
const config = require("../config/env");

const router = express.Router();

// GET /api/settings/public — safe public store config (zero secrets!)
router.get("/settings/public", async (req, res, next) => {
    try {
        const settings = await getSettings();
        res.json(getPublicSettings(settings));
    } catch (err) {
        next(err);
    }
});

// GET /api/coupons/active — public showcase of currently valid coupons
router.get("/coupons/active", async (req, res, next) => {
    try {
        const now = new Date();
        const coupons = await Coupon.find({
            isActive: true,
            $or: [{ startDate: null }, { startDate: { $lte: now } }],
            $and: [{ $or: [{ expiryDate: null }, { expiryDate: { $gte: now } }] }]
        }).select("code description type value minOrderValue maxDiscount expiryDate").limit(8).lean();
        res.json(coupons);
    } catch (err) {
        next(err);
    }
});

// POST /api/newsletter
router.post("/newsletter", publicFormLimiter, async (req, res, next) => {
    try {
        const email = sanitizeString(req.body.email, 160).toLowerCase();
        if (!isValidEmail(email)) return res.status(400).json({ message: "Please enter a valid email address." });
        await NewsletterSubscriber.findOneAndUpdate(
            { email },
            { $set: { isActive: true, source: sanitizeString(req.body.source || "website", 40) } },
            { upsert: true, returnDocument: "after" }
        );
        res.status(201).json({ message: "Welcome! You're subscribed to FRIENDZ updates & offers." });
    } catch (err) {
        next(err);
    }
});

// POST /api/contact
router.post("/contact", publicFormLimiter, async (req, res, next) => {
    try {
        const name = sanitizeString(req.body.name, 100);
        const email = sanitizeString(req.body.email, 160).toLowerCase();
        const phone = sanitizeString(req.body.phone, 20);
        const subject = sanitizeString(req.body.subject || "General Inquiry", 150);
        const message = sanitizeString(req.body.message, 3000);

        if (!name || !isValidEmail(email) || !message || message.length < 10) {
            return res.status(400).json({ message: "Please enter your name, a valid email, and a message (10+ characters)." });
        }

        const doc = await ContactMessage.create({ name, email, phone, subject, message });
        res.status(201).json({ message: "Thank you for reaching out! We'll get back to you soon.", id: doc._id });
    } catch (err) {
        next(err);
    }
});

// SEO sitemap.xml
router.get("/seo/sitemap.xml", async (req, res, next) => {
    try {
        const base = config.appUrl;
        const [products, categories] = await Promise.all([
            Product.find({ isVisible: { $ne: false } }).select("slug sku updatedAt").lean(),
            Category.find({ isActive: true }).select("slug updatedAt").lean()
        ]);
        const staticPages = [
            "/", "/shop.html", "/cart.html", "/wishlist.html",
            "/track-order.html", "/contact.html", "/faq.html", "/policies.html"
        ];
        const urls = [];
        for (const p of staticPages) {
            urls.push(`<url><loc>${base}${p}</loc><changefreq>weekly</changefreq></url>`);
        }
        for (const c of categories) {
            urls.push(`<url><loc>${base}/shop.html?category=${encodeURIComponent(c.slug)}</loc><changefreq>weekly</changefreq></url>`);
        }
        for (const prod of products) {
            const lastmod = prod.updatedAt ? new Date(prod.updatedAt).toISOString().slice(0, 10) : "";
            urls.push(`<url><loc>${base}/product.html?slug=${encodeURIComponent(prod.slug || prod.sku)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ""}<changefreq>weekly</changefreq></url>`);
        }
        const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>`;
        res.type("application/xml").send(xml);
    } catch (err) {
        next(err);
    }
});

module.exports = router;
