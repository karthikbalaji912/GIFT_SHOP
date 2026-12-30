const express = require("express");
const { SiteContent, GiftCollection, Campaign, Product, BackInStockAlert } = require("../models");
const { optionalAuth, requireAdmin, requireStaffOrAdmin } = require("../middleware/auth");
const { publicFormLimiter } = require("../middleware/rateLimit");
const { logAudit } = require("../services/auditService");
const { escapeRegex } = require("../utils/escape");
const { slugify } = require("../utils/format");
const { sanitizeString, isValidEmail, isSafeImageUrl } = require("../utils/validators");

const router = express.Router();

// Helper: resolve real DB products belonging to a GiftCollection
async function resolveCollectionProducts(col, limit = 16) {
    const or = [];
    if (col.productSkus?.length) or.push({ sku: { $in: col.productSkus } });
    if (col.categorySlugs?.length) or.push({ categorySlug: { $in: col.categorySlugs } });
    if (col.recipients?.length) or.push({ recipients: { $in: col.recipients } });
    if (col.occasions?.length) or.push({ occasions: { $in: col.occasions } });
    if (col.searchKeywords?.length) {
        const kwRegex = col.searchKeywords.map(k => escapeRegex(k)).join("|");
        or.push({ name: new RegExp(kwRegex, "i") });
    }
    if (or.length === 0) return [];
    const proj = "-cost_price -sales -lowStockAlertSent -outOfStockAlertSent -__v";
    const items = await Product.find({ isVisible: { $ne: false }, $or: or })
        .select(proj)
        .sort({ isBestseller: -1, isFeatured: -1, soldCount: -1, name: 1 })
        .limit(limit)
        .lean();
    return items.map(p => ({
        ...p,
        discountPercent: p.mrp > p.price && p.price > 0 ? Math.round(((p.mrp - p.price) / p.mrp) * 100) : 0,
        inStock: p.variants?.length ? p.variants.some(v => v.quantity > 0) : p.quantity > 0
    }));
}

async function getOrCreateSiteContent() {
    let doc = await SiteContent.findOne({ key: "default" });
    if (!doc) doc = await SiteContent.create({ key: "default" });
    return doc;
}

// ==================== PUBLIC BRAND ROUTES ====================

// GET /api/brand/content — supports ?preview=1 ONLY for admin/staff!
router.get("/content", optionalAuth, async (req, res, next) => {
    try {
        const doc = await getOrCreateSiteContent();
        const isStaff = req.user && ["admin", "staff"].includes(req.user.role);
        const isPreview = req.query.preview === "1" && isStaff && doc.draft;
        const raw = isPreview ? { ...doc.toObject(), ...doc.draft, _isPreview: true } : doc.toObject();
        delete raw.draft;
        res.json(raw);
    } catch (err) { next(err); }
});

// GET /api/brand/collections — all active GiftCollections with real product counts
router.get("/collections", async (req, res, next) => {
    try {
        const cols = await GiftCollection.find({ isActive: true }).sort({ sortOrder: 1, name: 1 }).lean();
        const out = await Promise.all(cols.map(async c => {
            const products = await resolveCollectionProducts(c, 200);
            return { ...c, productCount: products.length };
        }));
        res.json(out);
    } catch (err) { next(err); }
});

// GET /api/brand/collections/:slug
router.get("/collections/:slug", async (req, res, next) => {
    try {
        const col = await GiftCollection.findOne({ slug: sanitizeString(req.params.slug, 80).toLowerCase(), isActive: true }).lean();
        if (!col) return res.status(404).json({ message: "Collection not found." });
        const products = await resolveCollectionProducts(col, 200);
        res.json({ collection: col, products });
    } catch (err) { next(err); }
});

// GET /api/brand/campaigns — auto-excludes expired or future campaigns!
router.get("/campaigns", async (req, res, next) => {
    try {
        const now = new Date();
        const active = await Campaign.find({
            isActive: true,
            startDate: { $lte: now },
            endDate: { $gte: now }
        }).sort({ startDate: -1 }).limit(6).lean();

        const proj = "-cost_price -sales -lowStockAlertSent -outOfStockAlertSent -__v";
        const enriched = await Promise.all(active.map(async camp => {
            const products = camp.featuredProductSkus?.length
                ? await Product.find({ sku: { $in: camp.featuredProductSkus }, isVisible: { $ne: false } }).select(proj).limit(4).lean()
                : [];
            return { ...camp, featuredProducts: products };
        }));
        res.json(enriched);
    } catch (err) { next(err); }
});

// GET /api/brand/gift-finder — REAL database filtering by recipient, occasion, budget & style!
router.get("/gift-finder", async (req, res, next) => {
    try {
        const recipient = sanitizeString(req.query.recipient || "", 40).toLowerCase();
        const occasion = sanitizeString(req.query.occasion || "", 40).toLowerCase();
        const budget = sanitizeString(req.query.budget || "", 40).toLowerCase();
        const style = sanitizeString(req.query.style || "", 40).toLowerCase();

        const filter = { isVisible: { $ne: false }, quantity: { $gt: 0 } };
        const andClauses = [];

        if (recipient && recipient !== "any") {
            andClauses.push({ recipients: recipient });
        }
        if (occasion && occasion !== "any") {
            andClauses.push({ occasions: occasion });
        }
        if (style && style !== "any") {
            andClauses.push({
                $or: [
                    { giftStyle: new RegExp(`^${escapeRegex(style)}$`, "i") },
                    { categorySlug: new RegExp(escapeRegex(style), "i") }
                ]
            });
        }
        if (budget && budget !== "any") {
            if (budget === "under-50") filter.price = { $lte: 50 };
            else if (budget === "under-100") filter.price = { $lte: 100 };
            else if (budget === "50-150") filter.price = { $gte: 50, $lte: 150 };
            else if (budget === "100-300") filter.price = { $gte: 100, $lte: 300 };
            else if (budget === "above-150") filter.price = { $gte: 150 };
        }
        if (andClauses.length) filter.$and = andClauses;

        const proj = "-cost_price -sales -lowStockAlertSent -outOfStockAlertSent -__v";
        let products = await Product.find(filter).select(proj).sort({ isFeatured: -1, isBestseller: -1, soldCount: -1 }).limit(8).lean();

        let fallbackUsed = false;
        // If super-narrow combo has 0 exact hits, relax occasion/style while strictly preserving budget!
        if (products.length === 0 && andClauses.length > 1) {
            const relaxedFilter = { isVisible: { $ne: false }, quantity: { $gt: 0 } };
            if (filter.price) relaxedFilter.price = filter.price;
            if (recipient && recipient !== "any") relaxedFilter.recipients = recipient;
            products = await Product.find(relaxedFilter).select(proj).sort({ isBestseller: -1, soldCount: -1 }).limit(8).lean();
            fallbackUsed = true;
        }

        res.json({
            products: products.map(p => ({
                ...p,
                discountPercent: p.mrp > p.price && p.price > 0 ? Math.round(((p.mrp - p.price) / p.mrp) * 100) : 0,
                inStock: p.quantity > 0
            })),
            exactMatch: !fallbackUsed,
            criteria: { recipient, occasion, budget, style }
        });
    } catch (err) { next(err); }
});

// POST /api/brand/back-in-stock — customer alert subscription for out-of-stock products
router.post("/back-in-stock", publicFormLimiter, async (req, res, next) => {
    try {
        const sku = sanitizeString(req.body.sku || "", 100);
        const email = sanitizeString(req.body.email || "", 160).toLowerCase();
        const phone = sanitizeString(req.body.phone || "", 20);
        if (!sku) return res.status(400).json({ message: "Product SKU is required." });
        if (!email && !phone) return res.status(400).json({ message: "Provide an email or phone number to be notified." });
        if (email && !isValidEmail(email)) return res.status(400).json({ message: "Enter a valid email address." });

        const product = await Product.findOne({ sku });
        if (!product) return res.status(404).json({ message: "Product not found." });

        await BackInStockAlert.findOneAndUpdate(
            { sku, email: email || "", phone: phone || "", notified: false },
            { $setOnInsert: { product: product._id, sku, email, phone } },
            { upsert: true }
        );
        res.status(201).json({ message: `You're on the list! We'll notify you when "${product.name}" is restocked.` });
    } catch (err) { next(err); }
});

// ==================== ADMIN BRAND & HOMEPAGE CMS ROUTES ====================

const adminBrandRouter = express.Router();
adminBrandRouter.use(requireStaffOrAdmin);

adminBrandRouter.get("/content", async (req, res, next) => {
    try { res.json(await getOrCreateSiteContent()); } catch (err) { next(err); }
});

function sanitizeSiteContentPatch(body) {
    const patch = {};
    if (body.brandName !== undefined) patch.brandName = sanitizeString(body.brandName, 100);
    if (body.tagline !== undefined) patch.tagline = sanitizeString(body.tagline, 160);
    if (Array.isArray(body.announcements)) patch.announcements = body.announcements.map(a => sanitizeString(a, 180)).filter(Boolean).slice(0, 8);
    if (body.hero && typeof body.hero === "object") {
        patch.hero = {
            eyebrow: sanitizeString(body.hero.eyebrow || "", 80),
            heading: sanitizeString(body.hero.heading || "", 160),
            subheading: sanitizeString(body.hero.subheading || "", 400),
            primaryCtaText: sanitizeString(body.hero.primaryCtaText || "", 50),
            primaryCtaLink: sanitizeString(body.hero.primaryCtaLink || "", 200),
            secondaryCtaText: sanitizeString(body.hero.secondaryCtaText || "", 50),
            secondaryCtaLink: sanitizeString(body.hero.secondaryCtaLink || "", 200),
            images: Array.isArray(body.hero.images) ? body.hero.images.filter(isSafeImageUrl).slice(0, 6) : []
        };
    }
    if (body.story && typeof body.story === "object") {
        patch.story = {
            eyebrow: sanitizeString(body.story.eyebrow || "", 80),
            heading: sanitizeString(body.story.heading || "", 160),
            paragraphs: Array.isArray(body.story.paragraphs) ? body.story.paragraphs.map(p => sanitizeString(p, 800)).filter(Boolean).slice(0, 5) : [],
            image: isSafeImageUrl(body.story.image) ? sanitizeString(body.story.image || "", 400) : "",
            ctaText: sanitizeString(body.story.ctaText || "", 50),
            ctaLink: sanitizeString(body.story.ctaLink || "", 200)
        };
    }
    if (body.socialGallery && typeof body.socialGallery === "object") {
        patch.socialGallery = {
            heading: sanitizeString(body.socialGallery.heading || "", 120),
            subtitle: sanitizeString(body.socialGallery.subtitle || "", 300),
            handle: sanitizeString(body.socialGallery.handle || "", 80),
            followUrl: sanitizeString(body.socialGallery.followUrl || "", 300),
            images: Array.isArray(body.socialGallery.images)
                ? body.socialGallery.images.filter(i => i && isSafeImageUrl(i.image)).slice(0, 12).map(i => ({
                    image: sanitizeString(i.image, 400),
                    caption: sanitizeString(i.caption || "", 160),
                    link: sanitizeString(i.link || "", 300)
                }))
                : []
        };
    }
    if (body.contactInfo && typeof body.contactInfo === "object") {
        patch.contactInfo = {
            businessHours: sanitizeString(body.contactInfo.businessHours || "", 200),
            googleMapsUrl: sanitizeString(body.contactInfo.googleMapsUrl || "", 400),
            instagramUrl: sanitizeString(body.contactInfo.instagramUrl || "", 300)
        };
    }
    if (body.giftWrapping && typeof body.giftWrapping === "object") {
        patch.giftWrapping = {
            enabled: Boolean(body.giftWrapping.enabled),
            fee: Math.max(0, Number(body.giftWrapping.fee) || 0),
            label: sanitizeString(body.giftWrapping.label || "Gift Wrapping with Ribbon", 80),
            description: sanitizeString(body.giftWrapping.description || "", 240)
        };
    }
    if (body.testimonialsVisible !== undefined) patch.testimonialsVisible = Boolean(body.testimonialsVisible);
    if (body.footerDescription !== undefined) patch.footerDescription = sanitizeString(body.footerDescription, 400);
    return patch;
}

// Save draft for live preview (/?preview=1)
adminBrandRouter.put("/content/draft", requireAdmin, async (req, res, next) => {
    try {
        const doc = await getOrCreateSiteContent();
        doc.draft = sanitizeSiteContentPatch(req.body);
        doc.hasUnpublishedChanges = true;
        doc.updatedBy = req.user.email;
        await doc.save();
        res.json({ message: "Draft saved! Use Preview to inspect before publishing.", content: doc });
    } catch (err) { next(err); }
});

// Publish changes live immediately (or publish saved draft)
adminBrandRouter.post("/content/publish", requireAdmin, async (req, res, next) => {
    try {
        const doc = await getOrCreateSiteContent();
        const patch = Object.keys(req.body || {}).length > 0 ? sanitizeSiteContentPatch(req.body) : (doc.draft || {});
        Object.assign(doc, patch);
        doc.draft = null;
        doc.hasUnpublishedChanges = false;
        doc.publishedAt = new Date();
        doc.updatedBy = req.user.email;
        await doc.save();
        await logAudit({ req, action: "brand.publish", resourceType: "site_content", summary: "Published homepage brand content" });
        res.json({ message: "Homepage brand content published live!", content: doc });
    } catch (err) { next(err); }
});

adminBrandRouter.post("/content/discard-draft", requireAdmin, async (req, res, next) => {
    try {
        const doc = await getOrCreateSiteContent();
        doc.draft = null; doc.hasUnpublishedChanges = false;
        await doc.save();
        res.json({ message: "Draft discarded.", content: doc });
    } catch (err) { next(err); }
});

// Admin Collections CRUD
adminBrandRouter.get("/collections", async (req, res, next) => {
    try { res.json(await GiftCollection.find({}).sort({ sortOrder: 1, name: 1 })); } catch (err) { next(err); }
});
adminBrandRouter.post("/collections", requireAdmin, async (req, res, next) => {
    try {
        const name = sanitizeString(req.body.name, 100);
        if (!name) return res.status(400).json({ message: "Collection name required." });
        const doc = await GiftCollection.create({
            name,
            slug: slugify(req.body.slug || name),
            description: sanitizeString(req.body.description || "", 300),
            image: isSafeImageUrl(req.body.image) ? sanitizeString(req.body.image || "", 400) : "/assets/images/categories/gift-items.webp",
            categorySlugs: Array.isArray(req.body.categorySlugs) ? req.body.categorySlugs : [],
            searchKeywords: Array.isArray(req.body.searchKeywords) ? req.body.searchKeywords : [],
            sortOrder: Number(req.body.sortOrder) || 0,
            isFeatured: Boolean(req.body.isFeatured),
            isActive: req.body.isActive !== false
        });
        res.status(201).json(doc);
    } catch (err) { next(err); }
});
adminBrandRouter.delete("/collections/:id", requireAdmin, async (req, res, next) => {
    try { await GiftCollection.findByIdAndDelete(req.params.id); res.json({ message: "Deleted." }); } catch (err) { next(err); }
});

// Admin Seasonal Campaigns CRUD
adminBrandRouter.get("/campaigns", async (req, res, next) => {
    try { res.json(await Campaign.find({}).sort({ startDate: -1 })); } catch (err) { next(err); }
});
adminBrandRouter.post("/campaigns", requireAdmin, async (req, res, next) => {
    try {
        const title = sanitizeString(req.body.title, 120);
        if (!title || !req.body.startDate || !req.body.endDate) {
            return res.status(400).json({ message: "Title, start date, and end date are required." });
        }
        const doc = await Campaign.create({
            title,
            subtitle: sanitizeString(req.body.subtitle || "", 200),
            description: sanitizeString(req.body.description || "", 600),
            occasion: sanitizeString(req.body.occasion || "Seasonal", 60),
            bannerImage: isSafeImageUrl(req.body.bannerImage) ? sanitizeString(req.body.bannerImage || "", 400) : "/assets/images/categories/gift-items.webp",
            ctaText: sanitizeString(req.body.ctaText || "Explore Campaign", 60),
            ctaLink: sanitizeString(req.body.ctaLink || "/shop.html", 200),
            startDate: new Date(req.body.startDate),
            endDate: new Date(req.body.endDate),
            isActive: req.body.isActive !== false
        });
        res.status(201).json(doc);
    } catch (err) { next(err); }
});
adminBrandRouter.delete("/campaigns/:id", requireAdmin, async (req, res, next) => {
    try { await Campaign.findByIdAndDelete(req.params.id); res.json({ message: "Deleted." }); } catch (err) { next(err); }
});

// Admin Back-in-Stock Alerts
adminBrandRouter.get("/back-in-stock", async (req, res, next) => {
    try { res.json(await BackInStockAlert.find({}).populate("product", "name quantity sku").sort({ createdAt: -1 }).limit(100)); } catch (err) { next(err); }
});

module.exports = { publicBrandRouter: router, adminBrandRouter };
