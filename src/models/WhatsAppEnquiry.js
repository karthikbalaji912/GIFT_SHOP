const mongoose = require("mongoose");

const ENQUIRY_TYPES = [
    "product", "cart", "wishlist", "gift_help",
    "custom_gift", "bulk_gift", "corporate_gift",
    "festival_gift", "gift_wrap", "support"
];

const ENQUIRY_STATUSES = [
    "New", "Contacted", "Awaiting Response", "Resolved", "Closed"
];

const whatsappEnquirySchema = new mongoose.Schema({
    customerName: { type: String, default: "Website Visitor", trim: true, maxlength: 100 },
    phone: { type: String, default: "", trim: true, maxlength: 24 },
    enquiryType: { type: String, enum: ENQUIRY_TYPES, default: "support", index: true },
    product: { type: mongoose.Schema.Types.ObjectId, ref: "Product", default: null },
    sku: { type: String, default: "", trim: true, maxlength: 100 },
    productName: { type: String, default: "", trim: true, maxlength: 180 },
    quantity: { type: Number, default: 1, min: 1 },
    orderNumber: { type: String, default: "", trim: true, maxlength: 40 },
    message: { type: String, required: true, trim: true, maxlength: 3000 },
    sourcePage: { type: String, default: "/", maxlength: 300 },
    waUrl: { type: String, default: "", maxlength: 4000 },
    status: { type: String, enum: ENQUIRY_STATUSES, default: "New", index: true },
    adminNotes: { type: String, default: "", maxlength: 1500 },
    updatedBy: { type: String, default: "" }
}, { timestamps: true });

whatsappEnquirySchema.index({ createdAt: -1 });
whatsappEnquirySchema.statics.ENQUIRY_TYPES = ENQUIRY_TYPES;
whatsappEnquirySchema.statics.ENQUIRY_STATUSES = ENQUIRY_STATUSES;

module.exports = mongoose.model("WhatsAppEnquiry", whatsappEnquirySchema);
