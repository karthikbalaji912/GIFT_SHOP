const path = require("path");
const { connectDB } = require("../config/db");
const { Category, Brand, Product, StoreSetting } = require("../models");
const { slugify } = require("../utils/format");
const config = require("../config/env");

const CATEGORIES = [
    { name: "Pens and Pencils", slug: "pens-and-pencils", description: "Smooth ball, gel, fountain pens, pencils, sharpeners, and writing refills for school and office.", image: "/assets/images/categories/pens-pencils.webp", icon: "pen", sortOrder: 1 },
    { name: "Notebooks and Registers", slug: "notebooks-and-registers", description: "Quality ruled notebooks, registers, and writing pads built for crisp, everyday note-taking.", image: "/assets/images/categories/notebooks-paper.webp", icon: "book", sortOrder: 2 },
    { name: "School Supplies", slug: "school-supplies", description: "Daily classroom essentials including erasers, scales, clips, maps, and water bottles.", image: "/assets/images/categories/office-school.webp", icon: "backpack", sortOrder: 3 },
    { name: "Office Supplies", slug: "office-supplies", description: "Desk staples including staplers, pins, scissors, markers, highlighters, and whiteners.", image: "/assets/images/categories/office-school.webp", icon: "briefcase", sortOrder: 4 },
    { name: "Art and Craft", slug: "art-and-craft", description: "Crayons, adhesives, decorative tapes, Fevicol, Feviquick, and DIY crafting tools.", image: "/assets/images/categories/gift-items.webp", icon: "palette", sortOrder: 5 },
    { name: "Drawing Materials", slug: "drawing-materials", description: "Coloring sets, pencils, sketch supplies, and creative drawing tools for artists.", image: "/assets/images/categories/pens-pencils.webp", icon: "brush", sortOrder: 6 },
    { name: "Geometry and Mathematical Instruments", slug: "geometry-and-math", description: "Rulers, wooden scales, compasses, and exam geometry precision tools.", image: "/assets/images/categories/office-school.webp", icon: "ruler", sortOrder: 7 },
    { name: "Files and Folders", slug: "files-and-folders", description: "Protective files, folders, office covers, and document organizers.", image: "/assets/images/categories/notebooks-paper.webp", icon: "folder", sortOrder: 8 },
    { name: "Paper Products", slug: "paper-products", description: "Crisp A4 sheets, brown covers, maps, gift papers, and specialty sheets.", image: "/assets/images/categories/notebooks-paper.webp", icon: "file", sortOrder: 9 },
    { name: "Exam Essentials", slug: "exam-essentials", description: "Exam pads, reliable pens, markers, highlighters, and quick-revision must-haves.", image: "/assets/images/categories/office-school.webp", icon: "clipboard", sortOrder: 10 },
    { name: "Educational Materials", slug: "educational-materials", description: "Maps, magical slates, learning aids, and student reference supplies.", image: "/assets/images/categories/notebooks-paper.webp", icon: "graduation", sortOrder: 11 },
    { name: "Gift Items", slug: "gift-items", description: "Thoughtful gift packs, teddy bears, keychains, gift wraps, and celebration picks.", image: "/assets/images/categories/gift-items.webp", icon: "gift", sortOrder: 12 },
    { name: "Stationery Combos", slug: "stationery-combos", description: "Curated value bundles for students, gifting, and office desks.", image: "/assets/images/categories/gift-items.webp", icon: "package", sortOrder: 13 },
    { name: "Toys and Fun", slug: "toys-and-fun", description: "Plush toys, collectible cards, friendship bands, bouncing balls, and novelty fun.", image: "/assets/images/categories/toys-fun.webp", icon: "sparkles", sortOrder: 14 },
    { name: "Accessories and Personal", slug: "accessories-and-personal", description: "Hair bands, clips, earrings, rings, chains, lip balm, nail polish, and traditional essentials.", image: "/assets/images/categories/gift-items.webp", icon: "heart", sortOrder: 15 },
    { name: "Electronics and Daily Utility", slug: "electronics-and-utility", description: "Chargers, OTG cables, headsets, phone covers, memory cards, batteries, mini fans, and bottles.", image: "/assets/images/categories/toys-fun.webp", icon: "zap", sortOrder: 16 },
    { name: "Other Products", slug: "other-products", description: "Handy everyday utility finds and seasonal shop additions.", image: "/assets/images/categories/office-school.webp", icon: "grid", sortOrder: 17 }
];

// Deterministic category classifier for existing 78 products (non-destructive)
function classifyProduct(name) {
    const n = String(name || "").toLowerCase();
    if (/(xo |reynolds|supra|bts pen|fountain pen|gun pen|gel pen|pikachu pen|surya pen|meen pen|\bpen\b|pencil|\btip\b|sharpener)/.test(n)) return "pens-and-pencils";
    if (/(notebook|register|diary)/.test(n)) return "notebooks-and-registers";
    if (/(a4 sheet|brown sheet|paper)/.test(n) && !n.includes("gift paper")) return "paper-products";
    if (/(exam pad)/.test(n)) return "exam-essentials";
    if (/(magical slate|\bmap\b)/.test(n)) return "educational-materials";
    if (/(crayon|color|colour|paint)/.test(n) && !n.includes("tape")) return "drawing-materials";
    if (/(wooden scale|\bscale\b|geometry|compass)/.test(n)) return "geometry-and-math";
    if (/(^file$|file |folder|office cover)/.test(n)) return "files-and-folders";
    if (/(fevicol|feviquick|double side tape|colour tape|tape roll|glue)/.test(n)) return "art-and-craft";
    if (/(stapler|scissor|marker|highlighter|whitener)/.test(n)) return "office-supplies";
    if (/(eraser|water bottle)/.test(n)) return "school-supplies";
    if (/(gift|teddy|keychain)/.test(n)) return "gift-items";
    if (/(toy|naruto|friendship band|bouncing ball|pamparam)/.test(n)) return "toys-and-fun";
    if (/(hair band|lip balm|nail polish|\bclip\b|earring|ring|chain|kadukan|pottu)/.test(n)) return "accessories-and-personal";
    if (/(charger|otg|headset|phone cover|memory card|battery|watch)/.test(n)) return "electronics-and-utility";
    return "other-products";
}

function inferBrand(name) {
    const n = String(name || "").toLowerCase();
    if (n.includes("reynolds")) return "Reynolds";
    if (n.includes("xo ")) return "Hauser XO";
    if (n.includes("supra")) return "Supra";
    if (n.includes("surya")) return "Surya";
    if (n.includes("fevicol") || n.includes("feviquick")) return "Pidilite";
    if (n.includes("bts")) return "Pop Edition";
    if (n.includes("pikachu") || n.includes("naruto")) return "Collectibles";
    return "FRIENDZ";
}

// Conservative default cost estimates ONLY for uninitialized cost_price=0 on legacy items?
// NO — never invent financial cost data blindly; leave cost_price at 0 unless owner enters it,
// so profit reports stay truthful and transparent!
function buildDescription(name, catName) {
    return `${name} — carefully stocked by FRIENDZ Stationery Shop under ${catName}. Ideal for everyday school, office, gifting, and personal use. Fresh stock available for quick pickup or doorstep delivery.`;
}

async function runMigration() {
    await connectDB();

    // 1. Ensure StoreSetting singleton exists
    let settings = await StoreSetting.findOne({ key: "default" });
    if (!settings) {
        settings = await StoreSetting.create({
            key: "default",
            storeName: config.storeName,
            contactPhone: config.defaults.supportPhone,
            contactEmail: config.defaults.supportEmail,
            whatsappNumber: config.defaults.whatsappNumber,
            storeAddress: config.defaults.storeAddress,
            upiId: config.defaults.upiId,
            gstNumber: config.defaults.gstNumber
        });
        console.log("[MIGRATE] Created default StoreSetting");
    }

    // 2. Upsert Categories (never overwrite customized existing categories)
    const catMap = new Map();
    for (const c of CATEGORIES) {
        let doc = await Category.findOne({ slug: c.slug });
        if (!doc) {
            doc = await Category.create(c);
            console.log(`[MIGRATE] Created category: ${c.name}`);
        }
        catMap.set(c.slug, doc);
    }

    // 3. Backfill Brands & enrich existing Products non-destructively
    const products = await Product.find({});
    const usedSlugs = new Set(products.filter(p => p.slug).map(p => p.slug));
    const brandMap = new Map();

    const existingBrands = await Brand.find({});
    for (const b of existingBrands) brandMap.set(b.name, b);

    const bestsellerNames = new Set([
        "XO Pen Blue", "XO Pen Black", "Reynolds 045 Blue Pen", "A4 Sheets",
        "Notebook", "Exam Pad", "Fevicol", "Teddy", "Camera Keychain", "Crayons"
    ]);
    const featuredNames = new Set([
        "Fountain Pen", "XO Glow Pen Blue", "A4 Sheets", "Notebook",
        "Gift Pack", "Teddy", "Magical Slate", "Headset", "Water Bottle",
        "Camera Keychain", "Exam Pad", "Crayons"
    ]);

    let updatedCount = 0;
    for (const p of products) {
        let dirty = false;

        // Assign category if unset or generic
        if (!p.category || !p.categorySlug) {
            const cSlug = classifyProduct(p.name);
            const cat = catMap.get(cSlug) || catMap.get("other-products");
            p.category = cat._id;
            p.categorySlug = cat.slug;
            p.categoryName = cat.name;
            dirty = true;
        }

        // Assign brand if unset
        if (!p.brand || !p.brandName || p.brandName === "FRIENDZ") {
            const bName = inferBrand(p.name);
            let brandDoc = brandMap.get(bName);
            if (!brandDoc) {
                const bSlug = slugify(bName) || "friendz";
                brandDoc = await Brand.findOne({ slug: bSlug });
                if (!brandDoc) {
                    brandDoc = await Brand.create({ name: bName, slug: bSlug });
                    console.log(`[MIGRATE] Created brand: ${bName}`);
                }
                brandMap.set(bName, brandDoc);
            }
            if (!p.brand || p.brandName !== brandDoc.name) {
                p.brand = brandDoc._id;
                p.brandName = brandDoc.name;
                dirty = true;
            }
        }

        // Assign SEO slug
        if (!p.slug) {
            let base = slugify(p.name) || slugify(p.sku);
            let candidate = base;
            let suffix = 2;
            while (usedSlugs.has(candidate)) {
                candidate = `${base}-${suffix++}`;
            }
            usedSlugs.add(candidate);
            p.slug = candidate;
            dirty = true;
        }

        // Default MRP = price (never fabricate fake discounts!)
        if (!p.mrp || p.mrp < p.price) {
            p.mrp = p.price;
            dirty = true;
        }

        // Descriptions
        if (!p.description) {
            p.description = buildDescription(p.name, p.categoryName || "Stationery");
            p.shortDescription = `${p.name} · Genuine stock at FRIENDZ Stationery Shop`;
            dirty = true;
        }

        // Fallback category visual (preserves any custom img!)
        const catDoc = catMap.get(p.categorySlug) || catMap.get("other-products");
        if ((!p.images || p.images.length === 0) && p.img && p.img.trim()) {
            p.images = [p.img.trim()];
            dirty = true;
        } else if ((!p.img || !p.img.trim()) && (!p.images || p.images.length === 0) && catDoc?.image) {
            p.img = catDoc.image;
            p.images = [catDoc.image];
            dirty = true;
        }

        // Flags
        if (!p.isBestseller && bestsellerNames.has(p.name)) {
            p.isBestseller = true;
            dirty = true;
        }
        if (!p.isFeatured && featuredNames.has(p.name)) {
            p.isFeatured = true;
            dirty = true;
        }
        if (p.soldCount === 0 && Array.isArray(p.sales) && p.sales.length > 0) {
            p.soldCount = p.sales.reduce((s, e) => s + (e.qty || 1), 0);
            dirty = true;
        }
        if (p.isVisible === undefined) {
            p.isVisible = true;
            dirty = true;
        }

        if (dirty) {
            await p.save();
            updatedCount++;
        }
    }

    console.log(`[MIGRATE] Completed non-destructive migration. Total products: ${products.length}, enriched: ${updatedCount}`);
    process.exit(0);
}

if (require.main === module) {
    runMigration().catch(err => {
        console.error("[MIGRATE] Error:", err);
        process.exit(1);
    });
}

module.exports = { runMigration, CATEGORIES };
