const express = require("express");
const { Product, Category, Brand, Review, Order } = require("../models");
const { optionalAuth, requireAuth } = require("../middleware/auth");
const { escapeRegex } = require("../utils/escape");
const { isValidObjectId } = require("../utils/format");
const { sanitizeString, isValidPincode } = require("../utils/validators");
const { getSettings } = require("../services/settingsService");

const router = express.Router();

// GET /api/catalog/categories — all active categories with live product count
router.get("/categories", async (req, res, next) => {
    try {
        const [categories, counts] = await Promise.all([
            Category.find({ isActive: true }).sort({ sortOrder: 1, name: 1 }).lean(),
            Product.aggregate([
                { $match: { isVisible: { $ne: false } } },
                { $group: { _id: "$categorySlug", count: { $sum: 1 } } }
            ])
        ]);
        const countMap = new Map(counts.map(c => [c._id, c.count]));
        const enriched = categories.map(c => ({
            ...c,
            productCount: countMap.get(c.slug) || 0
        }));
        res.json(enriched);
    } catch (err) {
        next(err);
    }
});

// GET /api/catalog/brands
router.get("/brands", async (req, res, next) => {
    try {
        const [brands, counts] = await Promise.all([
            Brand.find({ isActive: true }).sort({ name: 1 }).lean(),
            Product.aggregate([
                { $match: { isVisible: { $ne: false } } },
                { $group: { _id: "$brandName", count: { $sum: 1 } } }
            ])
        ]);
        const countMap = new Map(counts.map(c => [c._id, c.count]));
        res.json(brands.map(b => ({ ...b, productCount: countMap.get(b.name) || 0 })));
    } catch (err) {
        next(err);
    }
});

// Typo-tolerant token fuzzy matcher helper for search fallback
function buildFuzzyRegex(q) {
    const cleaned = sanitizeString(q, 80);
    if (!cleaned) return null;
    const escaped = escapeRegex(cleaned);
    return new RegExp(escaped, "i");
}

function buildTypoPatterns(word) {
    if (word.length < 4) return [];
    const patterns = [];
    for (let i = 1; i < Math.min(word.length, 6); i++) {
        patterns.push(`${escapeRegex(word.slice(0, i))}.${escapeRegex(word.slice(i + 1))}`);
    }
    return patterns;
}

// GET /api/catalog/products — filterable, sortable, paginated catalog
router.get("/products", async (req, res, next) => {
    try {
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(60, Math.max(1, parseInt(req.query.limit, 10) || 16));
        const filter = { isVisible: { $ne: false } };

        const q = sanitizeString(req.query.q || req.query.search || "", 100);
        if (q) {
            const rx = buildFuzzyRegex(q);
            const orClauses = [
                { name: rx },
                { sku: rx },
                { brandName: rx },
                { categoryName: rx },
                { tags: rx },
                { description: rx }
            ];
            const firstWord = q.split(/\s+/)[0];
            const typoPatterns = buildTypoPatterns(firstWord);
            if (typoPatterns.length > 0) {
                orClauses.push({ name: new RegExp(typoPatterns.slice(0, 4).join("|"), "i") });
            }
            filter.$or = orClauses;
        }

        if (req.query.category) {
            const cats = String(req.query.category).split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
            if (cats.length > 0) filter.categorySlug = { $in: cats };
        }
        if (req.query.brand) {
            const brands = String(req.query.brand).split(",").map(s => s.trim()).filter(Boolean);
            if (brands.length > 0) filter.brandName = { $in: brands.map(b => new RegExp(`^${escapeRegex(b)}$`, "i")) };
        }
        if (req.query.minPrice !== undefined && req.query.minPrice !== "") {
            const minP = Number(req.query.minPrice);
            if (Number.isFinite(minP) && minP >= 0) filter.price = { ...filter.price, $gte: minP };
        }
        if (req.query.maxPrice !== undefined && req.query.maxPrice !== "") {
            const maxP = Number(req.query.maxPrice);
            if (Number.isFinite(maxP) && maxP >= 0) filter.price = { ...filter.price, $lte: maxP };
        }
        if (req.query.inStock === "true" || req.query.availability === "in_stock") {
            filter.$and = (filter.$and || []).concat([{
                $or: [
                    { quantity: { $gt: 0 } },
                    { "variants.quantity": { $gt: 0 } }
                ]
            }]);
        }
        if (req.query.featured === "true") filter.isFeatured = true;
        if (req.query.bestseller === "true") filter.isBestseller = true;
        if (req.query.newArrival === "true") filter.isNewArrival = true;
        if (req.query.onSale === "true") {
            filter.$expr = { $gt: ["$mrp", "$price"] };
        }
        if (req.query.minRating) {
            const minR = Number(req.query.minRating);
            if (Number.isFinite(minR) && minR > 0) filter.ratingAvg = { $gte: minR };
        }

        const sortMap = {
            recommended: { isFeatured: -1, isBestseller: -1, soldCount: -1, name: 1 },
            price_asc: { price: 1, name: 1 },
            price_desc: { price: -1, name: 1 },
            newest: { createdAt: -1 },
            bestselling: { soldCount: -1, isBestseller: -1, name: 1 },
            rating: { ratingAvg: -1, ratingCount: -1, name: 1 }
        };
        const sort = sortMap[req.query.sort] || sortMap.recommended;

        // Public projection NEVER exposes cost_price or raw sales history!
        const publicProjection = "-cost_price -sales -lowStockAlertSent -outOfStockAlertSent -__v";

        const [items, total, priceRangeAgg] = await Promise.all([
            Product.find(filter).select(publicProjection).sort(sort).skip((page - 1) * limit).limit(limit).lean(),
            Product.countDocuments(filter),
            Product.aggregate([
                { $match: { isVisible: { $ne: false } } },
                { $group: { _id: null, min: { $min: "$price" }, max: { $max: "$price" } } }
            ])
        ]);

        // Filter discountPct post-query if requested
        let finalItems = items.map(p => ({
            ...p,
            discountPercent: p.mrp > p.price && p.price > 0 ? Math.round(((p.mrp - p.price) / p.mrp) * 100) : 0,
            inStock: p.variants?.length ? p.variants.some(v => v.quantity > 0) : p.quantity > 0,
            totalStock: p.variants?.length ? p.variants.reduce((s, v) => s + (v.quantity || 0), 0) : p.quantity
        }));

        if (req.query.minDiscount) {
            const minD = Number(req.query.minDiscount);
            if (Number.isFinite(minD) && minD > 0) {
                finalItems = finalItems.filter(p => p.discountPercent >= minD);
            }
        }

        res.json({
            products: finalItems,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.max(1, Math.ceil(total / limit))
            },
            priceBounds: priceRangeAgg[0] || { min: 0, max: 500 }
        });
    } catch (err) {
        next(err);
    }
});

// GET /api/catalog/search-suggestions?q=...
router.get("/search-suggestions", async (req, res, next) => {
    try {
        const q = sanitizeString(req.query.q || "", 80);
        if (!q || q.length < 1) {
            const popular = await Product.find({ isVisible: { $ne: false } })
                .select("name slug sku price img images categoryName")
                .sort({ isBestseller: -1, soldCount: -1 })
                .limit(6).lean();
            return res.json({ products: popular, categories: [] });
        }
        const rx = buildFuzzyRegex(q);
        const orClauses = [{ name: rx }, { sku: rx }, { brandName: rx }, { categoryName: rx }, { tags: rx }];
        const typo = buildTypoPatterns(q.split(/\s+/)[0]);
        if (typo.length > 0) orClauses.push({ name: new RegExp(typo.slice(0, 4).join("|"), "i") });

        const [products, categories] = await Promise.all([
            Product.find({ isVisible: { $ne: false }, $or: orClauses })
                .select("name slug sku price mrp img images categoryName brandName quantity")
                .limit(8).lean(),
            Category.find({ isActive: true, name: rx })
                .select("name slug image")
                .limit(4).lean()
        ]);
        res.json({ products, categories });
    } catch (err) {
        next(err);
    }
});

// GET /api/catalog/products/:slugOrSku — single product details + related + FBT + reviews
router.get("/products/:slugOrSku", async (req, res, next) => {
    try {
        const key = sanitizeString(req.params.slugOrSku, 180);
        const query = isValidObjectId(key)
            ? { _id: key, isVisible: { $ne: false } }
            : { $or: [{ slug: key.toLowerCase() }, { sku: key }], isVisible: { $ne: false } };

        const product = await Product.findOne(query)
            .select("-cost_price -sales -lowStockAlertSent -outOfStockAlertSent -__v")
            .lean();

        if (!product) return res.status(404).json({ message: "Product not found." });

        const [related, fbt, reviews] = await Promise.all([
            Product.find({
                _id: { $ne: product._id },
                categorySlug: product.categorySlug,
                isVisible: { $ne: false }
            })
                .select("-cost_price -sales -lowStockAlertSent -outOfStockAlertSent -__v")
                .sort({ isBestseller: -1, soldCount: -1 })
                .limit(4).lean(),
            Product.find({
                _id: { $ne: product._id },
                categorySlug: { $ne: product.categorySlug },
                price: { $lte: Math.max(100, product.price * 2) },
                quantity: { $gt: 0 },
                isVisible: { $ne: false }
            })
                .select("name slug sku price mrp img images categoryName quantity brandName")
                .sort({ isBestseller: -1, soldCount: -1 })
                .limit(3).lean(),
            Review.find({ product: product._id, status: "approved" })
                .sort({ createdAt: -1 })
                .limit(30).lean()
        ]);

        const safeProduct = {
            ...product,
            discountPercent: product.mrp > product.price && product.price > 0 ? Math.round(((product.mrp - product.price) / product.mrp) * 100) : 0,
            inStock: product.variants?.length ? product.variants.some(v => v.quantity > 0) : product.quantity > 0,
            totalStock: product.variants?.length ? product.variants.reduce((s, v) => s + (v.quantity || 0), 0) : product.quantity
        };

        res.json({
            product: safeProduct,
            related: related.map(r => ({
                ...r,
                discountPercent: r.mrp > r.price && r.price > 0 ? Math.round(((r.mrp - r.price) / r.mrp) * 100) : 0,
                inStock: r.quantity > 0
            })),
            frequentlyBoughtTogether: fbt,
            reviews
        });
    } catch (err) {
        next(err);
    }
});

// POST /api/catalog/products/:id/reviews
router.post("/products/:id/reviews", requireAuth, async (req, res, next) => {
    try {
        if (!isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid product ID." });
        const product = await Product.findById(req.params.id);
        if (!product) return res.status(404).json({ message: "Product not found." });

        const rating = Math.round(Number(req.body.rating));
        const title = sanitizeString(req.body.title, 120);
        const comment = sanitizeString(req.body.comment, 1500);
        if (!rating || rating < 1 || rating > 5) return res.status(400).json({ message: "Rating must be between 1 and 5." });
        if (!comment || comment.length < 5) return res.status(400).json({ message: "Please write a short review (at least 5 characters)." });

        const hasPurchased = await Order.exists({
            user: req.user._id,
            "items.product": product._id,
            status: { $nin: ["Cancelled", "Refunded"] }
        });

        const existing = await Review.findOne({ product: product._id, user: req.user._id });
        let review;
        if (existing) {
            existing.rating = rating;
            existing.title = title;
            existing.comment = comment;
            existing.status = "pending";
            existing.isVerifiedPurchase = Boolean(hasPurchased);
            review = await existing.save();
        } else {
            review = await Review.create({
                product: product._id,
                user: req.user._id,
                authorName: req.user.name,
                rating,
                title,
                comment,
                isVerifiedPurchase: Boolean(hasPurchased),
                status: "pending"
            });
        }

        res.status(201).json({
            message: "Thank you! Your review has been submitted for moderation.",
            review
        });
    } catch (err) {
        next(err);
    }
});

// GET /api/catalog/pincode-check?pincode=600001
router.get("/pincode-check", async (req, res, next) => {
    try {
        const pin = sanitizeString(req.query.pincode || "", 10);
        if (!isValidPincode(pin)) {
            return res.status(400).json({ serviceable: false, message: "Please enter a valid 6-digit Indian PIN code." });
        }
        const settings = await getSettings();
        const allowed = settings.allowAllPincodes ||
            (settings.serviceablePincodes || []).includes(pin);
        if (!allowed) {
            return res.json({
                serviceable: false,
                pincode: pin,
                message: `Delivery to ${pin} is not enabled yet. Store pickup may be available.`
            });
        }
        res.json({
            serviceable: true,
            pincode: pin,
            standardEstimate: settings.deliveryEstimateStandard,
            expressEstimate: settings.deliveryEstimateExpress,
            codAvailable: settings.codEnabled,
            freeShippingThreshold: settings.freeShippingThreshold,
            message: `Delivery available to ${pin} (${settings.deliveryEstimateStandard}).`
        });
    } catch (err) {
        next(err);
    }
});

// GET /api/catalog/homepage — single efficient payload for homepage sections
router.get("/homepage", optionalAuth, async (req, res, next) => {
    try {
        const proj = "-cost_price -sales -lowStockAlertSent -outOfStockAlertSent -__v";
        const [categories, featured, bestsellers, newArrivals, combos, settings, topReviews] = await Promise.all([
            Category.find({ isActive: true }).sort({ sortOrder: 1, name: 1 }).lean(),
            Product.find({ isVisible: { $ne: false }, isFeatured: true }).select(proj).sort({ soldCount: -1 }).limit(8).lean(),
            Product.find({ isVisible: { $ne: false }, isBestseller: true }).select(proj).sort({ soldCount: -1 }).limit(8).lean(),
            Product.find({ isVisible: { $ne: false } }).select(proj).sort({ createdAt: -1 }).limit(8).lean(),
            Product.find({ isVisible: { $ne: false }, categorySlug: { $in: ["gift-items", "stationery-combos"] } }).select(proj).limit(4).lean(),
            getSettings(),
            Review.find({ status: "approved", rating: { $gte: 4 } }).sort({ createdAt: -1 }).limit(6).lean()
        ]);

        const counts = await Product.aggregate([
            { $match: { isVisible: { $ne: false } } },
            { $group: { _id: "$categorySlug", count: { $sum: 1 } } }
        ]);
        const cMap = new Map(counts.map(c => [c._id, c.count]));
        const decorate = list => list.map(p => ({
            ...p,
            discountPercent: p.mrp > p.price && p.price > 0 ? Math.round(((p.mrp - p.price) / p.mrp) * 100) : 0,
            inStock: p.variants?.length ? p.variants.some(v => v.quantity > 0) : p.quantity > 0
        }));

        res.json({
            categories: categories.map(c => ({ ...c, productCount: cMap.get(c.slug) || 0 })),
            featured: decorate(featured),
            bestsellers: decorate(bestsellers),
            newArrivals: decorate(newArrivals),
            combos: decorate(combos),
            reviews: topReviews,
            announcement: {
                text: settings.announcementText,
                link: settings.announcementLink
            }
        });
    } catch (err) {
        next(err);
    }
});

module.exports = router;
