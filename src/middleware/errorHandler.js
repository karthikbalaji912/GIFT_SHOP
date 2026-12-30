const path = require("path");
const config = require("../config/env");

const NOT_FOUND_PAGE = path.resolve(__dirname, "../../public/404.html");

function notFoundHandler(req, res) {
    if (req.path.startsWith("/api/")) {
        return res.status(404).json({ message: `API route not found: ${req.method} ${req.path}` });
    }
    return res.status(404).sendFile(NOT_FOUND_PAGE, err => {
        if (err) res.status(404).type("text").send("404 — Page Not Found");
    });
}

function errorHandler(err, req, res, next) {
    if (res.headersSent) return next(err);

    const status = err.status || (err.name === "ValidationError" ? 400 : err.code === 11000 ? 409 : 500);
    let message = err.message || "Internal server error";

    if (err.code === 11000) {
        const fields = Object.keys(err.keyPattern || {}).join(", ") || "field";
        message = `Duplicate value for ${fields}.`;
    } else if (err.name === "CastError") {
        message = "Invalid identifier format.";
    } else if (err.code === "LIMIT_FILE_SIZE") {
        message = "Uploaded file is too large (max 5 MB for images, 2 MB for CSV).";
    } else if (err.code === "STORAGE_NOT_CONFIGURED" || err.code === "MONGO_URI_MISSING" || err.code === "CONFIG_ERROR") {
        // Always surface clear server config error messages
        message = err.message;
    } else if (status >= 500 && config.isProd) {
        message = "Something went wrong on our server. Please try again later.";
    }

    if (status >= 500) {
        console.error(`[ERROR] ${req.method} ${req.originalUrl}:`, err.message || err);
    }

    res.status(status).json({
        message,
        ...(err.code ? { code: err.code } : {})
    });
}

module.exports = { notFoundHandler, errorHandler };
