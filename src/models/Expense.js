const mongoose = require("mongoose");

const expenseSchema = new mongoose.Schema({
    shop_name: { type: String, default: "glory", index: true },
    category: { type: String, required: true, trim: true, maxlength: 80 },
    amount: { type: Number, required: true, min: 0 },
    date: { type: String, required: true, index: true }, // YYYY-MM-DD
    notes: { type: String, default: "", trim: true, maxlength: 400 },
    legacyId: { type: String, default: "", index: true },
    createdBy: { type: String, default: "" }
}, {
    timestamps: true
});

module.exports = mongoose.model("Expense", expenseSchema);
