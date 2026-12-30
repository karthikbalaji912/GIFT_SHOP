const express = require("express");
const crypto = require("crypto");
const { Order, Cart, Coupon, Payment, ReturnRequest } = require("../models");
const { requireAuth, optionalAuth } = require("../middleware/auth");
const { orderLimiter } = require("../middleware/rateLimit");
const { calculateOrderTotals } = require("../services/pricingService");
const { deductInventoryForOrder, restoreInventoryForOrder } = require("../services/inventoryService");
const { isRazorpayConfigured, createRazorpayOrder, verifyRazorpayPaymentSignature, verifyRazorpayWebhookSignature } = require("../services/paymentService");
const { generateInvoicePdf } = require("../services/invoiceService");
const { sendNewOrderAlert, sendPaymentSuccessAlert, sendOrderCancelledAlert } = require("../services/telegramService");
const { getSettings } = require("../services/settingsService");
const { getISTDateString } = require("../utils/format");
const { sanitizeString, isValidEmail, isValidPhone, isValidPincode } = require("../utils/validators");
const config = require("../config/env");

const router = express.Router();

function generateOrderNumber() {
    const d = getISTDateString().replace(/-/g, "");
    const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
    return `FRZ-${d}-${rand}`;
}

async function incrementCouponUsage(order) {
    if (!order.couponCode || order.couponCounted) return;
    const locked = await Order.findOneAndUpdate(
        { _id: order._id, couponCounted: false },
        { $set: { couponCounted: true } }
    );
    if (!locked) return;

    const coupon = await Coupon.findOne({ code: order.couponCode });
    if (!coupon) return;
    coupon.usedCount = (coupon.usedCount || 0) + 1;
    const userId = order.user;
    const phone = order.customer?.phone || "";
    const existing = coupon.usageByUser.find(
        u => (userId && u.user && String(u.user) === String(userId)) || (phone && u.phone === phone)
    );
    if (existing) {
        existing.count += 1;
    } else {
        coupon.usageByUser.push({ user: userId || undefined, phone, count: 1 });
    }
    await coupon.save();
}

// POST /api/orders — Place a new order (supports logged-in & guest checkout)
router.post("/", optionalAuth, orderLimiter, async (req, res, next) => {
    try {
        const settings = await getSettings();

        // Check store-closed policy
        if (!settings.isShopOpen && !settings.allowOrdersWhenClosed) {
            return res.status(503).json({
                code: "STORE_CLOSED",
                message: settings.closedMessage || "The store is currently closed and not accepting orders right now."
            });
        }

        // Duplicate submission protection via idempotencyKey
        const idempotencyKey = sanitizeString(req.headers["idempotency-key"] || req.body.idempotencyKey || "", 120);
        if (idempotencyKey) {
            const existingOrder = await Order.findOne({ idempotencyKey });
            if (existingOrder) {
                return res.status(200).json({
                    duplicate: true,
                    message: "Order already submitted.",
                    order: existingOrder
                });
            }
        }

        // Validate customer info
        const custName = sanitizeString(req.body.customer?.name || req.user?.name || "", 100);
        const custEmail = sanitizeString(req.body.customer?.email || req.user?.email || "", 160).toLowerCase();
        const custPhone = sanitizeString(req.body.customer?.phone || req.user?.phone || "", 20);

        if (!custName || custName.length < 2) return res.status(400).json({ message: "Customer full name is required." });
        if (!isValidPhone(custPhone)) return res.status(400).json({ message: "Valid 10-digit mobile number is required." });
        if (custEmail && !isValidEmail(custEmail)) return res.status(400).json({ message: "Please provide a valid email address." });

        // Validate delivery address
        const addr = req.body.shippingAddress || {};
        const shippingAddress = {
            fullName: sanitizeString(addr.fullName || custName, 100),
            phone: sanitizeString(addr.phone || custPhone, 20),
            line1: sanitizeString(addr.line1, 200),
            line2: sanitizeString(addr.line2, 200),
            landmark: sanitizeString(addr.landmark, 150),
            city: sanitizeString(addr.city, 80),
            state: sanitizeString(addr.state, 80),
            pincode: sanitizeString(addr.pincode, 10)
        };

        const shippingMethod = ["standard", "express", "pickup"].includes(req.body.shippingMethod)
            ? req.body.shippingMethod
            : "standard";

        if (shippingMethod !== "pickup") {
            if (!shippingAddress.line1 || !shippingAddress.city || !shippingAddress.state) {
                return res.status(400).json({ message: "Complete delivery address is required." });
            }
            if (!isValidPincode(shippingAddress.pincode)) {
                return res.status(400).json({ message: "Please enter a valid 6-digit Indian PIN code." });
            }
            if (!settings.allowAllPincodes && !settings.serviceablePincodes.includes(shippingAddress.pincode)) {
                return res.status(400).json({ message: `Sorry, delivery is currently unavailable for PIN code ${shippingAddress.pincode}.` });
            }
        } else {
            shippingAddress.line1 = shippingAddress.line1 || "Store Pickup";
            shippingAddress.city = shippingAddress.city || "Local";
            shippingAddress.state = shippingAddress.state || "India";
            shippingAddress.pincode = shippingAddress.pincode || "000000";
        }

        // Validate payment method
        const paymentMethod = String(req.body.paymentMethod || "").toUpperCase();
        if (!["COD", "UPI", "RAZORPAY"].includes(paymentMethod)) {
            return res.status(400).json({ message: "Please select a valid payment method (COD, UPI, or Online)." });
        }
        if (paymentMethod === "COD" && !settings.codEnabled) {
            return res.status(400).json({ message: "Cash on Delivery is currently disabled." });
        }
        if (paymentMethod === "UPI" && (!settings.upiEnabled || !settings.upiId)) {
            return res.status(400).json({ message: "UPI payment is not configured yet. Please select Cash on Delivery." });
        }
        if (paymentMethod === "RAZORPAY" && !isRazorpayConfigured()) {
            return res.status(503).json({
                code: "PAYMENT_GATEWAY_NOT_CONFIGURED",
                message: "Online payment gateway (Razorpay) is not configured yet. Please choose Cash on Delivery or configure RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET."
            });
        }

        // Resolve cart items (prefer explicit items list for guests; fallback to DB cart for logged-in)
        let rawItems = Array.isArray(req.body.items) ? req.body.items : [];
        if (rawItems.length === 0 && req.user) {
            const dbCart = await Cart.findOne({ user: req.user._id });
            if (dbCart) rawItems = dbCart.items;
        }
        if (rawItems.length === 0) {
            return res.status(400).json({ message: "Your cart is empty." });
        }

        const couponCode = sanitizeString(req.body.couponCode || "", 40).toUpperCase();
        const giftWrapRequested = Boolean(req.body.giftWrapRequested);
        const giftMessage = sanitizeString(req.body.giftMessage || "", 400);
        const totals = await calculateOrderTotals({
            rawItems,
            couponCode,
            shippingMethod,
            giftWrapRequested,
            userId: req.user?._id || null,
            phone: custPhone,
            strictStock: true
        });

        if (totals.stockErrors.length > 0) {
            return res.status(409).json({
                message: totals.stockErrors[0].message,
                stockErrors: totals.stockErrors
            });
        }
        if (totals.items.length === 0) {
            return res.status(400).json({ message: "No valid purchasable items in your cart." });
        }
        if (couponCode && !totals.couponValid) {
            return res.status(400).json({ message: totals.couponMessage || "Coupon is no longer valid." });
        }
        if (settings.minOrderAmount > 0 && totals.subtotal < settings.minOrderAmount) {
            return res.status(400).json({ message: `Minimum order amount is ₹${settings.minOrderAmount}.` });
        }
        if (paymentMethod === "COD" && settings.codMaxAmount > 0 && totals.grandTotal > settings.codMaxAmount) {
            return res.status(400).json({ message: `Cash on Delivery is available up to ₹${settings.codMaxAmount}.` });
        }

        // Prepare order number & initial payment status
        const orderNumber = generateOrderNumber();
        const upiRef = paymentMethod === "UPI" ? sanitizeString(req.body.upiRef || "", 80) : "";
        let paymentStatus = "pending";
        if (paymentMethod === "UPI") {
            paymentStatus = upiRef ? "awaiting_verification" : "pending";
        }

        // Create Razorpay order BEFORE saving local order if online payment selected
        let razorpayOrder = null;
        if (paymentMethod === "RAZORPAY") {
            razorpayOrder = await createRazorpayOrder({
                amountInRupees: totals.grandTotal,
                receipt: orderNumber,
                notes: { orderNumber, customerPhone: custPhone }
            });
        }

        const order = await Order.create({
            shop_name: config.defaultShopName,
            orderNumber,
            idempotencyKey: idempotencyKey || undefined,
            user: req.user?._id || null,
            customer: { name: custName, email: custEmail, phone: custPhone },
            shippingAddress,
            items: totals.items.map(i => ({
                product: i.product,
                sku: i.sku,
                variantSku: i.variantSku,
                variantLabel: i.variantLabel,
                name: i.name,
                image: i.image,
                unitPrice: i.unitPrice,
                mrp: i.mrp,
                costPrice: i.costPrice,
                quantity: i.quantity,
                lineTotal: i.lineTotal,
                lineDiscount: i.lineDiscount
            })),
            subtotal: totals.subtotal,
            itemDiscount: totals.itemDiscount,
            couponCode: totals.couponCode,
            couponDiscount: totals.couponDiscount,
            shippingMethod: totals.shippingMethod,
            shippingCharge: totals.shippingCharge,
            taxLabel: totals.taxLabel,
            taxRate: totals.taxRate,
            taxAmount: totals.taxAmount,
            grandTotal: totals.grandTotal,
            paymentMethod,
            paymentStatus,
            paymentDetails: {
                razorpayOrderId: razorpayOrder?.id || "",
                upiRef
            },
            status: "Order Placed",
            statusHistory: [{
                status: "Order Placed",
                note: paymentMethod === "RAZORPAY" ? "Awaiting online payment confirmation" : `Order placed via ${paymentMethod}`,
                changedBy: req.user ? req.user.email : "guest"
            }],
            customerNote: sanitizeString(req.body.customerNote || "", 500),
            giftMessage,
            giftWrapping: {
                enabled: Boolean(totals.giftWrapping?.enabled),
                fee: totals.giftWrapping?.fee || 0,
                label: totals.giftWrapping?.label || ""
            },
            orderDate: getISTDateString()
        });

        // Atomic exact-once stock reservation/deduction for COD/UPI (or policy=order_placed)
        if (paymentMethod !== "RAZORPAY") {
            try {
                await deductInventoryForOrder(order._id, req.user ? req.user.email : "guest");
                await incrementCouponUsage(order);
            } catch (stockErr) {
                // Roll back order cleanly if concurrent purchase grabbed the last unit!
                await Order.deleteOne({ _id: order._id });
                return res.status(409).json({ message: stockErr.message || "One or more items just went out of stock." });
            }

            // Record pending/completed payment ledger entry only for non-RAZORPAY COD/UPI after admin confirms or track here
            await Payment.create({
                shop_name: config.defaultShopName,
                type: paymentMethod,
                amount: order.grandTotal,
                employee: custName,
                order: order._id,
                orderNumber: order.orderNumber,
                reference: upiRef,
                source: "online_order",
                status: "pending",
                notes: `Online order ${order.orderNumber}`
            }).catch(() => {});

            // Clear logged-in cart
            if (req.user) {
                await Cart.findOneAndUpdate({ user: req.user._id }, { $set: { items: [], couponCode: "" } }).catch(() => {});
            }

            // Notify store owner on Telegram
            const freshOrder = await Order.findById(order._id);
            sendNewOrderAlert(freshOrder).catch(() => {});

            return res.status(201).json({
                message: "Order placed successfully!",
                order: freshOrder
            });
        }

        // For RAZORPAY: return order & razorpayOrder so browser can open Checkout modal.
        // Stock deduction happens on verified payment signature or webhook (prevents unpaid stock locks).
        res.status(201).json({
            message: "Payment initiated. Complete payment to confirm your order.",
            order,
            razorpay: {
                keyId: config.razorpay.keyId,
                orderId: razorpayOrder.id,
                amount: razorpayOrder.amount,
                currency: razorpayOrder.currency || "INR"
            }
        });
    } catch (err) {
        next(err);
    }
});

// POST /api/orders/verify-payment — Server-side Razorpay signature verification
router.post("/verify-payment", optionalAuth, async (req, res, next) => {
    try {
        const orderNumber = sanitizeString(req.body.orderNumber || "", 40);
        const razorpayOrderId = sanitizeString(req.body.razorpay_order_id || "", 100);
        const razorpayPaymentId = sanitizeString(req.body.razorpay_payment_id || "", 100);
        const razorpaySignature = sanitizeString(req.body.razorpay_signature || "", 200);

        if (!isRazorpayConfigured()) {
            return res.status(503).json({ message: "Payment gateway is not configured on server." });
        }

        const valid = verifyRazorpayPaymentSignature({ razorpayOrderId, razorpayPaymentId, razorpaySignature });
        if (!valid) {
            await Order.updateOne(
                { orderNumber, "paymentDetails.razorpayOrderId": razorpayOrderId },
                { $set: { paymentStatus: "failed", "paymentDetails.failureReason": "Signature verification failed" } }
            );
            return res.status(400).json({ message: "Payment signature verification failed." });
        }

        const order = await Order.findOne({ orderNumber, "paymentDetails.razorpayOrderId": razorpayOrderId });
        if (!order) return res.status(404).json({ message: "Order not found." });

        // Idempotent replay handling
        if (order.paymentStatus === "paid") {
            return res.json({ message: "Payment already verified.", order });
        }

        order.paymentStatus = "paid";
        order.paymentDetails.razorpayPaymentId = razorpayPaymentId;
        order.paymentDetails.razorpaySignature = razorpaySignature;
        order.paymentDetails.verifiedAt = new Date();
        order.paymentDetails.verifiedBy = "razorpay_signature";
        if (order.status === "Order Placed") {
            order.status = "Confirmed";
            order.statusHistory.push({ status: "Confirmed", note: `Payment verified (${razorpayPaymentId})`, changedBy: "razorpay" });
        }
        await order.save();

        await deductInventoryForOrder(order._id, "razorpay_verified").catch(err => {
            console.error("[ORDER] Post-payment stock deduction issue:", err.message);
            order.internalNotes.push({ note: `ALERT: Stock deduction issue after payment: ${err.message}`, author: "system" });
            return order.save();
        });
        await incrementCouponUsage(order);

        await Payment.create({
            shop_name: config.defaultShopName,
            type: "RAZORPAY",
            amount: order.grandTotal,
            employee: order.customer.name,
            order: order._id,
            orderNumber: order.orderNumber,
            reference: razorpayPaymentId,
            source: "online_order",
            status: "completed",
            notes: `Razorpay payment verified for ${order.orderNumber}`
        }).catch(() => {});

        if (order.user) {
            await Cart.findOneAndUpdate({ user: order.user }, { $set: { items: [], couponCode: "" } }).catch(() => {});
        }

        sendNewOrderAlert(order).catch(() => {});
        sendPaymentSuccessAlert(order, razorpayPaymentId).catch(() => {});

        res.json({ message: "Payment verified and order confirmed!", order });
    } catch (err) {
        next(err);
    }
});

// POST /api/orders/webhook/razorpay — Idempotent webhook handler (raw body captured in server.js)
router.post("/webhook/razorpay", async (req, res) => {
    try {
        const sig = req.headers["x-razorpay-signature"];
        const rawBody = req.rawBody || "";
        if (!verifyRazorpayWebhookSignature(rawBody, sig)) {
            return res.status(400).json({ message: "Invalid webhook signature" });
        }

        const payload = req.body || {};
        const event = payload.event;
        const paymentEntity = payload?.payload?.payment?.entity;
        if (!paymentEntity) return res.json({ ok: true });

        const rzpOrderId = paymentEntity.order_id;
        const rzpPaymentId = paymentEntity.id;

        const order = await Order.findOne({ "paymentDetails.razorpayOrderId": rzpOrderId });
        if (!order) return res.json({ ok: true, ignored: "order_not_found" });

        if (event === "payment.captured") {
            if (order.paymentStatus === "paid") {
                // Duplicate webhook: safely ignore!
                return res.json({ ok: true, duplicate: true });
            }
            order.paymentStatus = "paid";
            order.paymentDetails.razorpayPaymentId = rzpPaymentId;
            order.paymentDetails.verifiedAt = new Date();
            order.paymentDetails.verifiedBy = "razorpay_webhook";
            if (order.status === "Order Placed") {
                order.status = "Confirmed";
                order.statusHistory.push({ status: "Confirmed", note: `Captured via webhook (${rzpPaymentId})`, changedBy: "razorpay_webhook" });
            }
            await order.save();
            await deductInventoryForOrder(order._id, "razorpay_webhook").catch(err => {
                order.internalNotes.push({ note: `Webhook stock issue: ${err.message}`, author: "system" });
                return order.save();
            });
            await incrementCouponUsage(order);
            await Payment.findOneAndUpdate(
                { order: order._id, reference: rzpPaymentId },
                {
                    $setOnInsert: {
                        shop_name: config.defaultShopName,
                        type: "RAZORPAY",
                        amount: order.grandTotal,
                        employee: order.customer.name,
                        order: order._id,
                        orderNumber: order.orderNumber,
                        reference: rzpPaymentId,
                        source: "online_order",
                        status: "completed"
                    }
                },
                { upsert: true }
            ).catch(() => {});
            sendPaymentSuccessAlert(order, rzpPaymentId).catch(() => {});
        } else if (event === "payment.failed" && order.paymentStatus !== "paid") {
            order.paymentStatus = "failed";
            order.paymentDetails.failureReason = paymentEntity.error_description || "Payment failed";
            await order.save();
        }
        res.json({ ok: true });
    } catch (err) {
        console.error("[WEBHOOK] Razorpay error:", err.message);
        res.status(500).json({ message: "Webhook processing error" });
    }
});

// GET /api/orders/my — customer's orders
router.get("/my", requireAuth, async (req, res, next) => {
    try {
        const orders = await Order.find({
            $or: [{ user: req.user._id }, { "customer.email": req.user.email }]
        }).sort({ createdAt: -1 }).lean();
        res.json(orders);
    } catch (err) {
        next(err);
    }
});

// GET /api/orders/track?orderNumber=...&phone=... — public tracking (requires BOTH orderNumber + phone!)
router.get("/track", async (req, res, next) => {
    try {
        const orderNumber = sanitizeString(req.query.orderNumber || "", 40).toUpperCase();
        const phone = sanitizeString(req.query.phone || "", 20).replace(/\D/g, "").slice(-10);
        if (!orderNumber || phone.length < 10) {
            return res.status(400).json({ message: "Please provide both your Order ID and 10-digit mobile number." });
        }
        const order = await Order.findOne({ orderNumber });
        if (!order) return res.status(404).json({ message: "Order not found. Please check your Order ID." });
        const orderPhone = String(order.customer?.phone || "").replace(/\D/g, "").slice(-10);
        if (orderPhone !== phone) {
            return res.status(404).json({ message: "Order details do not match this mobile number." });
        }
        res.json(order);
    } catch (err) {
        next(err);
    }
});

// GET /api/orders/:orderNumber — owner or admin
router.get("/:orderNumber", requireAuth, async (req, res, next) => {
    try {
        const order = await Order.findOne({ orderNumber: sanitizeString(req.params.orderNumber, 40) });
        if (!order) return res.status(404).json({ message: "Order not found." });
        const isOwner = (order.user && String(order.user) === String(req.user._id)) || order.customer?.email === req.user.email;
        const isAdmin = ["admin", "staff"].includes(req.user.role);
        if (!isOwner && !isAdmin) return res.status(403).json({ message: "Access denied." });
        res.json(order);
    } catch (err) {
        next(err);
    }
});

// GET /api/orders/:orderNumber/invoice — PDF invoice download (owner/admin OR matching phone query)
router.get("/:orderNumber/invoice", optionalAuth, async (req, res, next) => {
    try {
        const order = await Order.findOne({ orderNumber: sanitizeString(req.params.orderNumber, 40) });
        if (!order) return res.status(404).json({ message: "Order not found." });

        const isAdmin = req.user && ["admin", "staff"].includes(req.user.role);
        const isOwner = req.user && ((order.user && String(order.user) === String(req.user._id)) || order.customer?.email === req.user.email);
        const phoneQuery = sanitizeString(req.query.phone || "", 20).replace(/\D/g, "").slice(-10);
        const orderPhone = String(order.customer?.phone || "").replace(/\D/g, "").slice(-10);
        const phoneMatch = phoneQuery.length === 10 && phoneQuery === orderPhone;

        if (!isAdmin && !isOwner && !phoneMatch) {
            return res.status(403).json({ message: "Please sign in or verify your phone number to download this invoice." });
        }
        await generateInvoicePdf(order, res);
    } catch (err) {
        next(err);
    }
});

// POST /api/orders/:orderNumber/cancel — customer cancels eligible order & restores stock atomically!
router.post("/:orderNumber/cancel", requireAuth, async (req, res, next) => {
    try {
        const reason = sanitizeString(req.body.reason || "Cancelled by customer", 300);
        const order = await Order.findOne({ orderNumber: sanitizeString(req.params.orderNumber, 40) });
        if (!order) return res.status(404).json({ message: "Order not found." });

        const isOwner = (order.user && String(order.user) === String(req.user._id)) || order.customer?.email === req.user.email;
        if (!isOwner && req.user.role !== "admin") return res.status(403).json({ message: "Access denied." });

        if (!["Order Placed", "Confirmed", "Processing"].includes(order.status)) {
            return res.status(400).json({ message: `Orders in "${order.status}" status cannot be cancelled self-service. Please contact support.` });
        }

        order.status = "Cancelled";
        order.cancelReason = reason;
        order.cancelledAt = new Date();
        order.statusHistory.push({ status: "Cancelled", note: reason, changedBy: req.user.email });
        await order.save();

        await restoreInventoryForOrder(order._id, req.user.email, reason);
        sendOrderCancelledAlert(order, reason).catch(() => {});

        res.json({ message: "Order cancelled and stock restored.", order });
    } catch (err) {
        next(err);
    }
});

// POST /api/orders/:orderNumber/return — request return on delivered order
router.post("/:orderNumber/return", requireAuth, async (req, res, next) => {
    try {
        const reason = sanitizeString(req.body.reason || "", 800);
        if (!reason || reason.length < 5) return res.status(400).json({ message: "Please explain the reason for return." });

        const order = await Order.findOne({ orderNumber: sanitizeString(req.params.orderNumber, 40) });
        if (!order) return res.status(404).json({ message: "Order not found." });

        const isOwner = (order.user && String(order.user) === String(req.user._id)) || order.customer?.email === req.user.email;
        if (!isOwner) return res.status(403).json({ message: "Access denied." });
        if (order.status !== "Delivered") {
            return res.status(400).json({ message: "Returns can only be requested for delivered orders." });
        }

        const existingReq = await ReturnRequest.findOne({ order: order._id, status: { $in: ["requested", "approved"] } });
        if (existingReq) return res.status(409).json({ message: "A return request is already open for this order." });

        const rr = await ReturnRequest.create({
            order: order._id,
            orderNumber: order.orderNumber,
            user: req.user._id,
            type: "return",
            reason,
            requestedAmount: order.grandTotal
        });

        order.status = "Return Requested";
        order.returnReason = reason;
        order.statusHistory.push({ status: "Return Requested", note: reason, changedBy: req.user.email });
        await order.save();

        res.status(201).json({ message: "Return request submitted. Our team will review it shortly.", returnRequest: rr });
    } catch (err) {
        next(err);
    }
});

module.exports = router;
