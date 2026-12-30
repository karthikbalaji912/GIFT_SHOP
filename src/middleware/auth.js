const jwt = require("jsonwebtoken");
const config = require("../config/env");
const { User } = require("../models");

const COOKIE_NAME = "friendz_token";

function signToken(user) {
    return jwt.sign(
        { sub: String(user._id), role: user.role, email: user.email },
        config.jwtSecret,
        { expiresIn: config.jwtExpiresIn }
    );
}

function parseCookies(header) {
    const out = {};
    if (!header) return out;
    header.split(";").forEach(pair => {
        const idx = pair.indexOf("=");
        if (idx === -1) return;
        const k = pair.slice(0, idx).trim();
        const v = pair.slice(idx + 1).trim();
        out[k] = decodeURIComponent(v);
    });
    return out;
}

function extractToken(req) {
    const auth = req.headers.authorization;
    if (auth && auth.startsWith("Bearer ")) {
        return auth.slice(7).trim();
    }
    const cookies = parseCookies(req.headers.cookie);
    return cookies[COOKIE_NAME] || null;
}

function setAuthCookie(res, token) {
    const maxAgeMs = 7 * 24 * 60 * 60 * 1000;
    const parts = [
        `${COOKIE_NAME}=${encodeURIComponent(token)}`,
        `Path=/`,
        `HttpOnly`,
        `SameSite=Lax`,
        `Max-Age=${Math.floor(maxAgeMs / 1000)}`
    ];
    if (config.cookieSecure) parts.push("Secure");
    res.setHeader("Set-Cookie", parts.join("; "));
}

function clearAuthCookie(res) {
    const parts = [
        `${COOKIE_NAME}=`,
        `Path=/`,
        `HttpOnly`,
        `SameSite=Lax`,
        `Max-Age=0`
    ];
    if (config.cookieSecure) parts.push("Secure");
    res.setHeader("Set-Cookie", parts.join("; "));
}

async function optionalAuth(req, res, next) {
    try {
        const token = extractToken(req);
        if (!token) return next();
        const decoded = jwt.verify(token, config.jwtSecret);
        const user = await User.findById(decoded.sub);
        if (user && user.isActive) {
            req.user = user;
        }
    } catch {
        // Ignore invalid/expired token for optional routes
    }
    next();
}

async function requireAuth(req, res, next) {
    try {
        const token = extractToken(req);
        if (!token) {
            return res.status(401).json({ message: "Authentication required. Please sign in." });
        }
        const decoded = jwt.verify(token, config.jwtSecret);
        const user = await User.findById(decoded.sub);
        if (!user) {
            return res.status(401).json({ message: "Account not found. Please sign in again." });
        }
        if (!user.isActive) {
            return res.status(403).json({ message: "Your account has been deactivated. Contact support." });
        }
        req.user = user;
        next();
    } catch {
        return res.status(401).json({ message: "Invalid or expired session. Please sign in again." });
    }
}

function requireRole(...roles) {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ message: "Authentication required." });
        }
        if (!roles.includes(req.user.role)) {
            return res.status(403).json({ message: "Access denied. Insufficient permissions." });
        }
        next();
    };
}

const requireAdmin = [requireAuth, requireRole("admin")];
const requireStaffOrAdmin = [requireAuth, requireRole("admin", "staff")];

module.exports = {
    COOKIE_NAME,
    signToken,
    setAuthCookie,
    clearAuthCookie,
    optionalAuth,
    requireAuth,
    requireRole,
    requireAdmin,
    requireStaffOrAdmin
};
