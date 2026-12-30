const express = require("express");
const { Wishlist, Product } = require("../models");
const { requireAuth } = require("../middleware/auth");
const { isValidObjectId } = require("../utils/format");

const router = express.Router();

router.get("/", requireAuth, async (req, res, next) => {
    try {
        let wl = await Wishlist.findOne({ user: req.user._id }).populate({
            path: "products",
            select: "-cost_price -sales -lowStockAlertSent -outOfStockAlertSent -__v"
        });
        if (!wl) wl = await Wishlist.create({ user: req.user._id, products: [] });
        const products = (wl.products || []).filter(p => p && p.isVisible !== false).map(p => ({
            ...p.toObject(),
            discountPercent: p.mrp > p.price && p.price > 0 ? Math.round(((p.mrp - p.price) / p.mrp) * 100) : 0,
            inStock: p.quantity > 0
        }));
        res.json({ products });
    } catch (err) {
        next(err);
    }
});

router.post("/toggle", requireAuth, async (req, res, next) => {
    try {
        const productId = String(req.body.productId || "");
        if (!isValidObjectId(productId)) return res.status(400).json({ message: "Invalid product ID." });
        const exists = await Product.exists({ _id: productId });
        if (!exists) return res.status(404).json({ message: "Product not found." });

        let wl = await Wishlist.findOne({ user: req.user._id });
        if (!wl) wl = await Wishlist.create({ user: req.user._id, products: [] });

        const idx = wl.products.findIndex(id => String(id) === productId);
        let added = false;
        if (idx >= 0) {
            wl.products.splice(idx, 1);
        } else {
            wl.products.push(productId);
            added = true;
        }
        await wl.save();
        res.json({ added, count: wl.products.length, message: added ? "Added to wishlist" : "Removed from wishlist" });
    } catch (err) {
        next(err);
    }
});

router.delete("/:productId", requireAuth, async (req, res, next) => {
    try {
        const wl = await Wishlist.findOne({ user: req.user._id });
        if (wl) {
            wl.products = wl.products.filter(id => String(id) !== String(req.params.productId));
            await wl.save();
        }
        res.json({ message: "Removed from wishlist.", count: wl?.products?.length || 0 });
    } catch (err) {
        next(err);
    }
});

module.exports = router;
