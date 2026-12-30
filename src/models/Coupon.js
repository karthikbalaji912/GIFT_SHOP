const mongoose = require("mongoose");

const couponSchema = new mongoose.Schema({
    code: { type: String, required: true, unique: true, uppercase: true, trim: true, maxlength: 40 },
    description: { type: String, default: "", maxlength: 300 },
    type: { type: String, enum: ["percentage", "fixed"], required: true },
    value: { type: Number, required: true, min: 0 },
    minOrderValue: { type: Number, default: 0, min: 0 },
    maxDiscount: { type: Number, default: 0, min: 0 }, // 0 = no cap
    startDate: { type: Date, default: null },
    expiryDate: { type: Date, default: null },
    usageLimit: { type: Number, default: 0, min: 0 }, // 0 = unlimited
    usedCount: { type: Number, default: 0, min: 0 },
    perCustomerLimit: { type: Number, default: 0, min: 0 }, // 0 = unlimited
    applicableCategories: { type: [String], default: [] }, // category slugs
    applicableProducts: [{ type: mongoose.Schema.Types.ObjectId, ref: "Product" }],
    usageByUser: {
        type: [{
            user: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
            phone: { type: String, default: "" },
            count: { type: Number, default: 0 }
        }],
        default: []
    },
    isActive: { type: Boolean, default: true }
}, {
    timestamps: true
});

module.exports = mongoose.model("Coupon", couponSchema);
