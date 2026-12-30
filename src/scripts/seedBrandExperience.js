const { connectDB } = require("../config/db");
const { SiteContent, GiftCollection, Product, StoreSetting } = require("../models");

const COLLECTIONS = [
    {
        name: "Birthday Gifts",
        slug: "birthday-gifts",
        description: "Cheerful plushies, keepsakes, wraps & surprises.",
        image: "/assets/images/categories/gift-items.webp",
        categorySlugs: ["gift-items"],
        searchKeywords: ["gift", "teddy", "keychain", "toy"],
        occasions: ["birthday"],
        sortOrder: 1,
        isFeatured: true
    },
    {
        name: "Anniversary Gifts",
        slug: "anniversary-gifts",
        description: "Meaningful keepsakes & elegant finishing touches.",
        image: "/assets/images/categories/gift-items.webp",
        categorySlugs: ["gift-items", "accessories-and-personal"],
        searchKeywords: ["chain", "ring", "earring", "gift"],
        occasions: ["anniversary"],
        sortOrder: 2,
        isFeatured: true
    },
    {
        name: "Gifts for Her",
        slug: "gifts-for-her",
        description: "Delicate accessories, lip balms, clips & plush picks.",
        image: "/assets/images/categories/gift-items.webp",
        categorySlugs: ["accessories-and-personal"],
        searchKeywords: ["earring", "hair band", "rose clip", "nail polish", "lip balm", "girls ring", "teddy"],
        recipients: ["mother", "sister", "partner", "friend"],
        sortOrder: 3,
        isFeatured: true
    },
    {
        name: "Gifts for Him",
        slug: "gifts-for-him",
        description: "Pens, watches, tech utility & everyday essentials.",
        image: "/assets/images/categories/pens-pencils.webp",
        categorySlugs: ["electronics-and-utility"],
        searchKeywords: ["fountain pen", "gents ring", "headset", "light watch", "water bottle", "chain"],
        recipients: ["father", "brother", "partner", "friend"],
        sortOrder: 4,
        isFeatured: false
    },
    {
        name: "Kids' Gifts",
        slug: "kids-gifts",
        description: "Playful toys, cartoon pens, slates & colourful kits.",
        image: "/assets/images/categories/toys-fun.webp",
        categorySlugs: ["toys-and-fun"],
        searchKeywords: ["toy", "pikachu", "naruto", "slate", "ball", "bts", "crayons"],
        recipients: ["kids"],
        sortOrder: 5,
        isFeatured: true
    },
    {
        name: "Soft Toys",
        slug: "soft-toys",
        description: "Cuddly plush teddy bears & adorable companions.",
        image: "/assets/images/categories/toys-fun.webp",
        searchKeywords: ["teddy", "toy"],
        sortOrder: 6,
        isFeatured: false
    },
    {
        name: "Decorative Gifts",
        slug: "decorative-gifts",
        description: "Keychains, novelty light finds & gift wraps.",
        image: "/assets/images/categories/gift-items.webp",
        searchKeywords: ["keychain", "light", "gift paper", "gift pack"],
        sortOrder: 7,
        isFeatured: false
    },
    {
        name: "Photo & Desk Frames",
        slug: "photo-frames",
        description: "Memory-ready gifting accessories & wraps.",
        image: "/assets/images/categories/notebooks-paper.webp",
        searchKeywords: ["frame", "camera keychain", "gift pack", "gift paper"],
        sortOrder: 8,
        isFeatured: false
    },
    {
        name: "Stationery Essentials",
        slug: "stationery-essentials",
        description: "Smooth pens, notebooks, exam pads & desk staples.",
        image: "/assets/images/categories/pens-pencils.webp",
        categorySlugs: ["pens-and-pencils", "notebooks-and-registers", "office-supplies", "school-supplies", "exam-essentials"],
        sortOrder: 9,
        isFeatured: true
    },
    {
        name: "Art and Craft",
        slug: "art-and-craft",
        description: "Crayons, colour tapes, adhesives & DIY essentials.",
        image: "/assets/images/categories/office-school.webp",
        categorySlugs: ["art-and-craft", "drawing-materials"],
        sortOrder: 10,
        isFeatured: true
    },
    {
        name: "Cute Accessories",
        slug: "cute-accessories",
        description: "Clips, hair bands, rings, chains & pocket charms.",
        image: "/assets/images/categories/toys-fun.webp",
        categorySlugs: ["accessories-and-personal"],
        sortOrder: 11,
        isFeatured: false
    },
    {
        name: "Gift Combos",
        slug: "gift-combos",
        description: "Thoughtful pairings ready for gifting & return gifts.",
        image: "/assets/images/categories/gift-items.webp",
        categorySlugs: ["gift-items", "stationery-combos"],
        sortOrder: 12,
        isFeatured: false
    }
];

// Deterministic gift-finder metadata tagging (additive only — never overwrites existing prices/stock/names!)
function inferGiftMetadata(p) {
    const n = String(p.name || "").toLowerCase();
    const cat = String(p.categorySlug || "").toLowerCase();
    const rec = new Set();
    const occ = new Set();
    let style = "everyday";

    if (cat === "gift-items" || /(teddy|gift|keychain)/.test(n)) {
        ["friend", "sister", "brother", "partner", "kids"].forEach(r => rec.add(r));
        ["birthday", "anniversary", "festival", "return-gift", "just-because"].forEach(o => occ.add(o));
        style = "thoughtful";
    }
    if (cat === "toys-and-fun" || /(toy|naruto|pikachu|bts|ball|slate|pamparam|friendship)/.test(n)) {
        ["kids", "friend", "brother", "sister"].forEach(r => rec.add(r));
        ["birthday", "return-gift", "festival", "just-because"].forEach(o => occ.add(o));
        style = "playful";
    }
    if (cat === "accessories-and-personal") {
        if (/(gents|kadukan)/.test(n)) {
            ["father", "brother", "partner", "friend"].forEach(r => rec.add(r));
        } else {
            ["mother", "sister", "partner", "friend"].forEach(r => rec.add(r));
        }
        ["birthday", "anniversary", "wedding", "festival", "just-because"].forEach(o => occ.add(o));
        style = "personal";
    }
    if (cat === "pens-and-pencils" || cat === "notebooks-and-registers" || cat === "exam-essentials") {
        ["teacher", "friend", "sister", "brother", "kids", "father"].forEach(r => rec.add(r));
        ["graduation", "thank-you", "return-gift", "birthday"].forEach(o => occ.add(o));
        style = "stationery";
    }
    if (cat === "art-and-craft" || cat === "drawing-materials") {
        ["kids", "sister", "brother", "friend"].forEach(r => rec.add(r));
        ["birthday", "return-gift", "just-because"].forEach(o => occ.add(o));
        style = "creative";
    }
    if (cat === "electronics-and-utility") {
        ["father", "brother", "partner", "friend", "mother"].forEach(r => rec.add(r));
        ["birthday", "graduation", "thank-you", "festival"].forEach(o => occ.add(o));
        style = "practical";
    }
    if (rec.size === 0) {
        ["friend", "teacher", "mother", "father"].forEach(r => rec.add(r));
        ["thank-you", "just-because", "return-gift"].forEach(o => occ.add(o));
    }
    return { recipients: [...rec], occasions: [...occ], giftStyle: style };
}

async function seedBrandExperience() {
    await connectDB();

    // 1. Update StoreSetting default name to FRIENDZ GIFT SHOP if still old default
    await StoreSetting.updateOne(
        { key: "default", storeName: "FRIENDZ Stationery Shop" },
        { $set: { storeName: "FRIENDZ GIFT SHOP", tagline: "Thoughtful Gifts. Beautiful Moments." } }
    );

    // 2. Ensure SiteContent singleton exists
    let sc = await SiteContent.findOne({ key: "default" });
    if (!sc) {
        sc = await SiteContent.create({ key: "default" });
        console.log("[BRAND] Created default SiteContent");
    }

    // 3. Upsert 12 curated GiftCollections non-destructively
    for (const c of COLLECTIONS) {
        const exists = await GiftCollection.findOne({ slug: c.slug });
        if (!exists) {
            await GiftCollection.create(c);
            console.log(`[BRAND] Created collection: ${c.name}`);
        }
    }

    // 4. Enrich Gift Finder metadata only where empty
    const products = await Product.find({});
    let tagged = 0;
    for (const p of products) {
        if (!p.recipients?.length || !p.occasions?.length || !p.giftStyle) {
            const meta = inferGiftMetadata(p);
            if (!p.recipients?.length) p.recipients = meta.recipients;
            if (!p.occasions?.length) p.occasions = meta.occasions;
            if (!p.giftStyle) p.giftStyle = meta.giftStyle;
            await p.save();
            tagged++;
        }
    }

    console.log(`[BRAND] Completed brand seed. GiftCollections: ${COLLECTIONS.length}, products tagged for Gift Finder: ${tagged}`);
    process.exit(0);
}

if (require.main === module) {
    seedBrandExperience().catch(err => {
        console.error("[BRAND] Error:", err);
        process.exit(1);
    });
}

module.exports = { seedBrandExperience };
