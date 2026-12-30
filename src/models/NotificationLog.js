const mongoose = require("mongoose");

const notificationLogSchema = new mongoose.Schema({
    channel: { type: String, enum: ["telegram", "email", "system"], default: "telegram" },
    eventType: { type: String, required: true, index: true },
    dedupKey: { type: String, unique: true, sparse: true },
    recipient: { type: String, default: "" },
    title: { type: String, default: "" },
    message: { type: String, default: "" },
    status: { type: String, enum: ["sent", "skipped", "failed"], default: "sent", index: true },
    error: { type: String, default: "" },
    metadata: { type: Object, default: {} },
    sentAt: { type: Date, default: Date.now }
}, { timestamps: true });

notificationLogSchema.index({ createdAt: -1 });

module.exports = mongoose.model("NotificationLog", notificationLogSchema);
