const path = require("path");
const dns = require("dns");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");

dns.setDefaultResultOrder("ipv4first");

const config = require("./src/config/env");
const { connectDB, getDbStatus } = require("./src/config/db");
const { getStorageStatus } = require("./src/services/storageService");
const { apiLimiter } = require("./src/middleware/rateLimit");
const { notFoundHandler, errorHandler } = require("./src/middleware/errorHandler");
const { stripMongoOperators } = require("./src/utils/validators");
const { sendStartupNoticeIfEnabled } = require("./src/services/telegramService");

const authRoutes = require("./src/routes/authRoutes");
const catalogRoutes = require("./src/routes/catalogRoutes");
const cartRoutes = require("./src/routes/cartRoutes");
const wishlistRoutes = require("./src/routes/wishlistRoutes");
const orderRoutes = require("./src/routes/orderRoutes");
const supportRoutes = require("./src/routes/supportRoutes");
const legacyRoutes = require("./src/routes/legacyRoutes");
const adminRoutes = require("./src/routes/adminRoutes");
const { publicBrandRouter, adminBrandRouter } = require("./src/routes/brandRoutes");
const { publicWaRouter, adminWaRouter } = require("./src/routes/whatsappRoutes");

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);

// Security headers with CSP tuned for plain HTML/JS + fonts + QR scanner + Chart.js + Razorpay
app.use(helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: [
                "'self'",
                "'unsafe-inline'",
                "https://cdn.jsdelivr.net",
                "https://unpkg.com",
                "https://checkout.razorpay.com"
            ],
            scriptSrcAttr: ["'unsafe-inline'"],
            styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
            fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
            imgSrc: ["'self'", "data:", "blob:", "https:"],
            connectSrc: ["'self'", "https://api.razorpay.com", "https://lumberjack.razorpay.com"],
            frameSrc: ["'self'", "https://api.razorpay.com", "https://checkout.razorpay.com"],
            mediaSrc: ["'self'", "blob:"],
            objectSrc: ["'none'"],
            baseUri: ["'self'"]
        }
    }
}));

// Restricted CORS policy
const allowedOrigins = new Set([
    config.appUrl,
    `http://localhost:${config.port}`,
    `http://127.0.0.1:${config.port}`,
    ...config.corsOrigins
]);
app.use(cors({
    origin: (origin, callback) => {
        if (!origin) return callback(null, true); // same-origin / curl / server-to-server
        if (allowedOrigins.has(origin)) return callback(null, true);
        if (!config.isProd && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
            return callback(null, true);
        }
        return callback(new Error("CORS origin not permitted."));
    },
    credentials: true
}));

// Body parsing with rawBody preserved for Razorpay & WhatsApp webhook signature verification
app.use(express.json({
    limit: "1mb",
    verify: (req, res, buf) => {
        const pathOnly = (req.originalUrl || req.url || "").split("?")[0];
        if (pathOnly === "/api/orders/webhook/razorpay" || pathOnly === "/api/whatsapp/webhook") {
            req.rawBody = buf.toString("utf8");
        }
    }
}));
app.use(express.urlencoded({ extended: false, limit: "1mb" }));

// Strip MongoDB `$` and `.` operator keys from incoming JSON bodies (Express 5-safe)
app.use((req, res, next) => {
    if (req._bodyParseError) return next(req._bodyParseError);
    if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) {
        req.body = stripMongoOperators(req.body);
    }
    next();
});

// Rate limit API traffic & prevent Netlify/CDN from publicly caching private API responses
app.use("/api", (req, res, next) => {
    res.setHeader("Cache-Control", "no-store, private");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Vary", "Origin, Cookie, Authorization");
    next();
});
app.use("/api/", apiLimiter);

// Safe static serving (NEVER exposes .env, server.js, backups/, or .git!)
if (!config.isServerless) {
    app.use("/uploads", express.static(path.resolve(__dirname, "uploads"), {
        dotfiles: "deny",
        index: false,
        maxAge: "7d"
    }));
}
app.use(express.static(path.resolve(__dirname, "public"), {
    dotfiles: "deny",
    maxAge: config.isProd ? "1d" : "0"
}));

// Health check (always responds even before DB connects or if prod env vars are missing)
app.get("/api/health", (req, res) => {
    const healthy = config.configErrors.length === 0;
    res.status(healthy ? 200 : 503).json({
        status: healthy ? "ok" : "degraded",
        service: "friendz-stationery-shop",
        version: "2.0.0",
        environment: config.env,
        serverless: config.isServerless,
        db: getDbStatus(),
        storage: getStorageStatus(),
        ...(healthy ? {} : { configErrors: config.configErrors }),
        timestamp: new Date().toISOString()
    });
});

// Lazy config & MongoDB readiness middleware for serverless invocations (no-op when already connected locally)
app.use("/api", async (req, res, next) => {
    if (req.path === "/health" || (req.method === "GET" && req.path === "/whatsapp/webhook")) {
        return next();
    }
    if (config.configErrors.length > 0) {
        return res.status(503).json({
            code: "CONFIG_ERROR",
            message: config.configErrors.join(" "),
            errors: config.configErrors
        });
    }
    try {
        await connectDB();
        return next();
    } catch (err) {
        err.status = err.status || 503;
        return next(err);
    }
});

// API Routes
app.use("/api/auth", authRoutes);
app.use("/api/catalog", catalogRoutes);
app.use("/api/cart", cartRoutes);
app.use("/api/wishlist", wishlistRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/brand", publicBrandRouter);
app.use("/api/whatsapp", publicWaRouter);
app.use("/api/admin/brand", adminBrandRouter);
app.use("/api/admin/whatsapp", adminWaRouter);
app.use("/api/admin", adminRoutes);
app.use("/api", supportRoutes);
app.use("/api", legacyRoutes);

// SEO sitemap alias
app.get("/sitemap.xml", (req, res) => res.redirect(301, "/api/seo/sitemap.xml"));

// Preserve legacy bookmark route -> redirect to new dedicated Admin Dashboard
app.get("/stationary.html", (req, res) => res.redirect(302, "/admin/index.html"));
app.get("/admin", (req, res) => res.redirect(302, "/admin/index.html"));

// Friendly clean URL aliases
app.get("/collections/:slug", (req, res) => res.sendFile(path.resolve(__dirname, "public/shop.html")));
app.get("/shop", (req, res) => res.sendFile(path.resolve(__dirname, "public/shop.html")));
app.get("/product/:slug", (req, res) => res.sendFile(path.resolve(__dirname, "public/product.html")));
app.get("/cart", (req, res) => res.sendFile(path.resolve(__dirname, "public/cart.html")));
app.get("/checkout", (req, res) => res.sendFile(path.resolve(__dirname, "public/checkout.html")));
app.get("/account", (req, res) => res.sendFile(path.resolve(__dirname, "public/account.html")));
app.get("/wishlist", (req, res) => res.sendFile(path.resolve(__dirname, "public/wishlist.html")));
app.get("/orders", (req, res) => res.sendFile(path.resolve(__dirname, "public/orders.html")));
app.get("/track-order", (req, res) => res.sendFile(path.resolve(__dirname, "public/track-order.html")));
app.get("/contact", (req, res) => res.sendFile(path.resolve(__dirname, "public/contact.html")));
app.get("/faq", (req, res) => res.sendFile(path.resolve(__dirname, "public/faq.html")));
app.get("/policies", (req, res) => res.sendFile(path.resolve(__dirname, "public/policies.html")));

// Error handlers
app.use(notFoundHandler);
app.use(errorHandler);

async function start() {
    await connectDB();
    app.listen(config.port, () => {
        console.log(`[SERVER] FRIENDZ GIFT SHOP running at http://localhost:${config.port}`);
        console.log(`[SERVER] Customer Storefront: http://localhost:${config.port}/`);
        console.log(`[SERVER] Admin Dashboard:     http://localhost:${config.port}/admin/`);
        sendStartupNoticeIfEnabled().catch(() => {});
    });
}

if (require.main === module) {
    start().catch(err => {
        console.error("[SERVER] Fatal startup error:", err);
        process.exit(1);
    });
}

module.exports = { app, start };
