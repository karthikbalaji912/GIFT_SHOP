const { AuditLog } = require("../models");

async function logAudit({ req, actor, action, resourceType, resourceId = "", summary = "", changes = {} }) {
    try {
        const user = actor || (req && req.user) || null;
        await AuditLog.create({
            actor: user ? (user.id || user._id) : null,
            actorEmail: user ? (user.email || "") : "",
            actorRole: user ? (user.role || "system") : "system",
            action,
            resourceType,
            resourceId: String(resourceId || ""),
            summary,
            changes,
            ip: req ? (req.ip || req.headers["x-forwarded-for"] || "") : ""
        });
    } catch (err) {
        console.error("[AUDIT] Failed to record audit log:", err.message);
    }
}

module.exports = { logAudit };
