function isValidEmail(email) {
    return typeof email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

function isValidPhone(phone) {
    if (!phone) return false;
    const cleaned = String(phone).replace(/[\s\-()]/g, "");
    return /^(\+?91)?[6-9]\d{9}$/.test(cleaned) || /^\+?\d{10,14}$/.test(cleaned);
}

function isValidPincode(pin) {
    return typeof pin === "string" && /^[1-9]\d{5}$/.test(pin.trim());
}

function isSafeImageUrl(url) {
    if (!url || typeof url !== "string") return true;
    const trimmed = url.trim();
    if (trimmed === "") return true;
    if (trimmed.startsWith("/uploads/") || trimmed.startsWith("/assets/")) return true;
    try {
        const parsed = new URL(trimmed);
        return parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch {
        return false;
    }
}

function validatePassword(pw) {
    if (typeof pw !== "string" || pw.length < 8) {
        return "Password must be at least 8 characters long.";
    }
    if (pw.length > 128) {
        return "Password must be 128 characters or fewer.";
    }
    if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) {
        return "Password must contain at least one letter and one number.";
    }
    return null;
}

function toPositiveNumber(val, fallback = NaN) {
    const n = Number(val);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function sanitizeString(val, maxLen = 500) {
    if (typeof val !== "string") return "";
    return val.trim().replace(/\0/g, "").slice(0, maxLen);
}

function stripMongoOperators(obj) {
    if (Array.isArray(obj)) {
        return obj.map(stripMongoOperators);
    }
    if (obj && typeof obj === "object" && !(obj instanceof Date)) {
        const out = {};
        for (const [k, v] of Object.entries(obj)) {
            if (k.startsWith("$") || k.includes(".")) continue;
            out[k] = stripMongoOperators(v);
        }
        return out;
    }
    return obj;
}

module.exports = {
    isValidEmail,
    isValidPhone,
    isValidPincode,
    isSafeImageUrl,
    validatePassword,
    toPositiveNumber,
    sanitizeString,
    stripMongoOperators
};
