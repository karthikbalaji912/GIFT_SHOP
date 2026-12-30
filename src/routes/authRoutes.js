const express = require("express");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const { User, Address, Cart } = require("../models");
const { signToken, setAuthCookie, clearAuthCookie, optionalAuth, requireAuth } = require("../middleware/auth");
const { authLimiter } = require("../middleware/rateLimit");
const { isValidEmail, isValidPhone, isValidPincode, validatePassword, sanitizeString } = require("../utils/validators");
const { logAudit } = require("../services/auditService");
const config = require("../config/env");

const router = express.Router();

// POST /api/auth/register
router.post("/register", authLimiter, async (req, res, next) => {
    try {
        const name = sanitizeString(req.body.name, 100);
        const email = sanitizeString(req.body.email, 160).toLowerCase();
        const phone = sanitizeString(req.body.phone, 20);
        const password = String(req.body.password || "");
        const referredBy = sanitizeString(req.body.referralCode, 20).toUpperCase();

        if (!name || name.length < 2) return res.status(400).json({ message: "Please enter your full name." });
        if (!isValidEmail(email)) return res.status(400).json({ message: "Please enter a valid email address." });
        if (phone && !isValidPhone(phone)) return res.status(400).json({ message: "Please enter a valid mobile number." });
        const pwErr = validatePassword(password);
        if (pwErr) return res.status(400).json({ message: pwErr });

        const existing = await User.findOne({ email });
        if (existing) {
            return res.status(409).json({ message: "An account with this email already exists." });
        }

        const passwordHash = await bcrypt.hash(password, 12);
        const user = await User.create({
            name,
            email,
            phone,
            passwordHash,
            role: "customer", // Never accept role from public registration!
            referredBy,
            lastLoginAt: new Date()
        });

        await Cart.create({ user: user._id, items: [] }).catch(() => {});

        const token = signToken(user);
        setAuthCookie(res, token);
        await logAudit({ req, actor: user, action: "user.register", resourceType: "user", resourceId: user._id, summary: `New customer registered: ${email}` });

        res.status(201).json({
            message: "Account created successfully!",
            token,
            user: user.toSafeJSON()
        });
    } catch (err) {
        next(err);
    }
});

// POST /api/auth/login
router.post("/login", authLimiter, async (req, res, next) => {
    try {
        const email = sanitizeString(req.body.email, 160).toLowerCase();
        const password = String(req.body.password || "");
        if (!isValidEmail(email) || !password) {
            return res.status(400).json({ message: "Email and password are required." });
        }

        const user = await User.findOne({ email }).select("+passwordHash");
        if (!user || !(await user.comparePassword(password))) {
            return res.status(401).json({ message: "Invalid email or password." });
        }
        if (!user.isActive) {
            return res.status(403).json({ message: "Your account is currently deactivated. Please contact support." });
        }

        user.lastLoginAt = new Date();
        await user.save();

        const token = signToken(user);
        setAuthCookie(res, token);
        await logAudit({ req, actor: user, action: "user.login", resourceType: "user", resourceId: user._id, summary: `Login (${user.role}): ${email}` });

        res.json({
            message: "Signed in successfully.",
            token,
            user: user.toSafeJSON()
        });
    } catch (err) {
        next(err);
    }
});

// POST /api/auth/logout
router.post("/logout", (req, res) => {
    clearAuthCookie(res);
    res.json({ message: "Signed out successfully." });
});

// GET /api/auth/session — non-error session probe for storefront header (avoids noisy 401 console errors)
router.get("/session", optionalAuth, (req, res) => {
    res.json({ authenticated: Boolean(req.user), user: req.user ? req.user.toSafeJSON() : null });
});

// GET /api/auth/me
router.get("/me", requireAuth, async (req, res) => {
    res.json({ user: req.user.toSafeJSON() });
});

// PUT /api/auth/profile
router.put("/profile", requireAuth, async (req, res, next) => {
    try {
        const name = sanitizeString(req.body.name, 100);
        const phone = sanitizeString(req.body.phone, 20);
        if (!name || name.length < 2) return res.status(400).json({ message: "Valid name is required." });
        if (phone && !isValidPhone(phone)) return res.status(400).json({ message: "Please enter a valid phone number." });

        req.user.name = name;
        req.user.phone = phone;
        await req.user.save();
        res.json({ message: "Profile updated.", user: req.user.toSafeJSON() });
    } catch (err) {
        next(err);
    }
});

// PUT /api/auth/change-password
router.put("/change-password", requireAuth, async (req, res, next) => {
    try {
        const currentPassword = String(req.body.currentPassword || "");
        const newPassword = String(req.body.newPassword || "");
        const pwErr = validatePassword(newPassword);
        if (pwErr) return res.status(400).json({ message: pwErr });

        const user = await User.findById(req.user._id).select("+passwordHash");
        if (!(await user.comparePassword(currentPassword))) {
            return res.status(400).json({ message: "Current password is incorrect." });
        }
        user.passwordHash = await bcrypt.hash(newPassword, 12);
        await user.save();
        await logAudit({ req, actor: user, action: "user.change_password", resourceType: "user", resourceId: user._id, summary: "Password updated" });
        res.json({ message: "Password changed successfully." });
    } catch (err) {
        next(err);
    }
});

// POST /api/auth/forgot-password
router.post("/forgot-password", authLimiter, async (req, res, next) => {
    try {
        const email = sanitizeString(req.body.email, 160).toLowerCase();
        if (!isValidEmail(email)) return res.status(400).json({ message: "Please enter a valid email address." });

        const user = await User.findOne({ email }).select("+passwordResetTokenHash +passwordResetExpiresAt");
        // Always return generic success message to prevent account enumeration
        const responsePayload = {
            message: config.smtp.host
                ? "If an account exists with that email, a password reset link has been sent."
                : "Password reset requested. Note: SMTP email is not configured on this server yet; please contact the store admin or configure SMTP_* in .env for email delivery."
        };

        if (user && user.isActive) {
            const rawToken = crypto.randomBytes(32).toString("hex");
            user.passwordResetTokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
            user.passwordResetExpiresAt = new Date(Date.now() + 30 * 60 * 1000);
            await user.save();
            // Never leak reset token in API response in production!
            if (!config.isProd && !config.smtp.host) {
                console.log(`[AUTH][DEV] Password reset URL for ${email}: ${config.appUrl}/account.html?resetToken=${rawToken}`);
                responsePayload.devNote = "Reset link logged to the server console (development mode, SMTP unconfigured).";
            }
        }
        res.json(responsePayload);
    } catch (err) {
        next(err);
    }
});

// POST /api/auth/reset-password
router.post("/reset-password", authLimiter, async (req, res, next) => {
    try {
        const token = String(req.body.token || "").trim();
        const newPassword = String(req.body.newPassword || "");
        if (!token) return res.status(400).json({ message: "Reset token is required." });
        const pwErr = validatePassword(newPassword);
        if (pwErr) return res.status(400).json({ message: pwErr });

        const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
        const user = await User.findOne({
            passwordResetTokenHash: tokenHash,
            passwordResetExpiresAt: { $gt: new Date() }
        }).select("+passwordResetTokenHash +passwordResetExpiresAt +passwordHash");

        if (!user) {
            return res.status(400).json({ message: "Reset link is invalid or has expired." });
        }

        user.passwordHash = await bcrypt.hash(newPassword, 12);
        user.passwordResetTokenHash = null;
        user.passwordResetExpiresAt = null;
        await user.save();
        await logAudit({ req, actor: user, action: "user.reset_password", resourceType: "user", resourceId: user._id, summary: "Password reset completed" });
        res.json({ message: "Password has been reset. You can now sign in." });
    } catch (err) {
        next(err);
    }
});

// Saved Addresses CRUD
router.get("/addresses", requireAuth, async (req, res, next) => {
    try {
        const addresses = await Address.find({ user: req.user._id }).sort({ isDefault: -1, updatedAt: -1 });
        res.json(addresses);
    } catch (err) {
        next(err);
    }
});

router.post("/addresses", requireAuth, async (req, res, next) => {
    try {
        const label = sanitizeString(req.body.label, 40) || "Home";
        const fullName = sanitizeString(req.body.fullName, 100);
        const phone = sanitizeString(req.body.phone, 20);
        const line1 = sanitizeString(req.body.line1, 200);
        const line2 = sanitizeString(req.body.line2, 200);
        const landmark = sanitizeString(req.body.landmark, 150);
        const city = sanitizeString(req.body.city, 80);
        const state = sanitizeString(req.body.state, 80);
        const pincode = sanitizeString(req.body.pincode, 10);
        const isDefault = Boolean(req.body.isDefault);

        if (!fullName || !line1 || !city || !state) {
            return res.status(400).json({ message: "Please complete all required address fields." });
        }
        if (!isValidPhone(phone)) return res.status(400).json({ message: "Valid phone number is required." });
        if (!isValidPincode(pincode)) return res.status(400).json({ message: "Enter a valid 6-digit Indian PIN code." });

        const count = await Address.countDocuments({ user: req.user._id });
        const makeDefault = isDefault || count === 0;
        if (makeDefault) {
            await Address.updateMany({ user: req.user._id }, { $set: { isDefault: false } });
        }

        const address = await Address.create({
            user: req.user._id, label, fullName, phone, line1, line2, landmark, city, state, pincode, isDefault: makeDefault
        });
        res.status(201).json(address);
    } catch (err) {
        next(err);
    }
});

router.put("/addresses/:id", requireAuth, async (req, res, next) => {
    try {
        const address = await Address.findOne({ _id: req.params.id, user: req.user._id });
        if (!address) return res.status(404).json({ message: "Address not found." });

        const fields = ["label", "fullName", "phone", "line1", "line2", "landmark", "city", "state", "pincode"];
        for (const f of fields) {
            if (req.body[f] !== undefined) address[f] = sanitizeString(req.body[f], 200);
        }
        if (!isValidPhone(address.phone)) return res.status(400).json({ message: "Invalid phone number." });
        if (!isValidPincode(address.pincode)) return res.status(400).json({ message: "Invalid 6-digit PIN code." });

        if (req.body.isDefault) {
            await Address.updateMany({ user: req.user._id }, { $set: { isDefault: false } });
            address.isDefault = true;
        }
        await address.save();
        res.json(address);
    } catch (err) {
        next(err);
    }
});

router.delete("/addresses/:id", requireAuth, async (req, res, next) => {
    try {
        const deleted = await Address.findOneAndDelete({ _id: req.params.id, user: req.user._id });
        if (!deleted) return res.status(404).json({ message: "Address not found." });
        if (deleted.isDefault) {
            const nextAddr = await Address.findOne({ user: req.user._id }).sort({ updatedAt: -1 });
            if (nextAddr) {
                nextAddr.isDefault = true;
                await nextAddr.save();
            }
        }
        res.json({ message: "Address removed." });
    } catch (err) {
        next(err);
    }
});

module.exports = router;
