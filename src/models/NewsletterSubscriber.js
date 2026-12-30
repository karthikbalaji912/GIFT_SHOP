const mongoose = require("mongoose");

const newsletterSchema = new mongoose.Schema({
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 160 },
    isActive: { type: Boolean, default: true },
    source: { type: String, default: "homepage" }
}, { timestamps: true });

module.exports = mongoose.model("NewsletterSubscriber", newsletterSchema);
