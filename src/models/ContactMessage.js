const mongoose = require("mongoose");

const contactMessageSchema = new mongoose.Schema({
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 160 },
    phone: { type: String, default: "", trim: true, maxlength: 20 },
    subject: { type: String, default: "General Inquiry", trim: true, maxlength: 150 },
    message: { type: String, required: true, trim: true, maxlength: 3000 },
    status: { type: String, enum: ["new", "in_progress", "resolved"], default: "new", index: true },
    adminNote: { type: String, default: "", maxlength: 600 }
}, { timestamps: true });

module.exports = mongoose.model("ContactMessage", contactMessageSchema);
