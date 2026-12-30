const express = require("express");
const { WhatsAppEnquiry, Product } = require("../models");
const { requireAdmin, requireStaffOrAdmin, optionalAuth } = require("../middleware/auth");
const { publicFormLimiter } = require("../middleware/rateLimit");
const { getSettings, invalidateSettingsCache } = require("../services/settingsService");
const { getCloudConfig, isCloudApiConfigured, verifyWebhookSignature } = require("../services/whatsappCloudService");
const { logAudit } = require("../services/auditService");
const { sanitizeString, isSafeImageUrl } = require("../utils/validators");
const { isValidObjectId } = require("../utils/format");

const router = express.Router();

function buildWaLink(number, text) {
    const clean = String(number || "918838632600").replace(/\D/g, "") || "918838632600";
    return `https://wa.me/${clean}?text=${encodeURIComponent(String(text || ""))}`;
}

// ==================== PUBLIC WHATSAPP ENDPOINTS ====================

// POST /api/whatsapp/enquiries — store enquiry in MongoDB & return formatted wa.me URL
// IMPORTANT: Click-to-chat does NOT automatically send or confirm orders/payments!
router.post("/enquiries", optionalAuth, publicFormLimiter, async (req, res, next) => {
    try {
        const settings = await getSettings();
        const message = sanitizeString(req.body.message || "", 3000);
        if (!message || message.length < 3) {
            return res.status(400).json({ message: "Please enter your enquiry message." });
        }

        const enquiryType = WhatsAppEnquiry.ENQUIRY_TYPES.includes(req.body.enquiryType)
            ? req.body.enquiryType
            : "support";

        const sku = sanitizeString(req.body.sku || "", 100);
        let productDoc = null;
        if (sku) productDoc = await Product.findOne({ sku }).select("_id name sku").lean();

        const waNumber = (settings.whatsappNumber || "918838632600").replace(/\D/g, "") || "918838632600";
        const waUrl = buildWaLink(waNumber, message);

        const doc = await WhatsAppEnquiry.create({
            customerName: sanitizeString(req.body.customerName || req.user?.name || "Website Visitor", 100),
            phone: sanitizeString(req.body.phone || req.user?.phone || "", 24),
            enquiryType,
            product: productDoc?._id || null,
            sku: sku || "",
            productName: sanitizeString(req.body.productName || productDoc?.name || "", 180),
            quantity: Math.max(1, Math.min(999, Math.floor(Number(req.body.quantity) || 1))),
            orderNumber: sanitizeString(req.body.orderNumber || "", 40),
            message,
            sourcePage: sanitizeString(req.body.sourcePage || "/", 300),
            waUrl,
            status: "New"
        });

        res.status(201).json({
            id: doc._id,
            waUrl,
            message: "Enquiry logged. Opening WhatsApp to connect with FRIENDZ GIFT SHOP."
        });
    } catch (err) { next(err); }
});

// Optional WhatsApp Business Cloud API Webhook verification (GET)
router.get("/webhook", (req, res) => {
    const cfg = getCloudConfig();
    const mode = req.query["hub.mode"];
    const token = req.query["hub.verify_token"];
    const challenge = req.query["hub.challenge"];

    if (!cfg.verifyToken) {
        return res.status(503).send("WhatsApp Business Cloud API verify token not configured.");
    }
    if (mode === "subscribe" && token === cfg.verifyToken) {
        return res.status(200).send(String(challenge || ""));
    }
    return res.sendStatus(403);
});

// Optional WhatsApp Business Cloud API Webhook receiver (POST)
router.post("/webhook", (req, res) => {
    const sig = req.headers["x-hub-signature-256"];
    if (!verifyWebhookSignature(req.rawBody || "", sig)) {
        return res.status(401).json({ message: "Invalid WhatsApp webhook signature." });
    }
    // Event received & verified — safe acknowledgment
    res.sendStatus(200);
});

// ==================== ADMIN WHATSAPP & IMAGE AUDIT ROUTES ====================

const adminWaRouter = express.Router();
adminWaRouter.use(requireStaffOrAdmin);

// List WhatsApp enquiries
adminWaRouter.get("/enquiries", async (req, res, next) => {
    try {
        const filter = {};
        if (req.query.status && WhatsAppEnquiry.ENQUIRY_STATUSES.includes(req.query.status)) {
            filter.status = req.query.status;
        }
        if (req.query.type && WhatsAppEnquiry.ENQUIRY_TYPES.includes(req.query.type)) {
            filter.enquiryType = req.query.type;
        }
        const [items, counts] = await Promise.all([
            WhatsAppEnquiry.find(filter).sort({ createdAt: -1 }).limit(300).lean(),
            WhatsAppEnquiry.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }])
        ]);
        const summary = Object.fromEntries(WhatsAppEnquiry.ENQUIRY_STATUSES.map(s => [s, 0]));
        counts.forEach(c => { summary[c._id] = c.count; });
        res.json({
            enquiries: items,
            summary,
            cloudApiConfigured: isCloudApiConfigured()
        });
    } catch (err) { next(err); }
});

adminWaRouter.put("/enquiries/:id", async (req, res, next) => {
    try {
        if (!isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid enquiry ID." });
        const doc = await WhatsAppEnquiry.findById(req.params.id);
        if (!doc) return res.status(404).json({ message: "Enquiry not found." });

        if (req.body.status && WhatsAppEnquiry.ENQUIRY_STATUSES.includes(req.body.status)) {
            doc.status = req.body.status;
        }
        if (req.body.adminNotes !== undefined) {
            doc.adminNotes = sanitizeString(req.body.adminNotes, 1500);
        }
        doc.updatedBy = req.user.email;
        await doc.save();
        await logAudit({ req, action: "whatsapp.enquiry_update", resourceType: "whatsapp_enquiry", resourceId: doc._id, summary: `Status -> ${doc.status}` });
        res.json(doc);
    } catch (err) { next(err); }
});

adminWaRouter.delete("/enquiries/:id", requireAdmin, async (req, res, next) => {
    try {
        await WhatsAppEnquiry.findByIdAndDelete(req.params.id);
        res.json({ message: "Enquiry deleted." });
    } catch (err) { next(err); }
});

// Update WhatsApp settings in StoreSetting
adminWaRouter.put("/settings", requireAdmin, async (req, res, next) => {
    try {
        const s = await getSettings(true);
        if (req.body.whatsappNumber !== undefined) {
            const cleaned = String(req.body.whatsappNumber).replace(/\D/g, "");
            if (cleaned && (cleaned.length < 10 || cleaned.length > 15)) {
                return res.status(400).json({ message: "Enter a valid international WhatsApp number (digits only, e.g. 918838632600)." });
            }
            s.whatsappNumber = cleaned;
        }
        if (req.body.whatsappConfig && typeof req.body.whatsappConfig === "object") {
            const wc = req.body.whatsappConfig;
            s.whatsappConfig = {
                enabled: wc.enabled !== false,
                displayNumber: sanitizeString(wc.displayNumber || s.whatsappConfig?.displayNumber || "+91 883 863 2600", 30),
                floatingEnabled: wc.floatingEnabled !== false,
                floatingTooltip: sanitizeString(wc.floatingTooltip || "Chat with FRIENDZ", 50),
                homepageCtaEnabled: wc.homepageCtaEnabled !== false,
                productOrderEnabled: wc.productOrderEnabled !== false,
                productAskEnabled: wc.productAskEnabled !== false,
                cartOrderEnabled: wc.cartOrderEnabled !== false,
                shareEnabled: wc.shareEnabled !== false,
                defaultGreeting: sanitizeString(wc.defaultGreeting || "Hello FRIENDZ GIFT SHOP!", 300),
                ctaTexts: {
                    homepage: sanitizeString(wc.ctaTexts?.homepage || "LET'S CHAT ON WHATSAPP", 60),
                    productOrder: sanitizeString(wc.ctaTexts?.productOrder || "Order via WhatsApp", 60),
                    productAsk: sanitizeString(wc.ctaTexts?.productAsk || "Ask About This Product", 60),
                    cartOrder: sanitizeString(wc.ctaTexts?.cartOrder || "ORDER VIA WHATSAPP", 60)
                }
            };
        }
        await s.save();
        invalidateSettingsCache();
        await logAudit({ req, action: "whatsapp.settings", resourceType: "settings", summary: "Updated WhatsApp settings" });
        res.json({ whatsappNumber: s.whatsappNumber, whatsappConfig: s.whatsappConfig, cloudApiConfigured: isCloudApiConfigured() });
    } catch (err) { next(err); }
});

// ==================== PRODUCT IMAGE AUDIT & GALLERY MANAGEMENT ====================

adminWaRouter.get("/image-audit", async (req, res, next) => {
    try {
        const products = await Product.find({}).sort({ name: 1 })
            .select("sku name brandName categoryName img images imageAlt imageStatus imageVerified quantity price").lean();

        const urlCounts = new Map();
        for (const p of products) {
            const primary = (p.images && p.images[0]) || p.img || "";
            if (primary) urlCounts.set(primary, (urlCounts.get(primary) || 0) + 1);
        }

        let uniqueCount = 0;
        let sharedCount = 0;
        let missingCount = 0;
        let needsVerificationCount = 0;

        const items = products.map(p => {
            const primary = (p.images && p.images[0]) || p.img || "";
            const isCategoryPlaceholder = primary.includes("/assets/images/categories/");
            const shareCount = primary ? (urlCounts.get(primary) || 1) : 0;
            let computedStatus = p.imageStatus || "category_placeholder";

            if (!primary) {
                computedStatus = "missing";
                missingCount++;
            } else if (p.imageStatus === "needs_verification" && !p.imageVerified) {
                computedStatus = "needs_verification";
                needsVerificationCount++;
            } else if (!isCategoryPlaceholder && shareCount === 1) {
                computedStatus = "unique";
                uniqueCount++;
            } else {
                computedStatus = isCategoryPlaceholder ? "category_placeholder" : "shared";
                sharedCount++;
            }

            return {
                sku: p.sku,
                name: p.name,
                brandName: p.brandName,
                categoryName: p.categoryName,
                img: primary,
                images: p.images || (primary ? [primary] : []),
                imageAlt: p.imageAlt || p.name,
                imageVerified: Boolean(p.imageVerified),
                computedStatus,
                shareCount
            };
        });

        res.json({
            summary: {
                totalProducts: products.length,
                uniqueImages: uniqueCount,
                sharedImages: sharedCount,
                missingImages: missingCount,
                needsVerification: needsVerificationCount
            },
            products: items
        });
    } catch (err) { next(err); }
});

// Update product gallery: reorder, pick main image, remove/replace, set alt text & verified flag
adminWaRouter.put("/products/:sku/images", async (req, res, next) => {
    try {
        const sku = sanitizeString(req.params.sku, 100);
        const product = await Product.findOne({ sku });
        if (!product) return res.status(404).json({ message: "Product not found." });

        if (Array.isArray(req.body.images)) {
            const clean = req.body.images.filter(u => typeof u === "string" && isSafeImageUrl(u) && u.trim()).map(u => u.trim()).slice(0, 10);
            product.images = clean;
            product.img = clean[0] || "";
        }
        if (req.body.mainImage && isSafeImageUrl(req.body.mainImage)) {
            const main = sanitizeString(req.body.mainImage, 500);
            const rest = (product.images || []).filter(u => u !== main);
            product.images = [main, ...rest].slice(0, 10);
            product.img = main;
        }
        if (req.body.imageAlt !== undefined) {
            product.imageAlt = sanitizeString(req.body.imageAlt, 200);
        }
        if (req.body.imageVerified !== undefined) {
            product.imageVerified = Boolean(req.body.imageVerified);
        }
        // Auto-classify status
        const primary = product.images[0] || product.img || "";
        if (!primary) product.imageStatus = "missing";
        else if (req.body.imageStatus && ["unique", "category_placeholder", "needs_verification", "missing"].includes(req.body.imageStatus)) {
            product.imageStatus = req.body.imageStatus;
        } else if (
            primary.includes("/assets/images/products/") ||
            primary.includes("/uploads/products/") ||
            primary.includes("/products/") && /^https:\/\/res\.cloudinary\.com\//.test(primary)
        ) {
            product.imageStatus = "unique";
        } else {
            product.imageStatus = "category_placeholder";
        }

        await product.save();
        await logAudit({ req, action: "product.images_update", resourceType: "product", resourceId: sku, summary: `Updated gallery (${product.images.length} image(s), status=${product.imageStatus})` });
        res.json({ sku: product.sku, img: product.img, images: product.images, imageAlt: product.imageAlt, imageStatus: product.imageStatus, imageVerified: product.imageVerified });
    } catch (err) { next(err); }
});

module.exports = { publicWaRouter: router, adminWaRouter };
