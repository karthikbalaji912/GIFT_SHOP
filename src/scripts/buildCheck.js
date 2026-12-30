const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "../..");

const REQUIRED_FILES = [
    "server.js",
    "netlify.toml",
    "netlify/functions/api.js",
    "public/index.html",
    "public/shop.html",
    "public/product.html",
    "public/cart.html",
    "public/checkout.html",
    "public/account.html",
    "public/wishlist.html",
    "public/orders.html",
    "public/track-order.html",
    "public/contact.html",
    "public/faq.html",
    "public/policies.html",
    "public/404.html",
    "public/robots.txt",
    "public/admin/index.html",
    "public/assets/logo-512.png",
    "node_modules/pdfkit/js/data/Helvetica.afm"
];

function collectJsFiles(dir, out = []) {
    if (!fs.existsSync(dir)) return out;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "backups") continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) collectJsFiles(full, out);
        else if (entry.isFile() && entry.name.endsWith(".js")) out.push(full);
    }
    return out;
}

function main() {
    const missing = REQUIRED_FILES.filter(rel => !fs.existsSync(path.join(ROOT, rel)));
    if (missing.length > 0) {
        console.error("[BUILD] Missing required files:\n  - " + missing.join("\n  - "));
        process.exit(1);
    }

    const jsFiles = [
        path.join(ROOT, "server.js"),
        ...collectJsFiles(path.join(ROOT, "netlify")),
        ...collectJsFiles(path.join(ROOT, "src")),
        ...collectJsFiles(path.join(ROOT, "public"))
    ];

    let checked = 0;
    const errors = [];
    for (const file of jsFiles) {
        try {
            execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
            checked++;
        } catch (err) {
            errors.push(`${path.relative(ROOT, file)}: ${err.stderr ? err.stderr.toString().trim() : err.message}`);
        }
    }

    if (errors.length > 0) {
        console.error("[BUILD] Syntax check failed:\n" + errors.join("\n\n"));
        process.exit(1);
    }

    // Verify no localhost API URLs leaked into frontend JS/HTML
    const frontendHits = [];
    const checkFrontend = dir => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) checkFrontend(full);
            else if (/\.(html|js)$/.test(entry.name)) {
                const txt = fs.readFileSync(full, "utf8");
                if (/https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/.test(txt)) {
                    frontendHits.push(path.relative(ROOT, full));
                }
            }
        }
    };
    checkFrontend(path.join(ROOT, "public"));
    if (frontendHits.length > 0) {
        console.error("[BUILD] Localhost URL found in frontend files:\n  - " + frontendHits.join("\n  - "));
        process.exit(1);
    }

    console.log(`[BUILD] Verified ${REQUIRED_FILES.length} required files, ${checked} JS files (syntax OK), and 0 localhost refs in public/.`);
}

main();
