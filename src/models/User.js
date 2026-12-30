const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");

const userSchema = new mongoose.Schema({
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 160 },
    phone: { type: String, default: "", trim: true, maxlength: 20 },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ["customer", "staff", "admin"], default: "customer" },
    isActive: { type: Boolean, default: true },
    passwordResetTokenHash: { type: String, default: null, select: false },
    passwordResetExpiresAt: { type: Date, default: null, select: false },
    referralCode: { type: String, unique: true, sparse: true },
    referredBy: { type: String, default: "" },
    lastLoginAt: { type: Date, default: null }
}, {
    timestamps: true
});

userSchema.index({ role: 1 });
userSchema.index({ isActive: 1 });

userSchema.pre("save", function () {
    if (!this.referralCode) {
        const prefix = (this.name || "FRZ").replace(/[^A-Za-z]/g, "").slice(0, 3).toUpperCase() || "FRZ";
        this.referralCode = `${prefix}${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    }
});

userSchema.methods.comparePassword = async function (plainPassword) {
    if (!this.passwordHash) return false;
    return bcrypt.compare(plainPassword, this.passwordHash);
};

userSchema.methods.toSafeJSON = function () {
    return {
        id: this._id,
        name: this.name,
        email: this.email,
        phone: this.phone,
        role: this.role,
        isActive: this.isActive,
        referralCode: this.referralCode,
        lastLoginAt: this.lastLoginAt,
        createdAt: this.createdAt
    };
};

module.exports = mongoose.model("User", userSchema);
