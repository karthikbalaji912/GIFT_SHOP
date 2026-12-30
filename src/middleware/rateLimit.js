const rateLimit = require("express-rate-limit");

// Extract client IP safely behind Netlify / reverse proxies without throwing validation errors
function getClientKey(req) {
    const nfIp = req.headers["x-nf-client-connection-ip"];
    if (nfIp) return String(nfIp).trim();
    const fwd = req.headers["x-forwarded-for"];
    if (fwd) return String(fwd).split(",")[0].trim();
    return req.ip || req.socket?.remoteAddress || "unknown";
}

const commonOpts = {
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: getClientKey,
    validate: false
};

const apiLimiter = rateLimit({
    ...commonOpts,
    windowMs: 15 * 60 * 1000,
    max: 600,
    message: { message: "Too many requests from this IP. Please slow down and try again shortly." }
});

const authLimiter = rateLimit({
    ...commonOpts,
    windowMs: 15 * 60 * 1000,
    max: 30,
    message: { message: "Too many login or registration attempts. Please try again in 15 minutes." }
});

const orderLimiter = rateLimit({
    ...commonOpts,
    windowMs: 10 * 60 * 1000,
    max: 30,
    message: { message: "Too many order attempts. Please wait a moment and try again." }
});

const publicFormLimiter = rateLimit({
    ...commonOpts,
    windowMs: 15 * 60 * 1000,
    max: 20,
    message: { message: "Too many submissions. Please try again later." }
});

module.exports = { apiLimiter, authLimiter, orderLimiter, publicFormLimiter };
