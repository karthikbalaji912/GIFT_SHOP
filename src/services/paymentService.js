const crypto = require("crypto");
const config = require("../config/env");

function isRazorpayConfigured() {
    return Boolean(config.razorpay.keyId && config.razorpay.keySecret);
}

/**
 * Create a live Razorpay order via official REST API (no fake/simulated payments!).
 */
async function createRazorpayOrder({ amountInRupees, receipt, notes = {} }) {
    if (!isRazorpayConfigured()) {
        const err = new Error("Online payment gateway (Razorpay) is not configured yet. Please choose Cash on Delivery or UPI, or configure RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET on the server.");
        err.status = 503;
        err.code = "PAYMENT_GATEWAY_NOT_CONFIGURED";
        throw err;
    }

    const amountPaise = Math.round(Number(amountInRupees) * 100);
    if (!Number.isFinite(amountPaise) || amountPaise < 100) {
        const err = new Error("Order amount must be at least ₹1.00 for online payment.");
        err.status = 400;
        throw err;
    }

    const auth = Buffer.from(`${config.razorpay.keyId}:${config.razorpay.keySecret}`).toString("base64");
    const response = await fetch("https://api.razorpay.com/v1/orders", {
        method: "POST",
        headers: {
            "Authorization": `Basic ${auth}`,
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            amount: amountPaise,
            currency: "INR",
            receipt: String(receipt).slice(0, 40),
            notes
        })
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const err = new Error(data?.error?.description || "Failed to initiate Razorpay payment order.");
        err.status = 502;
        throw err;
    }
    return data;
}

/**
 * Constant-time HMAC-SHA256 verification of Razorpay Checkout signature.
 */
function verifyRazorpayPaymentSignature({ razorpayOrderId, razorpayPaymentId, razorpaySignature }) {
    if (!isRazorpayConfigured()) return false;
    if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) return false;
    const expected = crypto
        .createHmac("sha256", config.razorpay.keySecret)
        .update(`${razorpayOrderId}|${razorpayPaymentId}`)
        .digest("hex");
    try {
        const a = Buffer.from(expected, "utf8");
        const b = Buffer.from(String(razorpaySignature), "utf8");
        return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch {
        return false;
    }
}

/**
 * Constant-time HMAC-SHA256 verification of Razorpay webhook raw body.
 */
function verifyRazorpayWebhookSignature(rawBody, signatureHeader) {
    const secret = config.razorpay.webhookSecret;
    if (!secret || !rawBody || !signatureHeader) return false;
    const expected = crypto
        .createHmac("sha256", secret)
        .update(rawBody)
        .digest("hex");
    try {
        const a = Buffer.from(expected, "utf8");
        const b = Buffer.from(String(signatureHeader), "utf8");
        return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch {
        return false;
    }
}

module.exports = {
    isRazorpayConfigured,
    createRazorpayOrder,
    verifyRazorpayPaymentSignature,
    verifyRazorpayWebhookSignature
};
