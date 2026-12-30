const crypto = require("crypto");
const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const isServerless = Boolean(
    process.env.NETLIFY === "true" ||
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
    process.env.LAMBDA_TASK_ROOT
);
const isProd = process.env.NODE_ENV === "production" || process.env.CONTEXT === "production";
const configErrors = [];

let jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret || jwtSecret.length < 24) {
    if (isProd) {
        configErrors.push("JWT_SECRET must be set (minimum 24 characters) in production environment variables.");
        jwtSecret = "";
    } else {
        // Ephemeral dev-only secret (never hardcoded) so local dev boots safely
        jwtSecret = crypto.randomBytes(48).toString("hex");
        process.env.__FRIENDZ_EPHEMERAL_JWT = "1";
        console.warn("[CONFIG] JWT_SECRET not set in .env — using an ephemeral dev secret (sessions reset on restart). Set JWT_SECRET in .env for persistent logins.");
    }
}

const rawMongoUri = process.env.MONGO_URI || "";
if (!rawMongoUri && isProd) {
    configErrors.push("MONGO_URI must be set in production environment variables (e.g. MongoDB Atlas connection string).");
}

const detectedAppUrl = (
    process.env.APP_URL ||
    process.env.URL ||
    process.env.DEPLOY_PRIME_URL ||
    `http://localhost:${Number(process.env.PORT) || 5000}`
).replace(/\/+$/, "");

const corsOrigins = [
    ...(process.env.CORS_ORIGIN || "").split(",").map(s => s.trim()).filter(Boolean),
    ...(process.env.URL ? [process.env.URL.replace(/\/+$/, "")] : []),
    ...(process.env.DEPLOY_PRIME_URL ? [process.env.DEPLOY_PRIME_URL.replace(/\/+$/, "")] : [])
];

const config = {
    env: process.env.NODE_ENV || (isProd ? "production" : "development"),
    isProd,
    isServerless,
    configErrors,
    port: Number(process.env.PORT) || 5000,
    appUrl: detectedAppUrl,
    corsOrigins: [...new Set(corsOrigins)],
    mongoUri: rawMongoUri || (isProd ? "" : "mongodb://localhost:27017/friendz_shop"),
    jwtSecret,
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || "7d",
    cookieSecure: process.env.COOKIE_SECURE === "true" || isProd,
    defaultShopName: process.env.DEFAULT_SHOP_NAME || "glory",
    storeName: process.env.STORE_NAME || "FRIENDZ GIFT SHOP",
    telegram: {
        token: process.env.TELEGRAM_BOT_TOKEN || process.env.BOT_TOKEN || "",
        chatId: process.env.TELEGRAM_CHAT_ID || process.env.CHAT_ID || "",
        sendStartupNotice: process.env.TELEGRAM_SEND_STARTUP_NOTICE === "true"
    },
    razorpay: {
        keyId: process.env.RAZORPAY_KEY_ID || "",
        keySecret: process.env.RAZORPAY_KEY_SECRET || "",
        webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || ""
    },
    cloudinary: {
        cloudName: process.env.CLOUDINARY_CLOUD_NAME || "",
        apiKey: process.env.CLOUDINARY_API_KEY || "",
        apiSecret: process.env.CLOUDINARY_API_SECRET || "",
        folder: process.env.CLOUDINARY_FOLDER || "friendz-gift-shop"
    },
    smtp: {
        host: process.env.SMTP_HOST || "",
        port: Number(process.env.SMTP_PORT) || 587,
        user: process.env.SMTP_USER || "",
        pass: process.env.SMTP_PASS || "",
        from: process.env.SMTP_FROM || ""
    },
    defaults: {
        upiId: process.env.UPI_ID || "",
        supportEmail: process.env.SUPPORT_EMAIL || "",
        supportPhone: process.env.SUPPORT_PHONE || "",
        whatsappNumber: process.env.WHATSAPP_NUMBER || "918838632600",
        storeAddress: process.env.STORE_ADDRESS || "",
        gstNumber: process.env.GST_NUMBER || ""
    }
};

module.exports = config;
