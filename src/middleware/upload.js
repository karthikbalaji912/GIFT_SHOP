const multer = require("multer");
const path = require("path");
const { hasValidImageMagicBytesBuffer } = require("../services/storageService");

const ALLOWED_IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);

/**
 * Uses multer.memoryStorage() so requiring this module NEVER touches the filesystem.
 * Critical for Netlify Functions where the deployment directory is read-only!
 */
function makeImageUploader() {
    return multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: 5 * 1024 * 1024, files: 6 },
        fileFilter: (req, file, cb) => {
            if (!ALLOWED_IMAGE_MIMES.has(file.mimetype)) {
                return cb(new Error("Only JPEG, PNG, and WebP images are allowed."));
            }
            const ext = path.extname(file.originalname || "").toLowerCase();
            if (![".jpg", ".jpeg", ".png", ".webp"].includes(ext)) {
                return cb(new Error("Invalid image file extension."));
            }
            cb(null, true);
        }
    });
}

const csvUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 2 * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => {
        const ext = path.extname(file.originalname || "").toLowerCase();
        if (ext !== ".csv" && file.mimetype !== "text/csv" && file.mimetype !== "application/vnd.ms-excel") {
            return cb(new Error("Only CSV files are allowed."));
        }
        cb(null, true);
    }
});

module.exports = {
    uploadProductImages: makeImageUploader(),
    uploadCategoryImage: makeImageUploader(),
    csvUpload,
    hasValidImageMagicBytesBuffer
};
