const serverless = require("serverless-http");
const { app } = require("../../server");

const BINARY_MIME_TYPES = [
    "application/pdf",
    "image/*",
    "application/octet-stream"
];

const MAX_BODY_BYTES = 1024 * 1024; // Matches server.js express.json / urlencoded limit

const serverlessHandler = serverless(app, {
    binary: BINARY_MIME_TYPES,
    request(req, event) {
        if (!event || !Buffer.isBuffer(req.body)) return;

        const ct = String(req.headers["content-type"] || "").toLowerCase();
        const urlPath = String(req.url || event.path || "").split("?")[0];

        // Note: serverless-http v3.2 marks ServerlessRequest as complete=true / socket.readable=false,
        // which causes Express 5's body-parser v2 (onFinished.isFinished) to skip parsing.
        // Parse JSON and URL-encoded bodies directly here while keeping multipart/form-data for multer.
        if (ct.includes("application/json") || ct.includes("+json")) {
            const raw = req.body.toString("utf8");
            if (urlPath === "/api/orders/webhook/razorpay" || urlPath === "/api/whatsapp/webhook") {
                req.rawBody = raw;
            }
            if (req.body.length > MAX_BODY_BYTES) {
                const err = new Error("Request body too large.");
                err.status = 413;
                req._bodyParseError = err;
                req.body = {};
                return;
            }
            if (!raw.trim()) {
                req.body = {};
                return;
            }
            try {
                req.body = JSON.parse(raw);
            } catch {
                const err = new Error("Invalid JSON payload.");
                err.status = 400;
                req._bodyParseError = err;
                req.body = {};
            }
        } else if (ct.includes("application/x-www-form-urlencoded")) {
            if (req.body.length > MAX_BODY_BYTES) {
                const err = new Error("Request body too large.");
                err.status = 413;
                req._bodyParseError = err;
                req.body = {};
                return;
            }
            const params = new URLSearchParams(req.body.toString("utf8"));
            const parsed = {};
            for (const [k, v] of params.entries()) parsed[k] = v;
            req.body = parsed;
        }
    }
});

exports.handler = async (event, context) => {
    // Allow warm Lambda containers to reuse cached Mongoose connection pool cleanly
    if (context && typeof context === "object") {
        context.callbackWaitsForEmptyEventLoop = false;
    }

    const normalizedEvent = { ...event };
    if (typeof normalizedEvent.path === "string") {
        normalizedEvent.path = normalizedEvent.path.replace(/^\/\.netlify\/functions\/api(?=\/|$)/, "") || "/";
    }
    if (typeof normalizedEvent.rawUrl === "string") {
        normalizedEvent.rawUrl = normalizedEvent.rawUrl.replace(/\/\.netlify\/functions\/api(?=\/|$)/, "");
    }

    return serverlessHandler(normalizedEvent, context);
};
