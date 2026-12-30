const express = require("express");
const { Product, Payment, DailyReport } = require("../models");
const { requireStaffOrAdmin, requireAdmin } = require("../middleware/auth");
const { adjustProductStock } = require("../services/inventoryService");
const { buildDailyClosingSnapshot } = require("../services/reportService");
const { sendClosingReport } = require("../services/telegramService");
const { getSettings, invalidateSettingsCache } = require("../services/settingsService");
const { logAudit } = require("../services/auditService");
const { slugify, getISTDateString } = require("../utils/format");
const { sanitizeString, isSafeImageUrl } = require("../utils/validators");
const config = require("../config/env");

const router = express.Router();

/**
 * LEGACY COMPATIBILITY API ROUTES
 * Preserves existing endpoints used by stationary.html & external workflows.
 * All mutations and sensitive financial reports are now secured with RBAC!
 */

// GET /api/products — staff/admin get full fields (incl. cost_price & sales); public uses /api/catalog/products
router.get("/products", requireStaffOrAdmin, async (req, res, next) => {
    try {
        const products = await Product.find({}).sort({ name: 1 });
        res.json(products);
    } catch (err) {
        next(err);
    }
});

// POST /api/products — Add product (Admin/Staff)
router.post("/products", requireStaffOrAdmin, async (req, res, next) => {
    try {
        const sku = sanitizeString(req.body.sku || "", 100);
        const name = sanitizeString(req.body.name || "", 180);
        if (!sku || !name) return res.status(400).json({ message: "SKU and product name are required." });

        const exists = await Product.findOne({ sku });
        if (exists) return res.status(409).json({ message: "SKU already exists", existing: exists });

        const price = Math.max(0, Number(req.body.price) || 0);
        const cost_price = Math.max(0, Number(req.body.cost_price) || 0);
        const mrp = Math.max(price, Number(req.body.mrp) || price);
        const img = sanitizeString(req.body.img || "", 500);
        if (!isSafeImageUrl(img)) return res.status(400).json({ message: "Invalid image URL." });

        const slug = `${slugify(name) || slugify(sku)}-${Date.now().toString(36).slice(-4)}`;
        const product = await Product.create({
            shop_name: req.body.shop_name || config.defaultShopName,
            sku,
            name,
            slug,
            price,
            mrp,
            cost_price,
            quantity: Math.max(0, Math.floor(Number(req.body.quantity) || 0)),
            reorder_threshold: Math.max(0, Math.floor(Number(req.body.reorder_threshold) ?? 5)),
            img,
            images: img ? [img] : [],
            categorySlug: sanitizeString(req.body.categorySlug || "other-products", 80),
            categoryName: sanitizeString(req.body.categoryName || "Other Products", 100),
            brandName: sanitizeString(req.body.brandName || "FRIENDZ", 80),
            description: sanitizeString(req.body.description || `${name} — stocked at FRIENDZ Stationery Shop.`, 4000),
            sales: []
        });

        await logAudit({ req, action: "product.create", resourceType: "product", resourceId: sku, summary: `Added product ${name}` });
        res.status(201).json(product);
    } catch (err) {
        next(err);
    }
});

// POST /api/products/:sku/update — Update product (now properly persists cost_price!)
router.post("/products/:sku/update", requireStaffOrAdmin, async (req, res, next) => {
    try {
        const sku = sanitizeString(req.params.sku, 100);
        const updates = {};
        if (req.body.name !== undefined) updates.name = sanitizeString(req.body.name, 180);
        if (req.body.reorder_threshold !== undefined) updates.reorder_threshold = Math.max(0, Math.floor(Number(req.body.reorder_threshold) || 0));
        if (req.body.price !== undefined) updates.price = Math.max(0, Number(req.body.price) || 0);
        if (req.body.cost_price !== undefined) updates.cost_price = Math.max(0, Number(req.body.cost_price) || 0);
        if (req.body.mrp !== undefined) updates.mrp = Math.max(0, Number(req.body.mrp) || 0);
        if (req.body.img !== undefined) {
            if (!isSafeImageUrl(req.body.img)) return res.status(400).json({ message: "Invalid image URL." });
            updates.img = sanitizeString(req.body.img, 500);
        }

        const product = await Product.findOneAndUpdate(
            { sku },
            { $set: updates },
            { returnDocument: "after", runValidators: true }
        );
        if (!product) return res.status(404).json({ message: "Product not found" });

        await logAudit({ req, action: "product.update", resourceType: "product", resourceId: sku, summary: `Updated product ${product.name}` });
        res.json(product);
    } catch (err) {
        next(err);
    }
});

// POST /api/products/:sku/adjust — Atomic stock adjustment (POS sale or restock)
router.post("/products/:sku/adjust", requireStaffOrAdmin, async (req, res, next) => {
    try {
        const delta = Number(req.body.delta);
        if (!Number.isFinite(delta) || delta === 0) {
            return res.status(400).json({ message: "Invalid delta value" });
        }
        const product = await adjustProductStock({
            sku: sanitizeString(req.params.sku, 100),
            variantSku: sanitizeString(req.body.variantSku || "", 100),
            delta,
            type: req.body.type || (delta < 0 ? "pos_sale" : "stock_in"),
            unitPrice: req.body.amount !== undefined ? Number(req.body.amount) : null,
            referenceType: delta < 0 ? "pos" : "manual",
            notes: sanitizeString(req.body.notes || (delta < 0 ? "In-store POS sale" : "Stock adjustment"), 300),
            performedBy: req.user.email,
            recordLegacySale: delta < 0 && req.body.type !== "stock_out" && req.body.type !== "manual_adjust"
        });
        res.json(product);
    } catch (err) {
        next(err);
    }
});

// DELETE /api/products/:sku
router.delete("/products/:sku", requireAdmin, async (req, res, next) => {
    try {
        const sku = sanitizeString(req.params.sku, 100);
        const result = await Product.deleteOne({ sku });
        if (result.deletedCount === 0) return res.status(404).json({ message: "Product not found" });
        await logAudit({ req, action: "product.delete", resourceType: "product", resourceId: sku, summary: `Deleted product ${sku}` });
        res.json({ message: "Deleted" });
    } catch (err) {
        next(err);
    }
});

// GET /api/payments — All payments (Aadhaar APS/CASH/GPAY + online orders)
router.get("/payments", requireStaffOrAdmin, async (req, res, next) => {
    try {
        const filter = {};
        if (req.query.type) filter.type = req.query.type;
        if (req.query.source) filter.source = req.query.source;
        const payments = await Payment.find(filter).sort({ date: -1 }).limit(500);
        res.json(payments);
    } catch (err) {
        next(err);
    }
});

// POST /api/payments — Record Aadhaar / POS payment
router.post("/payments", requireStaffOrAdmin, async (req, res, next) => {
    try {
        const type = String(req.body.type || "").toUpperCase();
        const amount = Number(req.body.amount);
        const employee = sanitizeString(req.body.employee || "", 120);
        if (!["APS", "CASH", "GPAY", "UPI", "COD"].includes(type) || !Number.isFinite(amount) || amount <= 0 || !employee) {
            return res.status(400).json({ message: "Valid payment type, positive amount, and reference/employee are required." });
        }
        const payment = await Payment.create({
            shop_name: config.defaultShopName,
            type,
            amount,
            employee,
            source: "pos_aadhaar",
            status: "completed",
            notes: sanitizeString(req.body.notes || "", 300)
        });
        await logAudit({ req, action: "payment.record", resourceType: "payment", resourceId: payment._id, summary: `Recorded ${type} ₹${amount}` });
        res.status(201).json(payment);
    } catch (err) {
        next(err);
    }
});

// POST /api/close-shop — Close Shop, save authoritative daily report, persist closed state, send Telegram summary
router.post("/close-shop", requireStaffOrAdmin, async (req, res, next) => {
    try {
        const reportDate = sanitizeString(req.body.date || getISTDateString(), 10);
        const snapshot = await buildDailyClosingSnapshot(reportDate);

        // Save/update DailyReport using authoritative server calculations (never trusting stale client totals!)
        let report = await DailyReport.findOne({ date: reportDate });
        if (report) {
            report.totalRevenue = snapshot.totalRevenue;
            report.posRevenue = snapshot.posRevenue;
            report.onlineOrdersRevenue = snapshot.onlineOrdersRevenue;
            report.payments = snapshot.payments;
            report.productsSold = snapshot.productsSold;
            report.onlineOrdersCount = snapshot.onlineOrdersCount;
            report.grossProfit = snapshot.grossProfit;
            report.expensesTotal = snapshot.expensesTotal;
            report.netProfit = snapshot.netProfit;
            report.details = {
                products: snapshot.productCount,
                lowStockCount: snapshot.lowStockCount,
                outOfStockCount: snapshot.outOfStockCount
            };
            report.closedBy = req.user.email;
            report.closedAt = new Date();
            await report.save();
        } else {
            report = await DailyReport.create({
                shop_name: config.defaultShopName,
                date: reportDate,
                totalRevenue: snapshot.totalRevenue,
                posRevenue: snapshot.posRevenue,
                onlineOrdersRevenue: snapshot.onlineOrdersRevenue,
                payments: snapshot.payments,
                productsSold: snapshot.productsSold,
                onlineOrdersCount: snapshot.onlineOrdersCount,
                grossProfit: snapshot.grossProfit,
                expensesTotal: snapshot.expensesTotal,
                netProfit: snapshot.netProfit,
                details: {
                    products: snapshot.productCount,
                    lowStockCount: snapshot.lowStockCount,
                    outOfStockCount: snapshot.outOfStockCount
                },
                closedBy: req.user.email,
                closedAt: new Date()
            });
        }

        // Persist shop closed state in StoreSetting
        const settings = await getSettings();
        settings.isShopOpen = false;
        settings.lastClosedAt = new Date();
        settings.lastClosedDate = reportDate;
        settings.lastClosedBy = req.user.email;
        await settings.save();
        invalidateSettingsCache();

        // Send Telegram closing summary
        const telegramResult = await sendClosingReport(snapshot);

        await logAudit({
            req,
            action: "shop.close",
            resourceType: "daily_report",
            resourceId: report._id,
            summary: `Closed shop for ${reportDate} — Revenue ₹${snapshot.totalRevenue}`
        });

        res.json({
            success: true,
            report,
            snapshot,
            telegram: telegramResult
        });
    } catch (err) {
        next(err);
    }
});

// POST /api/reopen-shop — Reopen shop
router.post("/reopen-shop", requireStaffOrAdmin, async (req, res, next) => {
    try {
        const settings = await getSettings();
        settings.isShopOpen = true;
        await settings.save();
        invalidateSettingsCache();
        await logAudit({ req, action: "shop.reopen", resourceType: "settings", summary: "Shop reopened for orders" });
        res.json({ success: true, isShopOpen: true, message: "Shop is now OPEN!" });
    } catch (err) {
        next(err);
    }
});

// GET /api/daily-reports — Preserved historical + new daily closing reports
router.get("/daily-reports", requireStaffOrAdmin, async (req, res, next) => {
    try {
        const reports = await DailyReport.find({}).sort({ date: -1 }).limit(180);
        res.json(reports);
    } catch (err) {
        next(err);
    }
});

module.exports = router;
