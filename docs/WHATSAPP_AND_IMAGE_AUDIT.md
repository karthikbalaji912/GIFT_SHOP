# FRIENDZ GIFT SHOP — WhatsApp-First & Product Image Audit Report

**Date:** 2026-12-30  
**Official WhatsApp Number:** `+91 883 863 2600` (`https://wa.me/918838632600`)

---

## 1. Email-to-WhatsApp Customer Communication Audit

| Workflow | Previous Channel | Recommended Channel | Notes |
|---|---|---|---|
| Product enquiries | Contact form (email-based) | **WhatsApp-First** (+ optional form) | Instant contextual `wa.me` with SKU, price, qty, and URL |
| Cart / order enquiries | Website checkout only | **Dual Path:** Website Checkout + **Order via WhatsApp** | WhatsApp enquiry is never treated as paid/confirmed |
| Gift recommendations / Gift Finder help | None | **WhatsApp-First** | Direct chat assistance from Gift Finder & homepage CTA |
| Custom / Bulk / Corporate / Festival gift enquiries | Contact form | **WhatsApp-First** + MongoDB `WhatsAppEnquiry` log | Logged in Admin → WhatsApp Enquiries for tracking |
| Delivery / availability questions | Contact form | **WhatsApp-First** | Contextual link on PDP, Cart, Checkout, Track Order, FAQ |
| Post-order confirmation summary | Webpage only | **Website Confirmation + Send Order Details on WhatsApp** | Enabled strictly after backend creates real Order ID |
| Password reset / account recovery | Email (`SMTP_*`) | **KEEP Email** | Required for security-sensitive token recovery |
| Security / internal audit / Telegram alerts | Server Telegram Bot | **KEEP Telegram** | Owner-facing real-time alerts (low stock, daily close, orders) |
| Optional automated outbound order templates | None | **Configurable WhatsApp Cloud API** | Requires Meta Business credentials & customer opt-in |

---

## 2. Pre-Transformation Product Image Audit (78 Live Products)

Before generating individual studio images, all 78 live products shared **7 category images**:
- `pens-pencils.webp`: 19 products
- `toys-fun.webp`: 15 products
- `cute-accessories.webp`: 14 products
- `office-school.webp`: 11 products
- `notebooks-paper.webp`: 7 products
- `gift-items.webp`: 6 products
- `art-craft.webp`: 6 products

### Image Classification Strategy (Strict Accuracy Policy)

1. **Unambiguous generic products** → Generate clean, warm-ivory studio product photography reflecting exact type, color, and material (`NO fake brand logos`, `NO misleading packaging`).
2. **Branded / character / region-specific items** where exact shelf appearance or packaging cannot be verified without photographing the real store item → Flag as `needs_verification` in **Admin → Image Audit** with a neutral category visual so the store owner can upload actual shelf photos:
   - Examples: `BTS Pen`, `Pikachu Pen`, `Naruto Card`, `Reynolds 045 Blue Pen`, `Reynolds Vista Blue Pen`, `Reynolds Pen`, `Supra Slider Blue Pen`, `Surya Pen`, `Meen Pen`, `XO Pen Blue/Black`, `XO Glow Pen Blue/Black/Red`, `Fevicol`, `Feviquick`, `Kadukan (Boys)`, `Pottu`, `Santhu Pottu`, `Light Pamparam`, `HW Battery`, `Remote Battery`.
3. **Never delete or overwrite** existing custom uploads without backup. Store optimized individual WebP assets under `public/assets/images/products/`.
