const express = require("express");
const {
    Product, Category, Brand, Order, User, Coupon, Review,
    InventoryMovement, Expense, ReturnRequest, NewsletterSubscriber,
    ContactMessage, NotificationLog, AuditLog, Payment, DailyReport
} = require("../models");
const { requireAdmin, requireStaffOrAdmin } = require("../middleware/auth");
const { uploadProductImages, uploadCategoryImage, csvUpload } = require("../middleware/upload");
const { saveUploadedImage, getStorageStatus } = require("../services/storageService");
const { getDashboardAnalytics, buildDailyClosingSnapshot } = require("../services/reportService");
const { adjustProductStock, restoreInventoryForOrder, deductInventoryForOrder } = require("../services/inventoryService");
const { getSettings, invalidateSettingsCache } = require("../services/settingsService");
const { sendTelegramMessage, sendDailySalesSummary, sendOrderCancelledAlert, isConfigured: isTelegramConfigured } = require("../services/telegramService");
const { isRazorpayConfigured } = require("../services/paymentService");
const { logAudit } = require("../services/auditService");
const { slugify, getISTDateString, isValidObjectId } = require("../utils/format");
const { csvCell, escapeRegex, escapeHtml } = require("../utils/escape");
const { sanitizeString, isSafeImageUrl } = require("../utils/validators");
const config = require("../config/env");

const router = express.Router();

// Protect every route in /api/admin/*
router.use(requireStaffOrAdmin);

// ==================== DASHBOARD & ANALYTICS ====================
router.get("/dashboard", async (req, res, next) => {
    try {
        const data = await getDashboardAnalytics({
            range: sanitizeString(req.query.range || "30d", 20),
            from: sanitizeString(req.query.from || "", 12),
            to: sanitizeString(req.query.to || "", 12)
        });
        res.json(data);
    } catch (err) {
        next(err);
    }
});

// ==================== PRODUCTS MANAGEMENT ====================
router.get("/products", async (req, res, next) => {
    try {
        const q = sanitizeString(req.query.q || "", 100);
        const filter = {};
        if (q) {
            const rx = new RegExp(escapeRegex(q), "i");
            filter.$or = [{ name: rx }, { sku: rx }, { brandName: rx }, { categoryName: rx }];
        }
        if (req.query.category) filter.categorySlug = sanitizeString(req.query.category, 80);
        if (req.query.stock === "low") {
            filter.$expr = { $and: [{ $gt: ["$quantity", 0] }, { $lte: ["$quantity", "$reorder_threshold"] }] };
        } else if (req.query.stock === "out") {
            filter.quantity = { $lte: 0 };
        }
        const products = await Product.find(filter).sort({ name: 1 });
        res.json(products);
    } catch (err) {
        next(err);
    }
});

router.post("/products", async (req, res, next) => {
    try {
        const name = sanitizeString(req.body.name, 180);
        const sku = sanitizeString(req.body.sku || "", 100) || `SKU-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
        if (!name) return res.status(400).json({ message: "Product name is required." });

        const price = Math.max(0, Number(req.body.price) || 0);
        const mrp = Math.max(price, Number(req.body.mrp) || price);
        const cost_price = Math.max(0, Number(req.body.cost_price) || 0);
        const quantity = Math.max(0, Math.floor(Number(req.body.quantity) || 0));
        const reorder_threshold = Math.max(0, Math.floor(Number(req.body.reorder_threshold) ?? 5));

        const categorySlug = sanitizeString(req.body.categorySlug || "other-products", 80);
        const catDoc = await Category.findOne({ slug: categorySlug });
        const brandName = sanitizeString(req.body.brandName || "FRIENDZ", 80);
        let brandDoc = await Brand.findOne({ name: new RegExp(`^${escapeRegex(brandName)}$`, "i") });
        if (!brandDoc && brandName) {
            brandDoc = await Brand.create({ name: brandName, slug: slugify(brandName) || `brand-${Date.now()}` }).catch(() => null);
        }

        const images = Array.isArray(req.body.images)
            ? req.body.images.filter(u => isSafeImageUrl(u)).slice(0, 8)
            : [];
        const img = sanitizeString(req.body.img || images[0] || catDoc?.image || "", 500);
        if (!isSafeImageUrl(img)) return res.status(400).json({ message: "Invalid image URL." });
        if (img && !images.includes(img)) images.unshift(img);

        const baseSlug = slugify(name) || slugify(sku);
        const existsSlug = await Product.exists({ slug: baseSlug });
        const slug = existsSlug ? `${baseSlug}-${Date.now().toString(36).slice(-4)}` : baseSlug;

        const variants = Array.isArray(req.body.variants) ? req.body.variants.map(v => ({
            sku: sanitizeString(v.sku || `${sku}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`, 80),
            label: sanitizeString(v.label, 80),
            color: sanitizeString(v.color || "", 40),
            size: sanitizeString(v.size || "", 40),
            packSize: sanitizeString(v.packSize || "", 40),
            price: Math.max(0, Number(v.price) || price),
            mrp: Math.max(0, Number(v.mrp) || mrp),
            cost_price: Math.max(0, Number(v.cost_price) || cost_price),
            quantity: Math.max(0, Math.floor(Number(v.quantity) || 0)),
            img: isSafeImageUrl(v.img) ? sanitizeString(v.img || "", 500) : "",
            isActive: v.isActive !== false
        })).filter(v => v.label) : [];

        const product = await Product.create({
            shop_name: config.defaultShopName,
            sku,
            name,
            slug,
            shortDescription: sanitizeString(req.body.shortDescription || "", 300),
            description: sanitizeString(req.body.description || `${name} — stocked at FRIENDZ Stationery Shop.`, 4000),
            price,
            mrp,
            cost_price,
            quantity,
            reorder_threshold,
            img,
            images,
            category: catDoc?._id || null,
            categorySlug: catDoc?.slug || categorySlug,
            categoryName: catDoc?.name || "Other Products",
            brand: brandDoc?._id || null,
            brandName: brandDoc?.name || brandName,
            variants,
            specifications: Array.isArray(req.body.specifications)
                ? req.body.specifications.filter(s => s.key && s.value).map(s => ({ key: sanitizeString(s.key, 60), value: sanitizeString(s.value, 200) }))
                : [],
            tags: Array.isArray(req.body.tags) ? req.body.tags.map(t => sanitizeString(t, 40)).filter(Boolean) : [],
            isFeatured: Boolean(req.body.isFeatured),
            isBestseller: Boolean(req.body.isBestseller),
            isNewArrival: req.body.isNewArrival !== false,
            isVisible: req.body.isVisible !== false,
            sales: []
        });

        await InventoryMovement.create({
            product: product._id,
            sku: product.sku,
            productName: product.name,
            type: "opening_balance",
            delta: quantity,
            previousQuantity: 0,
            newQuantity: quantity,
            unitCost: cost_price,
            unitPrice: price,
            referenceType: "admin_create",
            notes: "Initial stock on product creation",
            performedBy: req.user.email
        });

        await logAudit({ req, action: "product.create", resourceType: "product", resourceId: sku, summary: `Created ${name}` });
        res.status(201).json(product);
    } catch (err) {
        next(err);
    }
});

router.put("/products/:sku", async (req, res, next) => {
    try {
        const sku = sanitizeString(req.params.sku, 100);
        const product = await Product.findOne({ sku });
        if (!product) return res.status(404).json({ message: "Product not found." });

        const prevQty = product.quantity;
        if (req.body.name !== undefined) product.name = sanitizeString(req.body.name, 180);
        if (req.body.shortDescription !== undefined) product.shortDescription = sanitizeString(req.body.shortDescription, 300);
        if (req.body.description !== undefined) product.description = sanitizeString(req.body.description, 4000);
        if (req.body.price !== undefined) product.price = Math.max(0, Number(req.body.price) || 0);
        if (req.body.mrp !== undefined) product.mrp = Math.max(product.price, Number(req.body.mrp) || product.price);
        if (req.body.cost_price !== undefined) product.cost_price = Math.max(0, Number(req.body.cost_price) || 0);
        if (req.body.reorder_threshold !== undefined) product.reorder_threshold = Math.max(0, Math.floor(Number(req.body.reorder_threshold) || 0));
        if (req.body.isFeatured !== undefined) product.isFeatured = Boolean(req.body.isFeatured);
        if (req.body.isBestseller !== undefined) product.isBestseller = Boolean(req.body.isBestseller);
        if (req.body.isNewArrival !== undefined) product.isNewArrival = Boolean(req.body.isNewArrival);
        if (req.body.isVisible !== undefined) product.isVisible = Boolean(req.body.isVisible);

        if (req.body.categorySlug) {
            const cat = await Category.findOne({ slug: sanitizeString(req.body.categorySlug, 80) });
            if (cat) {
                product.category = cat._id;
                product.categorySlug = cat.slug;
                product.categoryName = cat.name;
            }
        }
        if (req.body.brandName !== undefined) {
            const bName = sanitizeString(req.body.brandName, 80) || "FRIENDZ";
            let brand = await Brand.findOne({ name: new RegExp(`^${escapeRegex(bName)}$`, "i") });
            if (!brand) brand = await Brand.create({ name: bName, slug: slugify(bName) || `b-${Date.now()}` }).catch(() => null);
            product.brand = brand?._id || null;
            product.brandName = brand?.name || bName;
        }
        if (Array.isArray(req.body.images)) {
            product.images = req.body.images.filter(u => isSafeImageUrl(u)).slice(0, 8);
            if (product.images[0]) product.img = product.images[0];
        }
        if (req.body.img !== undefined && isSafeImageUrl(req.body.img)) {
            product.img = sanitizeString(req.body.img, 500);
            if (product.img && (!product.images || !product.images.includes(product.img))) {
                product.images = [product.img, ...(product.images || [])].slice(0, 8);
            }
        }
        if (Array.isArray(req.body.variants)) {
            product.variants = req.body.variants.filter(v => v.label).map(v => ({
                sku: sanitizeString(v.sku || `${sku}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`, 80),
                label: sanitizeString(v.label, 80),
                color: sanitizeString(v.color || "", 40),
                size: sanitizeString(v.size || "", 40),
                packSize: sanitizeString(v.packSize || "", 40),
                price: Math.max(0, Number(v.price) || product.price),
                mrp: Math.max(0, Number(v.mrp) || product.mrp),
                cost_price: Math.max(0, Number(v.cost_price) || product.cost_price),
                quantity: Math.max(0, Math.floor(Number(v.quantity) || 0)),
                img: isSafeImageUrl(v.img) ? sanitizeString(v.img || "", 500) : "",
                isActive: v.isActive !== false
            }));
        }
        if (Array.isArray(req.body.specifications)) {
            product.specifications = req.body.specifications.filter(s => s.key && s.value).map(s => ({
                key: sanitizeString(s.key, 60),
                value: sanitizeString(s.value, 200)
            }));
        }
        if (Array.isArray(req.body.tags)) {
            product.tags = req.body.tags.map(t => sanitizeString(t, 40)).filter(Boolean);
        }

        await product.save();

        // If quantity changed via edit form, route through atomic movement logging
        if (req.body.quantity !== undefined) {
            const desiredQty = Math.max(0, Math.floor(Number(req.body.quantity) || 0));
            const delta = desiredQty - prevQty;
            if (delta !== 0) {
                await adjustProductStock({
                    sku,
                    delta,
                    type: delta > 0 ? "stock_in" : "manual_adjust",
                    referenceType: "admin_edit",
                    notes: "Stock updated from Admin product editor",
                    performedBy: req.user.email,
                    recordLegacySale: false
                });
            }
        }

        await logAudit({ req, action: "product.update", resourceType: "product", resourceId: sku, summary: `Updated ${product.name}` });
        const fresh = await Product.findOne({ sku });
        res.json(fresh);
    } catch (err) {
        next(err);
    }
});

router.delete("/products/:sku", requireAdmin, async (req, res, next) => {
    try {
        const sku = sanitizeString(req.params.sku, 100);
        const resDel = await Product.deleteOne({ sku });
        if (resDel.deletedCount === 0) return res.status(404).json({ message: "Product not found." });
        await logAudit({ req, action: "product.delete", resourceType: "product", resourceId: sku, summary: `Deleted ${sku}` });
        res.json({ message: "Product deleted." });
    } catch (err) {
        next(err);
    }
});

// POST /api/admin/upload/products — Multi-image upload (Cloudinary persistent storage in prod, local fallback in dev)
router.post("/upload/products", uploadProductImages.array("images", 6), async (req, res, next) => {
    try {
        const files = req.files || [];
        if (!files.length) return res.status(400).json({ message: "No images uploaded." });
        const urls = [];
        let provider = "";
        for (const f of files) {
            const saved = await saveUploadedImage(f, "products");
            urls.push(saved.url);
            provider = saved.provider;
        }
        res.json({ urls, provider });
    } catch (err) {
        next(err);
    }
});

// GET /api/admin/products/export/csv
router.get("/products/export/csv", async (req, res, next) => {
    try {
        const products = await Product.find({}).sort({ name: 1 }).lean();
        const header = ["SKU", "Name", "Category", "Brand", "Price", "MRP", "Cost Price", "Stock", "Reorder Level", "Visible", "Featured", "Bestseller"];
        const rows = products.map(p => [
            csvCell(p.sku), csvCell(p.name), csvCell(p.categoryName), csvCell(p.brandName),
            csvCell(p.price), csvCell(p.mrp), csvCell(p.cost_price), csvCell(p.quantity),
            csvCell(p.reorder_threshold), csvCell(p.isVisible), csvCell(p.isFeatured), csvCell(p.isBestseller)
        ].join(","));
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="friendz-products-${getISTDateString()}.csv"`);
        res.send([header.join(","), ...rows].join("\n"));
    } catch (err) {
        next(err);
    }
});

// POST /api/admin/products/import/csv
router.post("/products/import/csv", requireAdmin, csvUpload.single("file"), async (req, res, next) => {
    try {
        if (!req.file) return res.status(400).json({ message: "Please upload a CSV file." });
        const text = req.file.buffer.toString("utf8").replace(/^\uFEFF/, "");
        const lines = text.split(/\r?\n/).filter(l => l.trim());
        if (lines.length < 2) return res.status(400).json({ message: "CSV must include a header row and at least one product row." });

        const parseLine = line => {
            const out = [];
            let cur = "", inQ = false;
            for (let i = 0; i < line.length; i++) {
                const ch = line[i];
                if (ch === '"') {
                    if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
                    else inQ = !inQ;
                } else if (ch === "," && !inQ) {
                    out.push(cur.trim()); cur = "";
                } else cur += ch;
            }
            out.push(cur.trim());
            return out;
        };

        const headers = parseLine(lines[0]).map(h => h.toLowerCase());
        let created = 0, updated = 0, skipped = 0;
        for (const line of lines.slice(1, 501)) {
            const vals = parseLine(line);
            const row = {};
            headers.forEach((h, idx) => { row[h] = vals[idx] ?? ""; });
            const name = sanitizeString(row.name || "", 180);
            const sku = sanitizeString(row.sku || `SKU-CSV-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, 100);
            if (!name) { skipped++; continue; }

            const price = Math.max(0, Number(row.price) || 0);
            const mrp = Math.max(price, Number(row.mrp) || price);
            const cost = Math.max(0, Number(row["cost price"] || row.cost_price) || 0);
            const qty = Math.max(0, Math.floor(Number(row.stock || row.quantity) || 0));
            const threshold = Math.max(0, Math.floor(Number(row["reorder level"] || row.reorder_threshold) || 5));

            const existing = await Product.findOne({ sku });
            if (existing) {
                existing.name = name;
                if (price > 0) existing.price = price;
                existing.mrp = Math.max(existing.price, mrp);
                if (cost >= 0) existing.cost_price = cost;
                existing.quantity = qty;
                existing.reorder_threshold = threshold;
                await existing.save();
                updated++;
            } else {
                await Product.create({
                    shop_name: config.defaultShopName,
                    sku,
                    name,
                    slug: `${slugify(name)}-${Date.now().toString(36).slice(-4)}`,
                    price,
                    mrp,
                    cost_price: cost,
                    quantity: qty,
                    reorder_threshold: threshold,
                    categorySlug: slugify(row.category || "other-products") || "other-products",
                    categoryName: sanitizeString(row.category || "Other Products", 100),
                    brandName: sanitizeString(row.brand || "FRIENDZ", 80)
                });
                created++;
            }
        }

        await logAudit({ req, action: "product.csv_import", resourceType: "product", summary: `CSV import: ${created} created, ${updated} updated, ${skipped} skipped` });
        res.json({ message: `Import complete: ${created} added, ${updated} updated, ${skipped} skipped.`, created, updated, skipped });
    } catch (err) {
        next(err);
    }
});

// ==================== CATEGORIES ====================
router.get("/categories", async (req, res, next) => {
    try {
        const categories = await Category.find({}).sort({ sortOrder: 1, name: 1 }).lean();
        const counts = await Product.aggregate([{ $group: { _id: "$categorySlug", count: { $sum: 1 } } }]);
        const map = new Map(counts.map(c => [c._id, c.count]));
        res.json(categories.map(c => ({ ...c, productCount: map.get(c.slug) || 0 })));
    } catch (err) {
        next(err);
    }
});

router.post("/categories", async (req, res, next) => {
    try {
        const name = sanitizeString(req.body.name, 100);
        if (!name) return res.status(400).json({ message: "Category name is required." });
        const slug = slugify(req.body.slug || name);
        const cat = await Category.create({
            name,
            slug,
            description: sanitizeString(req.body.description || "", 500),
            image: isSafeImageUrl(req.body.image) ? sanitizeString(req.body.image || "", 500) : "",
            sortOrder: Number(req.body.sortOrder) || 0,
            isActive: req.body.isActive !== false
        });
        await logAudit({ req, action: "category.create", resourceType: "category", resourceId: cat.slug, summary: `Created category ${cat.name}` });
        res.status(201).json(cat);
    } catch (err) {
        next(err);
    }
});

router.put("/categories/:id", async (req, res, next) => {
    try {
        const cat = await Category.findById(req.params.id);
        if (!cat) return res.status(404).json({ message: "Category not found." });
        if (req.body.name !== undefined) cat.name = sanitizeString(req.body.name, 100);
        if (req.body.description !== undefined) cat.description = sanitizeString(req.body.description, 500);
        if (req.body.image !== undefined && isSafeImageUrl(req.body.image)) cat.image = sanitizeString(req.body.image, 500);
        if (req.body.sortOrder !== undefined) cat.sortOrder = Number(req.body.sortOrder) || 0;
        if (req.body.isActive !== undefined) cat.isActive = Boolean(req.body.isActive);
        await cat.save();
        await Product.updateMany({ category: cat._id }, { $set: { categoryName: cat.name, categorySlug: cat.slug } });
        res.json(cat);
    } catch (err) {
        next(err);
    }
});

router.delete("/categories/:id", requireAdmin, async (req, res, next) => {
    try {
        const cat = await Category.findByIdAndDelete(req.params.id);
        if (!cat) return res.status(404).json({ message: "Category not found." });
        await Product.updateMany({ category: cat._id }, { $set: { category: null, categorySlug: "other-products", categoryName: "Other Products" } });
        res.json({ message: "Category deleted." });
    } catch (err) {
        next(err);
    }
});

router.post("/upload/category", uploadCategoryImage.single("image"), async (req, res, next) => {
    try {
        if (!req.file) return res.status(400).json({ message: "No image uploaded." });
        const saved = await saveUploadedImage(req.file, "categories");
        res.json({ url: saved.url, provider: saved.provider });
    } catch (err) {
        next(err);
    }
});

// ==================== BRANDS ====================
router.get("/brands", async (req, res, next) => {
    try { res.json(await Brand.find({}).sort({ name: 1 })); } catch (err) { next(err); }
});

router.post("/brands", async (req, res, next) => {
    try {
        const name = sanitizeString(req.body.name, 80);
        if (!name) return res.status(400).json({ message: "Brand name required." });
        const brand = await Brand.create({ name, slug: slugify(name), description: sanitizeString(req.body.description || "", 400) });
        res.status(201).json(brand);
    } catch (err) { next(err); }
});

// ==================== INVENTORY MOVEMENTS ====================
router.get("/inventory/movements", async (req, res, next) => {
    try {
        const filter = {};
        if (req.query.sku) filter.sku = sanitizeString(req.query.sku, 100);
        if (req.query.type) filter.type = sanitizeString(req.query.type, 40);
        const movements = await InventoryMovement.find(filter).sort({ createdAt: -1 }).limit(300).lean();
        res.json(movements);
    } catch (err) { next(err); }
});

router.post("/inventory/adjust", async (req, res, next) => {
    try {
        const product = await adjustProductStock({
            sku: sanitizeString(req.body.sku, 100),
            variantSku: sanitizeString(req.body.variantSku || "", 100),
            delta: Number(req.body.delta),
            type: sanitizeString(req.body.type || "manual_adjust", 40),
            unitCost: req.body.unitCost !== undefined ? Number(req.body.unitCost) : null,
            referenceType: "manual",
            notes: sanitizeString(req.body.notes || "", 300),
            performedBy: req.user.email,
            recordLegacySale: req.body.type === "pos_sale"
        });
        await logAudit({ req, action: "inventory.adjust", resourceType: "product", resourceId: product.sku, summary: `Stock adjust ${req.body.delta} (${req.body.type})` });
        res.json(product);
    } catch (err) { next(err); }
});

// ==================== ORDERS MANAGEMENT ====================
router.get("/orders", async (req, res, next) => {
    try {
        const filter = {};
        if (req.query.status) filter.status = sanitizeString(req.query.status, 40);
        if (req.query.paymentStatus) filter.paymentStatus = sanitizeString(req.query.paymentStatus, 40);
        if (req.query.q) {
            const rx = new RegExp(escapeRegex(sanitizeString(req.query.q, 80)), "i");
            filter.$or = [{ orderNumber: rx }, { "customer.name": rx }, { "customer.phone": rx }, { "customer.email": rx }];
        }
        const orders = await Order.find(filter).sort({ createdAt: -1 }).limit(300).lean();
        res.json(orders);
    } catch (err) { next(err); }
});

router.put("/orders/:orderNumber/status", async (req, res, next) => {
    try {
        const order = await Order.findOne({ orderNumber: sanitizeString(req.params.orderNumber, 40) });
        if (!order) return res.status(404).json({ message: "Order not found." });

        const newStatus = sanitizeString(req.body.status, 40);
        const note = sanitizeString(req.body.note || "", 300);
        if (!Order.ORDER_STATUSES.includes(newStatus)) {
            return res.status(400).json({ message: "Invalid order status." });
        }

        const prevStatus = order.status;
        order.status = newStatus;
        order.statusHistory.push({ status: newStatus, note, changedBy: req.user.email });

        if (newStatus === "Delivered") order.deliveredAt = new Date();
        if (newStatus === "Cancelled") {
            order.cancelledAt = new Date();
            order.cancelReason = note || order.cancelReason || "Cancelled by admin";
            await restoreInventoryForOrder(order._id, req.user.email, order.cancelReason);
            sendOrderCancelledAlert(order, order.cancelReason).catch(() => {});
        }
        if (newStatus === "Confirmed" && !order.inventoryDeducted) {
            await deductInventoryForOrder(order._id, req.user.email);
        }
        if (newStatus === "Refunded") {
            order.paymentStatus = "refunded";
            await restoreInventoryForOrder(order._id, req.user.email, "Order refunded");
        }

        await order.save();
        await logAudit({ req, action: "order.status", resourceType: "order", resourceId: order.orderNumber, summary: `${prevStatus} → ${newStatus}` });
        res.json(order);
    } catch (err) { next(err); }
});

router.put("/orders/:orderNumber/payment", async (req, res, next) => {
    try {
        const order = await Order.findOne({ orderNumber: sanitizeString(req.params.orderNumber, 40) });
        if (!order) return res.status(404).json({ message: "Order not found." });

        const paymentStatus = sanitizeString(req.body.paymentStatus, 40);
        if (!["pending", "awaiting_verification", "paid", "failed", "refunded"].includes(paymentStatus)) {
            return res.status(400).json({ message: "Invalid payment status." });
        }
        order.paymentStatus = paymentStatus;
        if (paymentStatus === "paid") {
            order.paymentDetails.verifiedAt = new Date();
            order.paymentDetails.verifiedBy = req.user.email;
            if (req.body.reference) order.paymentDetails.upiRef = sanitizeString(req.body.reference, 80);
            await Payment.findOneAndUpdate(
                { order: order._id },
                { $set: { status: "completed", reference: order.paymentDetails.upiRef || order.paymentDetails.razorpayPaymentId || "" } }
            );
        }
        await order.save();
        await logAudit({ req, action: "order.payment", resourceType: "order", resourceId: order.orderNumber, summary: `Payment → ${paymentStatus}` });
        res.json(order);
    } catch (err) { next(err); }
});

router.post("/orders/:orderNumber/notes", async (req, res, next) => {
    try {
        const note = sanitizeString(req.body.note, 500);
        if (!note) return res.status(400).json({ message: "Note text required." });
        const order = await Order.findOneAndUpdate(
            { orderNumber: sanitizeString(req.params.orderNumber, 40) },
            { $push: { internalNotes: { note, author: req.user.email, createdAt: new Date() } } },
            { returnDocument: "after" }
        );
        if (!order) return res.status(404).json({ message: "Order not found." });
        res.json(order);
    } catch (err) { next(err); }
});

// ==================== CUSTOMERS ====================
router.get("/customers", requireAdmin, async (req, res, next) => {
    try {
        const q = sanitizeString(req.query.q || "", 80);
        const filter = { role: "customer" };
        if (q) {
            const rx = new RegExp(escapeRegex(q), "i");
            filter.$or = [{ name: rx }, { email: rx }, { phone: rx }];
        }
        const [users, spendAgg] = await Promise.all([
            User.find(filter).sort({ createdAt: -1 }).lean(),
            Order.aggregate([
                { $match: { status: { $nin: ["Cancelled", "Refunded"] }, user: { $ne: null } } },
                { $group: { _id: "$user", totalSpent: { $sum: "$grandTotal" }, orderCount: { $sum: 1 }, lastOrderAt: { $max: "$createdAt" } } }
            ])
        ]);
        const sMap = new Map(spendAgg.map(s => [String(s._id), s]));
        res.json(users.map(u => ({
            id: u._id,
            name: u.name,
            email: u.email,
            phone: u.phone,
            isActive: u.isActive,
            createdAt: u.createdAt,
            lastLoginAt: u.lastLoginAt,
            orderCount: sMap.get(String(u._id))?.orderCount || 0,
            totalSpent: sMap.get(String(u._id))?.totalSpent || 0,
            lastOrderAt: sMap.get(String(u._id))?.lastOrderAt || null
        })));
    } catch (err) { next(err); }
});

router.put("/customers/:id/toggle", requireAdmin, async (req, res, next) => {
    try {
        const user = await User.findById(req.params.id);
        if (!user || user.role !== "customer") return res.status(404).json({ message: "Customer not found." });
        user.isActive = !user.isActive;
        await user.save();
        await logAudit({ req, action: "customer.toggle_active", resourceType: "user", resourceId: user._id, summary: `${user.email} active=${user.isActive}` });
        res.json({ id: user._id, isActive: user.isActive });
    } catch (err) { next(err); }
});

// ==================== COUPONS ====================
router.get("/coupons", async (req, res, next) => {
    try { res.json(await Coupon.find({}).sort({ createdAt: -1 })); } catch (err) { next(err); }
});

router.post("/coupons", requireAdmin, async (req, res, next) => {
    try {
        const code = sanitizeString(req.body.code, 40).toUpperCase();
        if (!code) return res.status(400).json({ message: "Coupon code is required." });
        const coupon = await Coupon.create({
            code,
            description: sanitizeString(req.body.description || "", 300),
            type: req.body.type === "fixed" ? "fixed" : "percentage",
            value: Math.max(0, Number(req.body.value) || 0),
            minOrderValue: Math.max(0, Number(req.body.minOrderValue) || 0),
            maxDiscount: Math.max(0, Number(req.body.maxDiscount) || 0),
            startDate: req.body.startDate || null,
            expiryDate: req.body.expiryDate || null,
            usageLimit: Math.max(0, Math.floor(Number(req.body.usageLimit) || 0)),
            perCustomerLimit: Math.max(0, Math.floor(Number(req.body.perCustomerLimit) || 0)),
            applicableCategories: Array.isArray(req.body.applicableCategories) ? req.body.applicableCategories : [],
            isActive: req.body.isActive !== false
        });
        await logAudit({ req, action: "coupon.create", resourceType: "coupon", resourceId: code, summary: `Created coupon ${code}` });
        res.status(201).json(coupon);
    } catch (err) { next(err); }
});

router.put("/coupons/:id", requireAdmin, async (req, res, next) => {
    try {
        const coupon = await Coupon.findById(req.params.id);
        if (!coupon) return res.status(404).json({ message: "Coupon not found." });
        ["description", "type", "value", "minOrderValue", "maxDiscount", "startDate", "expiryDate", "usageLimit", "perCustomerLimit", "isActive"].forEach(f => {
            if (req.body[f] !== undefined) coupon[f] = req.body[f];
        });
        await coupon.save();
        res.json(coupon);
    } catch (err) { next(err); }
});

router.delete("/coupons/:id", requireAdmin, async (req, res, next) => {
    try {
        await Coupon.findByIdAndDelete(req.params.id);
        res.json({ message: "Coupon deleted." });
    } catch (err) { next(err); }
});

// ==================== REVIEWS MODERATION ====================
router.get("/reviews", async (req, res, next) => {
    try {
        const filter = req.query.status ? { status: sanitizeString(req.query.status, 20) } : {};
        const reviews = await Review.find(filter).populate("product", "name sku slug").sort({ createdAt: -1 }).limit(200);
        res.json(reviews);
    } catch (err) { next(err); }
});

router.put("/reviews/:id", async (req, res, next) => {
    try {
        const review = await Review.findById(req.params.id);
        if (!review) return res.status(404).json({ message: "Review not found." });
        if (["pending", "approved", "rejected"].includes(req.body.status)) review.status = req.body.status;
        if (req.body.adminReply !== undefined) review.adminReply = sanitizeString(req.body.adminReply, 600);
        await review.save();

        // Recompute product rating average from approved reviews only
        const agg = await Review.aggregate([
            { $match: { product: review.product, status: "approved" } },
            { $group: { _id: "$product", avg: { $avg: "$rating" }, count: { $sum: 1 } } }
        ]);
        await Product.updateOne(
            { _id: review.product },
            { $set: { ratingAvg: agg[0] ? Math.round(agg[0].avg * 10) / 10 : 0, ratingCount: agg[0] ? agg[0].count : 0 } }
        );
        res.json(review);
    } catch (err) { next(err); }
});

// ==================== RETURNS & REFUNDS ====================
router.get("/returns", async (req, res, next) => {
    try { res.json(await ReturnRequest.find({}).sort({ createdAt: -1 }).limit(200)); } catch (err) { next(err); }
});

router.put("/returns/:id", requireAdmin, async (req, res, next) => {
    try {
        const rr = await ReturnRequest.findById(req.params.id);
        if (!rr) return res.status(404).json({ message: "Return request not found." });
        const status = sanitizeString(req.body.status, 30);
        if (!["requested", "approved", "rejected", "received", "refunded"].includes(status)) {
            return res.status(400).json({ message: "Invalid status." });
        }
        rr.status = status;
        if (req.body.refundAmount !== undefined) rr.refundAmount = Math.max(0, Number(req.body.refundAmount) || 0);
        if (req.body.adminNote !== undefined) rr.adminNote = sanitizeString(req.body.adminNote, 600);
        rr.processedBy = req.user.email;
        rr.processedAt = new Date();
        await rr.save();

        if (status === "refunded") {
            const order = await Order.findById(rr.order);
            if (order) {
                order.status = "Refunded";
                order.paymentStatus = "refunded";
                order.statusHistory.push({ status: "Refunded", note: rr.adminNote || "Return refunded", changedBy: req.user.email });
                await order.save();
                await restoreInventoryForOrder(order._id, req.user.email, "Return refunded");
            }
        }
        res.json(rr);
    } catch (err) { next(err); }
});

// ==================== EXPENSES (migrated from localStorage to MongoDB!) ====================
router.get("/expenses", async (req, res, next) => {
    try {
        const filter = {};
        if (req.query.category) filter.category = sanitizeString(req.query.category, 80);
        const expenses = await Expense.find(filter).sort({ date: -1, createdAt: -1 }).limit(500);
        res.json(expenses);
    } catch (err) { next(err); }
});

router.post("/expenses", async (req, res, next) => {
    try {
        const category = sanitizeString(req.body.category, 80);
        const amount = Number(req.body.amount);
        const date = sanitizeString(req.body.date || getISTDateString(), 10);
        const notes = sanitizeString(req.body.notes || "", 400);
        if (!category || !Number.isFinite(amount) || amount <= 0) {
            return res.status(400).json({ message: "Valid category and positive amount required." });
        }
        const doc = await Expense.create({
            shop_name: config.defaultShopName,
            category, amount, date, notes, createdBy: req.user.email
        });
        res.status(201).json(doc);
    } catch (err) { next(err); }
});

router.put("/expenses/:id", async (req, res, next) => {
    try {
        const doc = await Expense.findByIdAndUpdate(
            req.params.id,
            {
                $set: {
                    category: sanitizeString(req.body.category, 80),
                    amount: Math.max(0.01, Number(req.body.amount) || 0),
                    date: sanitizeString(req.body.date || getISTDateString(), 10),
                    notes: sanitizeString(req.body.notes || "", 400)
                }
            },
            { returnDocument: "after", runValidators: true }
        );
        if (!doc) return res.status(404).json({ message: "Expense not found." });
        res.json(doc);
    } catch (err) { next(err); }
});

router.delete("/expenses/:id", async (req, res, next) => {
    try {
        await Expense.findByIdAndDelete(req.params.id);
        res.json({ message: "Expense deleted." });
    } catch (err) { next(err); }
});

// ==================== REPORTS & CSV EXPORTS ====================
router.get("/reports/export/:type", async (req, res, next) => {
    try {
        const type = req.params.type;
        let csv = "";
        if (type === "orders") {
            const orders = await Order.find({}).sort({ createdAt: -1 }).lean();
            csv = ["Order Number,Date,Customer,Phone,Payment Method,Payment Status,Status,Subtotal,Discount,Shipping,Tax,Total"]
                .concat(orders.map(o => [
                    csvCell(o.orderNumber), csvCell(o.orderDate), csvCell(o.customer?.name), csvCell(o.customer?.phone),
                    csvCell(o.paymentMethod), csvCell(o.paymentStatus), csvCell(o.status),
                    csvCell(o.subtotal), csvCell(o.couponDiscount), csvCell(o.shippingCharge), csvCell(o.taxAmount), csvCell(o.grandTotal)
                ].join(","))).join("\n");
        } else if (type === "payments") {
            const payments = await Payment.find({}).sort({ date: -1 }).lean();
            csv = ["Date,Type,Amount,Employee/Customer,Source,Status,Order,Reference"]
                .concat(payments.map(p => [
                    csvCell(new Date(p.date).toISOString()), csvCell(p.type), csvCell(p.amount),
                    csvCell(p.employee), csvCell(p.source), csvCell(p.status), csvCell(p.orderNumber), csvCell(p.reference)
                ].join(","))).join("\n");
        } else if (type === "daily") {
            const reports = await DailyReport.find({}).sort({ date: -1 }).lean();
            csv = ["Date,Total Revenue,POS Revenue,Online Revenue,Gross Profit,Expenses,Net Profit,APS,CASH,GPAY,UPI,RAZORPAY,COD,Products Sold"]
                .concat(reports.map(r => [
                    csvCell(r.date), csvCell(r.totalRevenue), csvCell(r.posRevenue || 0), csvCell(r.onlineOrdersRevenue || 0),
                    csvCell(r.grossProfit || 0), csvCell(r.expensesTotal || 0), csvCell(r.netProfit || 0),
                    csvCell(r.payments?.APS || 0), csvCell(r.payments?.CASH || 0), csvCell(r.payments?.GPAY || 0),
                    csvCell(r.payments?.UPI || 0), csvCell(r.payments?.RAZORPAY || 0), csvCell(r.payments?.COD || 0),
                    csvCell(r.productsSold || 0)
                ].join(","))).join("\n");
        } else if (type === "inventory") {
            const movements = await InventoryMovement.find({}).sort({ createdAt: -1 }).limit(2000).lean();
            csv = ["Date,SKU,Product,Type,Delta,Prev Qty,New Qty,Reference,By,Notes"]
                .concat(movements.map(m => [
                    csvCell(new Date(m.createdAt).toISOString()), csvCell(m.sku), csvCell(m.productName),
                    csvCell(m.type), csvCell(m.delta), csvCell(m.previousQuantity), csvCell(m.newQuantity),
                    csvCell(m.referenceId), csvCell(m.performedBy), csvCell(m.notes)
                ].join(","))).join("\n");
        } else {
            return res.status(400).json({ message: "Unknown report type." });
        }

        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="friendz-${type}-${getISTDateString()}.csv"`);
        res.send(csv);
    } catch (err) { next(err); }
});

// ==================== MESSAGES, NEWSLETTER, NOTIFICATIONS, AUDIT ====================
router.get("/messages", async (req, res, next) => {
    try { res.json(await ContactMessage.find({}).sort({ createdAt: -1 }).limit(200)); } catch (err) { next(err); }
});

router.put("/messages/:id", async (req, res, next) => {
    try {
        const doc = await ContactMessage.findByIdAndUpdate(
            req.params.id,
            { $set: { status: sanitizeString(req.body.status, 30), adminNote: sanitizeString(req.body.adminNote || "", 600) } },
            { returnDocument: "after" }
        );
        res.json(doc);
    } catch (err) { next(err); }
});

router.get("/newsletter", async (req, res, next) => {
    try { res.json(await NewsletterSubscriber.find({}).sort({ createdAt: -1 }).limit(500)); } catch (err) { next(err); }
});

router.get("/notifications", async (req, res, next) => {
    try {
        const logs = await NotificationLog.find({}).sort({ createdAt: -1 }).limit(150).lean();
        res.json({ logs, telegramConfigured: isTelegramConfigured(), razorpayConfigured: isRazorpayConfigured() });
    } catch (err) { next(err); }
});

router.post("/notifications/test-telegram", requireAdmin, async (req, res, next) => {
    try {
        const result = await sendTelegramMessage({
            eventType: "test",
            title: "Test Notification",
            htmlBody: `✅ <b>TEST NOTIFICATION</b>\n\nTelegram notifications for <b>${escapeHtml(config.storeName)}</b> are working correctly!`,
            force: true
        });
        res.json(result);
    } catch (err) { next(err); }
});

router.post("/notifications/daily-summary", requireAdmin, async (req, res, next) => {
    try {
        const snapshot = await buildDailyClosingSnapshot(sanitizeString(req.body.date || getISTDateString(), 10));
        const result = await sendDailySalesSummary(snapshot);
        res.json({ result, snapshot });
    } catch (err) { next(err); }
});

router.get("/audit-logs", requireAdmin, async (req, res, next) => {
    try { res.json(await AuditLog.find({}).sort({ createdAt: -1 }).limit(200).lean()); } catch (err) { next(err); }
});

// ==================== SETTINGS ====================
router.get("/settings", requireAdmin, async (req, res, next) => {
    try {
        const s = await getSettings(true);
        res.json({
            ...s.toObject(),
            integrations: {
                telegramConfigured: isTelegramConfigured(),
                razorpayConfigured: isRazorpayConfigured(),
                smtpConfigured: Boolean(config.smtp.host),
                storage: getStorageStatus()
            }
        });
    } catch (err) { next(err); }
});

router.put("/settings", requireAdmin, async (req, res, next) => {
    try {
        const s = await getSettings(true);
        const allowed = [
            "storeName", "tagline", "contactPhone", "contactEmail", "whatsappNumber", "storeAddress",
            "currency", "currencySymbol", "shippingCharge", "expressShippingCharge", "freeShippingThreshold",
            "minOrderAmount", "allowAllPincodes", "serviceablePincodes", "deliveryEstimateStandard",
            "deliveryEstimateExpress", "codEnabled", "codMaxAmount", "upiEnabled", "upiId", "upiPayeeName",
            "taxEnabled", "taxLabel", "taxRate", "gstNumber", "inventoryDeductPolicy",
            "isShopOpen", "closedMessage", "allowOrdersWhenClosed", "announcementText", "announcementLink",
            "telegramEnabled", "telegramLowStockEnabled", "telegramOrdersEnabled", "telegramDailySummaryEnabled"
        ];
        for (const k of allowed) {
            if (req.body[k] !== undefined) s[k] = req.body[k];
        }
        await s.save();
        invalidateSettingsCache();
        await logAudit({ req, action: "settings.update", resourceType: "settings", summary: "Updated store settings" });
        res.json(s);
    } catch (err) { next(err); }
});

module.exports = router;
