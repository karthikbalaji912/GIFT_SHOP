const mongoose = require("mongoose");

const siteContentSchema = new mongoose.Schema({
    key: { type: String, unique: true, default: "default" },
    brandName: { type: String, default: "FRIENDZ GIFT SHOP" },
    tagline: { type: String, default: "Thoughtful Gifts. Beautiful Moments." },
    announcements: {
        type: [String],
        default: [
            "Thoughtful Gifts. Beautiful Moments.",
            "Discover Something Special at FRIENDZ.",
            "Find the Perfect Gift for Every Occasion.",
            "Explore Our Latest Stationery & Gift Collections."
        ]
    },
    hero: {
        eyebrow: { type: String, default: "THE ART OF GIFTING" },
        heading: { type: String, default: "Make Every Moment A Little More Special." },
        subheading: { type: String, default: "Discover thoughtful gifts, beautiful stationery and delightful finds for every occasion. Celebrate the little moments with FRIENDZ." },
        primaryCtaText: { type: String, default: "Explore Collections" },
        primaryCtaLink: { type: String, default: "#collections" },
        secondaryCtaText: { type: String, default: "Discover Bestsellers" },
        secondaryCtaLink: { type: String, default: "#favourites" },
        images: {
            type: [String],
            default: [
                "/assets/images/categories/gift-items.webp",
                "/assets/images/categories/pens-pencils.webp",
                "/assets/images/categories/notebooks-paper.webp",
                "/assets/images/categories/toys-fun.webp"
            ]
        }
    },
    story: {
        eyebrow: { type: String, default: "THE FRIENDZ STORY" },
        heading: { type: String, default: "More Than Gifts. Little Moments of Happiness." },
        paragraphs: {
            type: [String],
            default: [
                "At FRIENDZ, we believe that every gift tells a story. From thoughtful surprises to everyday essentials, we bring together delightful products that make ordinary moments feel special.",
                "Whether you are picking a meaningful present for someone you love, preparing for a festive celebration, or refreshing a student or office desk, every item on our shelves is chosen with warmth, care, and honest value."
            ]
        },
        image: { type: String, default: "/assets/images/categories/gift-items.webp" },
        ctaText: { type: String, default: "Explore Our Collection" },
        ctaLink: { type: String, default: "/shop.html" }
    },
    signature: {
        eyebrow: { type: String, default: "SIGNATURE CURATIONS" },
        heading: { type: String, default: "Thoughtfully Chosen. Beautifully Gifted." },
        items: {
            type: [{
                tag: String,
                title: String,
                description: String,
                image: String,
                link: String
            }],
            default: [
                {
                    tag: "Gifting",
                    title: "Celebration Gift Packs & Plushies",
                    description: "Curated teddy bears, camera keychains, festive gift packs, and satin wraps ready to brighten birthdays and milestones.",
                    image: "/assets/images/categories/gift-items.webp",
                    link: "/shop.html?category=gift-items"
                },
                {
                    tag: "Desk & Study",
                    title: "Refined Stationery Essentials",
                    description: "Smooth gel and fountain pens, stitched notebooks, A4 sheets, and smart desk tools for focused learning and work.",
                    image: "/assets/images/categories/pens-pencils.webp",
                    link: "/shop.html?category=pens-and-pencils"
                },
                {
                    tag: "Creativity",
                    title: "Art, Craft & Playful Keepsakes",
                    description: "Wax crayons, colourful tapes, adhesives, magnetic slates, and charming accessories for creative minds of every age.",
                    image: "/assets/images/categories/toys-fun.webp",
                    link: "/shop.html?category=toys-and-fun"
                }
            ]
        }
    },
    editorial: {
        eyebrow: { type: String, default: "CURATED WITH LOVE" },
        heading: { type: String, default: "Every Little Detail Matters." },
        items: {
            type: [{
                title: String,
                text: String,
                image: String
            }],
            default: [
                {
                    title: "The Joy of Giving",
                    text: "A well-chosen present turns an ordinary day into a lasting memory. We curate gifts that feel personal, cheerful, and easy to love.",
                    image: "/assets/images/categories/gift-items.webp"
                },
                {
                    title: "Everyday Inspiration",
                    text: "Crisp paper, dependable pens, and organized desk tools bring calm joy to classrooms, studios, and workspaces alike.",
                    image: "/assets/images/categories/notebooks-paper.webp"
                },
                {
                    title: "Personal Touches",
                    text: "Add a personal gift message at checkout and choose wrapping options when enabled by the store for a thoughtful finish.",
                    image: "/assets/images/categories/office-school.webp"
                }
            ]
        }
    },
    socialGallery: {
        heading: { type: String, default: "Follow the FRIENDZ Moments" },
        subtitle: { type: String, default: "A glimpse inside our seasonal finds, gift wrapping, and everyday stationery inspiration." },
        handle: { type: String, default: "" }, // Empty until owner configures real Instagram handle!
        followUrl: { type: String, default: "" },
        images: {
            type: [{
                image: String,
                caption: String,
                link: String
            }],
            default: []
        }
    },
    contactInfo: {
        businessHours: { type: String, default: "" },
        googleMapsUrl: { type: String, default: "" },
        instagramUrl: { type: String, default: "" }
    },
    giftWrapping: {
        enabled: { type: Boolean, default: false },
        fee: { type: Number, default: 30, min: 0 },
        label: { type: String, default: "Gift Wrapping with Ribbon" },
        description: { type: String, default: "Wrapped with emerald & gold gift paper and a neat satin ribbon." }
    },
    testimonialsVisible: { type: Boolean, default: true },
    footerDescription: {
        type: String,
        default: "A modern destination for thoughtful gifts, curated stationery, creative craft supplies, and everyday delights — celebrating the little moments that matter."
    },
    // Draft snapshot for safe admin preview before publishing
    draft: { type: Object, default: null },
    hasUnpublishedChanges: { type: Boolean, default: false },
    publishedAt: { type: Date, default: null },
    updatedBy: { type: String, default: "" }
}, { timestamps: true });

module.exports = mongoose.model("SiteContent", siteContentSchema);
