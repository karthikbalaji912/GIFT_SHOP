const mongoose = require("mongoose");

// 100% backward compatible with existing `dailyreports` collection
const dailyReportSchema = new mongoose.Schema({
    shop_name: { type: String, default: "glory", index: true },
    date: { type: String, required: true, index: true }, // YYYY-MM-DD
    totalRevenue: { type: Number, default: 0 },
    posRevenue: { type: Number, default: 0 },
    onlineOrdersRevenue: { type: Number, default: 0 },
    payments: {
        APS: { type: Number, default: 0 },
        CASH: { type: Number, default: 0 },
        GPAY: { type: Number, default: 0 },
        UPI: { type: Number, default: 0 },
        RAZORPAY: { type: Number, default: 0 },
        COD: { type: Number, default: 0 }
    },
    productsSold: { type: Number, default: 0 },
    onlineOrdersCount: { type: Number, default: 0 },
    grossProfit: { type: Number, default: 0 },
    expensesTotal: { type: Number, default: 0 },
    netProfit: { type: Number, default: 0 },
    details: { type: Object, default: {} },
    closedBy: { type: String, default: "" },
    closedAt: { type: Date, default: null }
});

dailyReportSchema.index({ shop_name: 1, date: 1 });

module.exports = mongoose.model("DailyReport", dailyReportSchema);
