const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const config = require("../config/env");

const ALLOWED_IMAGE_MIMES = new Map([
    ["image/jpeg", ".jpg"],
    ["image/png", ".png"],
    ["image/webp", ".webp"]
]);

function isCloudinaryConfigured() {
    const c = config.cloudinary;
    return Boolean(c.cloudName && c.apiKey && c.apiSecret);
}

/**
 * Validate real image binary magic bytes directly from memory buffer (zero disk I/O!).
 */
function hasValidImageMagicBytesBuffer(buf) {
    if (!buf || !Buffer.isBuffer(buf) || buf.length < 12) return false;
    // JPEG: FF D8 FF
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
    // PNG: 89 50 4E 47
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
    // WEBP: RIFF....WEBP
    if (buf.slice(0, 4).toString("ascii") === "RIFF" && buf.slice(8, 12).toString("ascii") === "WEBP") return true;
    return false;
}

/**
 * Signed upload to Cloudinary REST API using native Node 20 fetch + crypto (zero extra SDK bloat!).
 */
async function uploadToCloudinary(buffer, mimetype, subdir = "products") {
    const { cloudName, apiKey, apiSecret, folder } = config.cloudinary;
    const timestamp = Math.floor(Date.now() / 1000);
    const targetFolder = `${folder}/${subdir}`.replace(/\/+/g, "/");
    const paramsToSign = `folder=${targetFolder}&timestamp=${timestamp}${apiSecret}`;
    const signature = crypto.createHash("sha1").update(paramsToSign).digest("hex");

    const dataUri = `data:${mimetype};base64,${buffer.toString("base64")}`;
    const form = new FormData();
    form.append("file", dataUri);
    form.append("api_key", apiKey);
    form.append("timestamp", String(timestamp));
    form.append("folder", targetFolder);
    form.append("signature", signature);

    const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`, {
        method: "POST",
        body: form
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.secure_url) {
        const err = new Error(data?.error?.message || "Cloudinary image upload failed.");
        err.status = 502;
        err.code = "STORAGE_UPLOAD_FAILED";
        throw err;
    }
    return {
        url: data.secure_url,
        publicId: data.public_id,
        provider: "cloudinary"
    };
}

/**
 * Persistent image storage adapter:
 * 1. Always prefers Cloudinary when credentials are configured (works on BOTH Netlify & local!).
 * 2. On serverless (Netlify) without Cloudinary -> throws honest 503 STORAGE_NOT_CONFIGURED (NEVER fakes success or writes to ephemeral /tmp!).
 * 3. On local development server -> preserves local uploads/<subdir>/ behavior cleanly.
 */
async function saveUploadedImage(file, subdir = "products") {
    if (!file || !file.buffer) {
        const err = new Error("Empty image upload.");
        err.status = 400;
        throw err;
    }
    if (!ALLOWED_IMAGE_MIMES.has(file.mimetype)) {
        const err = new Error("Only JPEG, PNG, and WebP images are allowed.");
        err.status = 400;
        throw err;
    }
    if (!hasValidImageMagicBytesBuffer(file.buffer)) {
        const err = new Error(`Rejected invalid image file: ${file.originalname || "file"}`);
        err.status = 400;
        throw err;
    }

    if (isCloudinaryConfigured()) {
        return uploadToCloudinary(file.buffer, file.mimetype, subdir);
    }

    if (config.isServerless) {
        const err = new Error(
            "Persistent image storage (Cloudinary) is not configured on this Netlify deployment yet. " +
            "Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET in Netlify environment variables to enable permanent uploads."
        );
        err.status = 503;
        err.code = "STORAGE_NOT_CONFIGURED";
        throw err;
    }

    // Local development fallback (identical to previous behavior)
    const dest = path.resolve(__dirname, "../../uploads", subdir);
    fs.mkdirSync(dest, { recursive: true });
    const ext = ALLOWED_IMAGE_MIMES.get(file.mimetype) || ".jpg";
    const filename = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}${ext}`;
    fs.writeFileSync(path.join(dest, filename), file.buffer);
    return {
        url: `/uploads/${subdir}/${filename}`,
        filename,
        provider: "local"
    };
}

function getStorageStatus() {
    if (isCloudinaryConfigured()) return { provider: "cloudinary", persistent: true };
    if (config.isServerless) return { provider: "unconfigured", persistent: false };
    return { provider: "local", persistent: true };
}

module.exports = {
    isCloudinaryConfigured,
    hasValidImageMagicBytesBuffer,
    saveUploadedImage,
    getStorageStatus
};
