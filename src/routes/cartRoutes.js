const express = require("express");
const { Cart, Product } = require("../models");
const { requireAuth } = require("../middleware/auth");
const { calculateOrderTotals } = require("../services/pricingService");
const { sanitizeString } = require("../utils/validators");

const router = express.Router();

// POST /api/cart/price-preview — works for BOTH guests and logged-in users (authoritative server pricing!)
router.post("/price-preview", async (req, res, next) => {
    try {
        const rawItems = Array.isArray(req.body.items) ? req.body.items : [];
        const couponCode = sanitizeString(req.body.couponCode || "", 40).toUpperCase();
        const shippingMethod = sanitizeString(req.body.shippingMethod || "standard", 20);
        const giftWrapRequested = Boolean(req.body.giftWrapRequested);
        const result = await calculateOrderTotals({
            rawItems,
            couponCode,
            shippingMethod,
            giftWrapRequested,
            userId: req.user?._id || null,
            strictStock: false
        });
        delete result.couponDoc;
        res.json(result);
    } catch (err) {
        next(err);
    }
});

// GET /api/cart — logged-in user's persistent cart with live server prices
router.get("/", requireAuth, async (req, res, next) => {
    try {
        let cart = await Cart.findOne({ user: req.user._id });
        if (!cart) cart = await Cart.create({ user: req.user._id, items: [] });
        const totals = await calculateOrderTotals({
            rawItems: cart.items,
            couponCode: cart.couponCode,
            shippingMethod: req.query.shippingMethod || "standard",
            userId: req.user._id,
            strictStock: false
        });
        delete totals.couponDoc;
        res.json({ cartId: cart._id, ...totals });
    } catch (err) {
        next(err);
    }
});

// POST /api/cart/items — add/increment item in persistent cart
router.post("/items", requireAuth, async (req, res, next) => {
    try {
        const sku = sanitizeString(req.body.sku, 120);
        const variantSku = sanitizeString(req.body.variantSku || "", 120);
        const qty = Math.max(1, Math.min(999, Math.floor(Number(req.body.quantity) || 1)));

        const product = await Product.findOne({ sku, isVisible: { $ne: false } });
        if (!product) return res.status(404).json({ message: "Product not found." });

        let available = product.quantity;
        let currentPrice = product.price;
        if (variantSku) {
            const v = product.variants.find(x => x.sku === variantSku && x.isActive !== false);
            if (!v) return res.status(404).json({ message: "Selected variant is unavailable." });
            available = v.quantity;
            currentPrice = v.price;
        }
        if (available <= 0) return res.status(409).json({ message: `"${product.name}" is currently out of stock.` });

        let cart = await Cart.findOne({ user: req.user._id });
        if (!cart) cart = await Cart.create({ user: req.user._id, items: [] });

        const idx = cart.items.findIndex(i => i.sku === sku && (i.variantSku || "") === variantSku);
        if (idx >= 0) {
            const nextQty = cart.items[idx].quantity + qty;
            if (nextQty > available) {
                return res.status(409).json({ message: `Only ${available} unit(s) available in stock.` });
            }
            cart.items[idx].quantity = nextQty;
            cart.items[idx].addedPrice = currentPrice;
        } else {
            if (qty > available) {
                return res.status(409).json({ message: `Only ${available} unit(s) available in stock.` });
            }
            cart.items.push({ product: product._id, sku, variantSku, quantity: qty, addedPrice: currentPrice });
        }
        await cart.save();

        const totals = await calculateOrderTotals({ rawItems: cart.items, couponCode: cart.couponCode, userId: req.user._id, strictStock: false });
        delete totals.couponDoc;
        res.json({ message: "Added to cart!", ...totals });
    } catch (err) {
        next(err);
    }
});

// PUT /api/cart/items — set exact quantity (0 removes)
router.put("/items", requireAuth, async (req, res, next) => {
    try {
        const sku = sanitizeString(req.body.sku, 120);
        const variantSku = sanitizeString(req.body.variantSku || "", 120);
        const qty = Math.floor(Number(req.body.quantity) || 0);

        let cart = await Cart.findOne({ user: req.user._id });
        if (!cart) cart = await Cart.create({ user: req.user._id, items: [] });

        const idx = cart.items.findIndex(i => i.sku === sku && (i.variantSku || "") === variantSku);
        if (idx === -1) return res.status(404).json({ message: "Item not found in cart." });

        if (qty <= 0) {
            cart.items.splice(idx, 1);
        } else {
            const product = await Product.findOne({ sku });
            const available = variantSku
                ? (product?.variants.find(v => v.sku === variantSku)?.quantity ?? 0)
                : (product?.quantity ?? 0);
            if (qty > available) {
                return res.status(409).json({ message: `Only ${available} unit(s) available in stock.` });
            }
            cart.items[idx].quantity = qty;
        }
        await cart.save();

        const totals = await calculateOrderTotals({ rawItems: cart.items, couponCode: cart.couponCode, userId: req.user._id, strictStock: false });
        delete totals.couponDoc;
        res.json(totals);
    } catch (err) {
        next(err);
    }
});

// DELETE /api/cart/items/:sku
router.delete("/items/:sku", requireAuth, async (req, res, next) => {
    try {
        const sku = sanitizeString(req.params.sku, 120);
        const variantSku = sanitizeString(req.query.variantSku || "", 120);
        const cart = await Cart.findOne({ user: req.user._id });
        if (cart) {
            cart.items = cart.items.filter(i => !(i.sku === sku && (i.variantSku || "") === variantSku));
            await cart.save();
        }
        const totals = await calculateOrderTotals({ rawItems: cart?.items || [], couponCode: cart?.couponCode || "", userId: req.user._id, strictStock: false });
        delete totals.couponDoc;
        res.json(totals);
    } catch (err) {
        next(err);
    }
});

// POST /api/cart/merge — merge guest cart after login (capped at available stock!)
router.post("/merge", requireAuth, async (req, res, next) => {
    try {
        const guestItems = Array.isArray(req.body.items) ? req.body.items : [];
        let cart = await Cart.findOne({ user: req.user._id });
        if (!cart) cart = await Cart.create({ user: req.user._id, items: [] });

        for (const gi of guestItems) {
            const sku = sanitizeString(gi.sku, 120);
            const variantSku = sanitizeString(gi.variantSku || "", 120);
            const qty = Math.max(1, Math.min(999, Math.floor(Number(gi.quantity) || 1)));
            if (!sku) continue;

            const product = await Product.findOne({ sku, isVisible: { $ne: false } });
            if (!product) continue;
            const available = variantSku
                ? (product.variants.find(v => v.sku === variantSku)?.quantity ?? 0)
                : product.quantity;
            if (available <= 0) continue;

            const idx = cart.items.findIndex(i => i.sku === sku && (i.variantSku || "") === variantSku);
            if (idx >= 0) {
                cart.items[idx].quantity = Math.min(available, cart.items[idx].quantity + qty);
            } else {
                cart.items.push({
                    product: product._id,
                    sku,
                    variantSku,
                    quantity: Math.min(available, qty),
                    addedPrice: product.price
                });
            }
        }
        if (req.body.couponCode && !cart.couponCode) {
            cart.couponCode = sanitizeString(req.body.couponCode, 40).toUpperCase();
        }
        await cart.save();

        const totals = await calculateOrderTotals({ rawItems: cart.items, couponCode: cart.couponCode, userId: req.user._id, strictStock: false });
        delete totals.couponDoc;
        res.json(totals);
    } catch (err) {
        next(err);
    }
});

// POST /api/cart/coupon
router.post("/coupon", requireAuth, async (req, res, next) => {
    try {
        const code = sanitizeString(req.body.code || "", 40).toUpperCase();
        let cart = await Cart.findOne({ user: req.user._id });
        if (!cart) cart = await Cart.create({ user: req.user._id, items: [] });

        if (!code) {
            cart.couponCode = "";
            await cart.save();
            const totals = await calculateOrderTotals({ rawItems: cart.items, userId: req.user._id, strictStock: false });
            delete totals.couponDoc;
            return res.json({ message: "Coupon removed.", ...totals });
        }

        const totals = await calculateOrderTotals({ rawItems: cart.items, couponCode: code, userId: req.user._id, strictStock: false });
        if (!totals.couponValid) {
            return res.status(400).json({ message: totals.couponMessage || "Invalid coupon code." });
        }
        cart.couponCode = totals.couponCode;
        await cart.save();
        delete totals.couponDoc;
        res.json({ message: totals.couponMessage, ...totals });
    } catch (err) {
        next(err);
    }
});

// DELETE /api/cart
router.delete("/", requireAuth, async (req, res, next) => {
    try {
        await Cart.findOneAndUpdate({ user: req.user._id }, { $set: { items: [], couponCode: "" } });
        res.json({ message: "Cart cleared." });
    } catch (err) {
        next(err);
    }
});

module.exports = router;
