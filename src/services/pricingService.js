const { Product, Coupon } = require("../models");
const { getSettings } = require("./settingsService");
const { roundMoney } = require("../utils/format");

/**
 * Evaluate a coupon against resolved line items and subtotal.
 */
async function evaluateCoupon({ code, items, subtotal, userId = null, phone = "" }) {
    if (!code) return { valid: false, coupon: null, discount: 0, message: "" };
    const normalized = String(code).trim().toUpperCase();
    const coupon = await Coupon.findOne({ code: normalized });
    if (!coupon || !coupon.isActive) {
        return { valid: false, coupon: null, discount: 0, message: "Invalid or inactive coupon code." };
    }

    const now = new Date();
    if (coupon.startDate && now < new Date(coupon.startDate)) {
        return { valid: false, coupon: null, discount: 0, message: "This coupon is not active yet." };
    }
    if (coupon.expiryDate && now > new Date(coupon.expiryDate)) {
        return { valid: false, coupon: null, discount: 0, message: "This coupon has expired." };
    }
    if (coupon.usageLimit > 0 && coupon.usedCount >= coupon.usageLimit) {
        return { valid: false, coupon: null, discount: 0, message: "Coupon usage limit has been reached." };
    }
    if (coupon.perCustomerLimit > 0 && (userId || phone)) {
        const entry = (coupon.usageByUser || []).find(
            u => (userId && u.user && String(u.user) === String(userId)) || (phone && u.phone && u.phone === phone)
        );
        if (entry && entry.count >= coupon.perCustomerLimit) {
            return { valid: false, coupon: null, discount: 0, message: "You have already reached the usage limit for this coupon." };
        }
    }

    // Filter eligible items if restricted to categories or specific products
    let eligibleSubtotal = subtotal;
    const hasCatFilter = Array.isArray(coupon.applicableCategories) && coupon.applicableCategories.length > 0;
    const hasProdFilter = Array.isArray(coupon.applicableProducts) && coupon.applicableProducts.length > 0;

    if (hasCatFilter || hasProdFilter) {
        const catSet = new Set(coupon.applicableCategories.map(c => String(c).toLowerCase()));
        const prodSet = new Set(coupon.applicableProducts.map(p => String(p)));
        eligibleSubtotal = 0;
        for (const line of items) {
            const catMatch = hasCatFilter && catSet.has(String(line.categorySlug || "").toLowerCase());
            const prodMatch = hasProdFilter && prodSet.has(String(line.product));
            if (catMatch || prodMatch) {
                eligibleSubtotal += line.lineTotal;
            }
        }
        eligibleSubtotal = roundMoney(eligibleSubtotal);
        if (eligibleSubtotal <= 0) {
            return { valid: false, coupon: null, discount: 0, message: "Coupon does not apply to the items in your cart." };
        }
    }

    if (coupon.minOrderValue > 0 && eligibleSubtotal < coupon.minOrderValue) {
        return {
            valid: false,
            coupon: null,
            discount: 0,
            message: `Minimum order of ₹${coupon.minOrderValue} required for ${coupon.code}.`
        };
    }

    let discount = 0;
    if (coupon.type === "percentage") {
        discount = roundMoney((eligibleSubtotal * coupon.value) / 100);
        if (coupon.maxDiscount > 0) {
            discount = Math.min(discount, coupon.maxDiscount);
        }
    } else {
        discount = roundMoney(coupon.value);
    }
    discount = Math.min(discount, eligibleSubtotal);

    return {
        valid: true,
        coupon,
        discount,
        message: `Coupon ${coupon.code} applied! You saved ₹${discount}.`
    };
}

/**
 * Authoritative server-side cart/order price calculation.
 * Never accepts prices, discounts, stock, or totals from client!
 */
async function calculateOrderTotals({
    rawItems = [],
    couponCode = "",
    shippingMethod = "standard",
    giftWrapRequested = false,
    userId = null,
    phone = "",
    strictStock = true
}) {
    const settings = await getSettings();
    const { SiteContent } = require("../models");
    const siteContent = await SiteContent.findOne({ key: "default" }).select("giftWrapping").lean();
    const gwConfig = siteContent?.giftWrapping || { enabled: false, fee: 0, label: "Gift Wrapping with Ribbon" };

    if (!Array.isArray(rawItems) || rawItems.length === 0) {
        return {
            items: [],
            stockErrors: [],
            subtotal: 0,
            itemDiscount: 0,
            couponCode: "",
            couponDiscount: 0,
            couponMessage: "",
            couponValid: false,
            shippingMethod,
            shippingCharge: 0,
            freeShippingThreshold: settings.freeShippingThreshold,
            amountForFreeShipping: settings.freeShippingThreshold,
            taxLabel: settings.taxLabel,
            taxRate: settings.taxEnabled ? settings.taxRate : 0,
            taxAmount: 0,
            grandTotal: 0,
            totalSavings: 0
        };
    }

    // Aggregate duplicate (sku + variantSku) lines cleanly
    const mergedMap = new Map();
    for (const entry of rawItems) {
        const sku = String(entry.sku || "").trim();
        const variantSku = String(entry.variantSku || "").trim();
        const qty = Math.max(1, Math.min(999, Math.floor(Number(entry.quantity) || 0)));
        if (!sku || qty <= 0) continue;
        const key = `${sku}::${variantSku}`;
        mergedMap.set(key, (mergedMap.get(key) || 0) + qty);
    }

    const skus = [...new Set([...mergedMap.keys()].map(k => k.split("::")[0]))];
    const products = await Product.find({ sku: { $in: skus } });
    const prodBySku = new Map(products.map(p => [p.sku, p]));

    const items = [];
    const stockErrors = [];
    let subtotal = 0;
    let itemDiscount = 0;

    for (const [key, qty] of mergedMap.entries()) {
        const [sku, variantSku] = key.split("::");
        const product = prodBySku.get(sku);
        if (!product || !product.isVisible) {
            stockErrors.push({ sku, variantSku, message: `Product (${sku}) is unavailable.` });
            continue;
        }

        let unitPrice = Number(product.price) || 0;
        let mrp = Number(product.mrp) > unitPrice ? Number(product.mrp) : unitPrice;
        let costPrice = Number(product.cost_price) || 0;
        let availableQty = Number(product.quantity) || 0;
        let variantLabel = "";
        let image = (product.images && product.images[0]) || product.img || "";

        if (variantSku) {
            const variant = (product.variants || []).find(v => v.sku === variantSku && v.isActive !== false);
            if (!variant) {
                stockErrors.push({ sku, variantSku, message: `Selected option for "${product.name}" is unavailable.` });
                continue;
            }
            unitPrice = Number(variant.price) || unitPrice;
            mrp = Number(variant.mrp) > unitPrice ? Number(variant.mrp) : unitPrice;
            costPrice = Number(variant.cost_price) || costPrice;
            availableQty = Number(variant.quantity) || 0;
            variantLabel = variant.label || "";
            if (variant.img) image = variant.img;
        }

        if (availableQty < qty) {
            stockErrors.push({
                sku,
                variantSku,
                available: availableQty,
                requested: qty,
                message: availableQty === 0
                    ? `"${product.name}"${variantLabel ? ` (${variantLabel})` : ""} is currently out of stock.`
                    : `Only ${availableQty} unit(s) of "${product.name}"${variantLabel ? ` (${variantLabel})` : ""} available.`
            });
            if (strictStock) continue;
        }

        const effectiveQty = strictStock ? qty : qty;
        const lineTotal = roundMoney(unitPrice * effectiveQty);
        const lineDiscount = roundMoney(Math.max(0, (mrp - unitPrice) * effectiveQty));

        subtotal = roundMoney(subtotal + lineTotal);
        itemDiscount = roundMoney(itemDiscount + lineDiscount);

        items.push({
            product: product._id,
            sku: product.sku,
            slug: product.slug || product.sku,
            variantSku,
            variantLabel,
            name: product.name,
            categorySlug: product.categorySlug || "other-products",
            image,
            unitPrice,
            mrp,
            costPrice,
            availableStock: availableQty,
            quantity: effectiveQty,
            lineTotal,
            lineDiscount,
            inStock: availableQty >= effectiveQty
        });
    }

    // Coupon
    const couponRes = await evaluateCoupon({
        code: couponCode,
        items,
        subtotal,
        userId,
        phone
    });
    const couponDiscount = couponRes.valid ? couponRes.discount : 0;
    const taxableBase = roundMoney(Math.max(0, subtotal - couponDiscount));

    // Shipping
    let shippingCharge = 0;
    const safeMethod = ["standard", "express", "pickup"].includes(shippingMethod) ? shippingMethod : "standard";
    if (safeMethod === "pickup" || items.length === 0) {
        shippingCharge = 0;
    } else if (safeMethod === "express") {
        shippingCharge = roundMoney(settings.expressShippingCharge || 0);
    } else {
        if (settings.freeShippingThreshold > 0 && taxableBase >= settings.freeShippingThreshold) {
            shippingCharge = 0;
        } else {
            shippingCharge = roundMoney(settings.shippingCharge || 0);
        }
    }

    // Gift wrapping (server-side price ONLY — never trusts client!)
    const giftWrapEnabled = Boolean(gwConfig.enabled && giftWrapRequested && items.length > 0);
    const giftWrapFee = giftWrapEnabled ? roundMoney(gwConfig.fee || 0) : 0;

    // Tax (configurable, default off until owner sets GST rate)
    const taxRate = settings.taxEnabled ? Number(settings.taxRate || 0) : 0;
    const taxAmount = taxRate > 0 ? roundMoney((taxableBase * taxRate) / 100) : 0;

    const grandTotal = roundMoney(taxableBase + shippingCharge + giftWrapFee + taxAmount);
    const totalSavings = roundMoney(itemDiscount + couponDiscount);
    const amountForFreeShipping = settings.freeShippingThreshold > 0
        ? roundMoney(Math.max(0, settings.freeShippingThreshold - taxableBase))
        : 0;

    return {
        items,
        stockErrors,
        subtotal,
        itemDiscount,
        couponCode: couponRes.valid ? couponRes.coupon.code : "",
        couponDiscount,
        couponValid: couponRes.valid,
        couponMessage: couponRes.message,
        couponDoc: couponRes.coupon || null,
        shippingMethod: safeMethod,
        shippingCharge,
        giftWrapping: {
            available: Boolean(gwConfig.enabled),
            enabled: giftWrapEnabled,
            fee: giftWrapFee,
            unitFee: roundMoney(gwConfig.fee || 0),
            label: gwConfig.label || "Gift Wrapping with Ribbon",
            description: gwConfig.description || ""
        },
        freeShippingThreshold: settings.freeShippingThreshold,
        amountForFreeShipping,
        taxLabel: settings.taxLabel || "GST",
        taxRate,
        taxAmount,
        grandTotal,
        totalSavings,
        minOrderAmount: settings.minOrderAmount || 0
    };
}

module.exports = { evaluateCoupon, calculateOrderTotals };
