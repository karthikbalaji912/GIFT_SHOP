/* =====================================================================
   FRIENDZ GIFT SHOP — PREMIUM BRAND STOREFRONT CORE RUNTIME
   Preserves 100% of cart, auth, wishlist, search, quick-view & toast logic.
   ===================================================================== */

(function () {
    "use strict";

    const GUEST_CART_KEY = "friendz_guest_cart_v2";
    const RECENT_SEARCH_KEY = "friendz_recent_searches";
    const RECENT_VIEWED_KEY = "friendz_recently_viewed";
    const LOADER_SEEN_KEY = "friendz_gift_loader_seen_v2";
    const FALLBACK_IMG = "/assets/images/categories/gift-items.webp";

    const isPreviewMode = new URLSearchParams(location.search).get("preview") === "1";

    const Friendz = {
        settings: null,
        brand: null,
        collections: [],
        user: null,
        wishlistIds: new Set(),
        cart: { items: [], subtotal: 0, itemDiscount: 0, couponCode: "", couponDiscount: 0, shippingCharge: 0, taxAmount: 0, grandTotal: 0, totalSavings: 0, freeShippingThreshold: 499, amountForFreeShipping: 499 },
        _annTimer: null,
        _revealObserver: null,

        // ---------- HELPERS ----------
        esc(str) {
            return String(str ?? "")
                .replace(/&/g, "&amp;").replace(/</g, "&lt;")
                .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
        },
        inr(n) {
            const sym = this.settings?.currencySymbol || "₹";
            const num = Number(n) || 0;
            return sym + num.toLocaleString("en-IN", { maximumFractionDigits: num % 1 === 0 ? 0 : 2 });
        },

        // ---------- WHATSAPP-FIRST HELPERS (Official +91 883 863 2600) ----------
        waSvgIcon() {
            return `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.52 3.48A11.86 11.86 0 0 0 12.04 0C5.46 0 .1 5.36.1 11.94c0 2.1.55 4.15 1.59 5.95L0 24l6.28-1.65a11.9 11.9 0 0 0 5.76 1.47h.01c6.58 0 11.94-5.36 11.94-11.94 0-3.19-1.24-6.19-3.47-8.4Zm-8.48 18.31h-.01a9.89 9.89 0 0 1-5.04-1.38l-.36-.21-3.73.98.99-3.64-.24-.37a9.9 9.9 0 0 1-1.52-5.23c0-5.46 4.44-9.9 9.9-9.9 2.64 0 5.13 1.03 7 2.9a9.84 9.84 0 0 1 2.9 7c0 5.46-4.44 9.85-9.89 9.85Zm5.43-7.4c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.07-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.21 3.08.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.63.71.22 1.36.19 1.87.12.57-.08 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35Z"/></svg>`;
        },
        waNumber() {
            const raw = this.settings?.whatsappNumber || "918838632600";
            return String(raw).replace(/\D/g, "") || "918838632600";
        },
        waDisplayNumber() {
            return this.settings?.whatsappConfig?.displayNumber || "+91 883 863 2600";
        },
        waCfg() {
            return this.settings?.whatsappConfig || { enabled: true, floatingEnabled: true, floatingTooltip: "Chat with FRIENDZ", ctaTexts: {} };
        },
        waLink(message = "") {
            const text = message || this.waCfg().defaultGreeting || "Hello FRIENDZ GIFT SHOP! I would like help finding a gift.";
            return `https://wa.me/${this.waNumber()}?text=${encodeURIComponent(text)}`;
        },
        buildProductWaMessage(product, quantity = 1, variant = null, mode = "order") {
            const price = variant ? variant.price : product.price;
            const sku = variant ? variant.sku : product.sku;
            const name = variant ? `${product.name} (${variant.label})` : product.name;
            const url = `${location.origin}/product.html?slug=${encodeURIComponent(product.slug || product.sku)}`;
            if (mode === "ask") {
                return `FRIENDZ GIFT SHOP\n\nHello FRIENDZ!\n\nI have a question about this product:\n\nProduct: ${name}\nSKU: ${sku}\nPrice: ${this.inr(price)}\nProduct URL: ${url}\n\nCould you please share more details?`;
            }
            return `FRIENDZ GIFT SHOP\n\nHello FRIENDZ!\n\nI am interested in ordering this product.\n\nProduct: ${name}\nSKU: ${sku}\nPrice: ${this.inr(price)}\nQuantity: ${quantity}\nProduct URL: ${url}\n\nPlease confirm availability and ordering details.`;
        },
        buildCartWaMessage(cart, extra = {}) {
            const lines = ["FRIENDZ GIFT SHOP", "", "Hello FRIENDZ!", "I would like to enquire / order the following items:", ""];
            if (this.user?.name || extra.customerName) lines.push(`Customer: ${extra.customerName || this.user.name}`);
            if (extra.pincode) lines.push(`Delivery PIN Code: ${extra.pincode}`);
            if (this.user?.name || extra.pincode) lines.push("");
            (cart.items || []).forEach((it, idx) => {
                lines.push(`${idx + 1}. ${it.name}${it.variantLabel ? ` (${it.variantLabel})` : ""}`);
                lines.push(`   SKU: ${it.sku} | Qty: ${it.quantity} | Price: ${this.inr(it.unitPrice)} | Subtotal: ${this.inr(it.lineTotal)}`);
            });
            lines.push("");
            lines.push(`Subtotal: ${this.inr(cart.subtotal)}`);
            if (cart.couponCode && cart.couponDiscount > 0) lines.push(`Coupon (${cart.couponCode}): -${this.inr(cart.couponDiscount)}`);
            if (extra.giftWrap || cart.giftWrapping?.enabled) lines.push(`Gift Wrapping: Requested (${this.inr(cart.giftWrapping?.fee || cart.giftWrapping?.unitFee || 0)})`);
            if (extra.giftMessage) lines.push(`Gift Message: "${extra.giftMessage}"`);
            lines.push(`Estimated Delivery: ${cart.shippingCharge > 0 ? this.inr(cart.shippingCharge) : "FREE (or to be confirmed)"}`);
            lines.push(`Estimated Total: ${this.inr(cart.grandTotal)}`);
            lines.push("", "Note: This is a WhatsApp order enquiry (not yet paid). Please confirm availability & payment details.");
            return lines.join("\n");
        },
        buildOrderWaMessage(order) {
            const lines = [
                "FRIENDZ GIFT SHOP", "",
                `Order Reference: ${order.orderNumber}`,
                `Customer: ${order.customer?.name || ""}`,
                `Payment Method: ${order.paymentMethod} (${order.paymentStatus})`,
                "", "Items:"
            ];
            (order.items || []).forEach((it, i) => lines.push(`${i + 1}. ${it.name} x ${it.quantity} = ${this.inr(it.lineTotal)}`));
            lines.push("", `Grand Total: ${this.inr(order.grandTotal)}`);
            if (order.giftWrapping?.enabled) lines.push("Gift Wrapping: Yes");
            if (order.giftMessage) lines.push(`Gift Message: "${order.giftMessage}"`);
            lines.push("", "Please share delivery updates here. Thank you!");
            return lines.join("\n");
        },
        logAndOpenWa({ enquiryType = "support", message, customerName = "", phone = "", sku = "", productName = "", quantity = 1, orderNumber = "" }) {
            const url = this.waLink(message);
            // Fire-and-forget log so click-to-chat opens immediately without popup blocking
            fetch("/api/whatsapp/enquiries", {
                method: "POST",
                credentials: "same-origin",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    enquiryType, message, customerName: customerName || this.user?.name || "",
                    phone: phone || this.user?.phone || "", sku, productName, quantity, orderNumber,
                    sourcePage: location.pathname + location.search
                })
            }).catch(() => {});
            window.open(url, "_blank", "noopener,noreferrer");
            return url;
        },
        imgSrc(url) {
            return (url && typeof url === "string" && url.trim()) ? url : FALLBACK_IMG;
        },
        async api(path, options = {}) {
            const opts = { credentials: "same-origin", headers: { ...(options.headers || {}) }, ...options };
            if (opts.body && typeof opts.body === "object" && !(opts.body instanceof FormData)) {
                opts.headers["Content-Type"] = "application/json";
                opts.body = JSON.stringify(opts.body);
            }
            const res = await fetch(path, opts);
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                const err = new Error(data.message || `Request failed (${res.status})`);
                err.status = res.status; err.code = data.code; err.data = data;
                throw err;
            }
            return data;
        },
        toast(message, type = "success") {
            let wrap = document.getElementById("friendz-toasts");
            if (!wrap) {
                wrap = document.createElement("div");
                wrap.id = "friendz-toasts";
                wrap.className = "toast-container";
                document.body.appendChild(wrap);
            }
            const el = document.createElement("div");
            el.className = `toast ${type}`;
            el.setAttribute("role", "status");
            el.textContent = message;
            wrap.appendChild(el);
            setTimeout(() => {
                el.style.opacity = "0"; el.style.transform = "translateY(8px)";
                setTimeout(() => el.remove(), 220);
            }, 3400);
        },

        // ---------- IMMERSIVE BRAND LOADING SCREEN ----------
        showInitialLoader() {
            const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
            if (reduced || sessionStorage.getItem(LOADER_SEEN_KEY)) return;
            sessionStorage.setItem(LOADER_SEEN_KEY, "1");

            const particles = Array.from({ length: 14 }, (_, i) => {
                const left = 22 + ((i * 37) % 56);
                const top = 30 + ((i * 29) % 36);
                const delay = (i * 0.14).toFixed(2);
                const size = 2.5 + (i % 3);
                return `<span class="loader-particle" style="left:${left}%;top:${top}%;width:${size}px;height:${size}px;animation-delay:${delay}s;"></span>`;
            }).join("");

            const loader = document.createElement("div");
            loader.className = "brand-loader";
            loader.id = "brandLoader";
            loader.setAttribute("aria-label", "Loading FRIENDZ GIFT SHOP");
            loader.innerHTML = `
                <div class="loader-particles" aria-hidden="true">${particles}</div>
                <div class="loader-emblem-wrap">
                    <img src="/assets/logo-512.png" alt="FRIENDZ GIFT SHOP">
                </div>
                <div class="loader-brand">FRIENDZ GIFT SHOP</div>
                <div class="loader-tagline">Thoughtful Gifts. Beautiful Moments.</div>
                <div class="loader-progress" aria-hidden="true"><span></span></div>
            `;
            document.body.appendChild(loader);

            const dismiss = () => {
                if (!loader.parentNode || loader.classList.contains("hidden")) return;
                loader.classList.add("hidden");
                setTimeout(() => loader.remove(), 600);
            };
            // Smooth reveal (~1.25s) with hard failsafe (never gets stuck!)
            setTimeout(dismiss, 1250);
            window.addEventListener("load", () => setTimeout(dismiss, 950), { once: true });
        },

        // ---------- SCROLL PROGRESS, HEADER ELEVATION & REVEALS ----------
        initScrollChrome() {
            let bar = document.getElementById("scrollProgress");
            if (!bar) {
                bar = document.createElement("div");
                bar.id = "scrollProgress";
                bar.className = "scroll-progress";
                document.body.appendChild(bar);
            }
            const onScroll = () => {
                const y = window.scrollY || 0;
                const docH = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
                bar.style.width = `${Math.min(100, (y / docH) * 100)}%`;
                document.querySelector(".site-header")?.classList.toggle("scrolled", y > 24);
                document.getElementById("backToTopBtn")?.classList.toggle("show", y > 420);
            };
            window.addEventListener("scroll", onScroll, { passive: true });
            onScroll();
        },

        observeReveals(scope = document) {
            const els = Array.from(scope.querySelectorAll(".reveal, .reveal-left, .reveal-scale"));
            if (!els.length) return;
            const revealVisible = () => {
                const vh = window.innerHeight || 900;
                els.forEach(el => {
                    if (el.classList.contains("in-view")) return;
                    const rect = el.getBoundingClientRect();
                    if (rect.top < vh + 140) el.classList.add("in-view");
                });
            };
            if (!("IntersectionObserver" in window)) {
                els.forEach(el => el.classList.add("in-view"));
                return;
            }
            if (!this._revealObserver) {
                this._revealObserver = new IntersectionObserver((entries, obs) => {
                    entries.forEach(entry => {
                        if (entry.isIntersecting) {
                            entry.target.classList.add("in-view");
                            obs.unobserve(entry.target);
                        }
                    });
                }, { threshold: 0.01, rootMargin: "140px 0px 140px 0px" });
            }
            els.forEach(el => this._revealObserver.observe(el));
            window.addEventListener("scroll", revealVisible, { passive: true });
            revealVisible();
            setTimeout(() => els.forEach(el => el.classList.add("in-view")), 1100);
        },

        // ---------- GUEST CART & RECENTLY VIEWED ----------
        getGuestCart() {
            try {
                const raw = JSON.parse(localStorage.getItem(GUEST_CART_KEY) || "null");
                if (raw && Array.isArray(raw.items)) return raw;
            } catch {}
            return { items: [], couponCode: "" };
        },
        saveGuestCart(obj) {
            localStorage.setItem(GUEST_CART_KEY, JSON.stringify({ items: obj.items || [], couponCode: obj.couponCode || "" }));
        },
        clearGuestCart() { localStorage.removeItem(GUEST_CART_KEY); },

        trackRecentlyViewed(product) {
            if (!product || !product.sku) return;
            try {
                let list = JSON.parse(localStorage.getItem(RECENT_VIEWED_KEY) || "[]");
                list = list.filter(x => x.sku !== product.sku);
                list.unshift({
                    sku: product.sku, slug: product.slug || product.sku,
                    name: product.name, price: product.price, mrp: product.mrp || product.price,
                    img: (product.images && product.images[0]) || product.img || FALLBACK_IMG,
                    categoryName: product.categoryName || ""
                });
                localStorage.setItem(RECENT_VIEWED_KEY, JSON.stringify(list.slice(0, 10)));
            } catch {}
        },
        getRecentlyViewed() {
            try { return JSON.parse(localStorage.getItem(RECENT_VIEWED_KEY) || "[]"); } catch { return []; }
        },

        // ---------- RENDER HEADER, DROPDOWN, SEARCH OVERLAY, DRAWERS & FOOTER ----------
        renderHeaderFooter() {
            const s = this.settings || {};
            const b = this.brand || {};
            const announcements = (b.announcements && b.announcements.length > 0)
                ? b.announcements
                : ["Thoughtful Gifts. Beautiful Moments.", "Discover Something Special at FRIENDZ.", "Find the Perfect Gift for Every Occasion."];

            const headerEl = document.getElementById("site-header");
            if (headerEl) {
                const closedBanner = s.isShopOpen === false
                    ? `<div class="store-closed-banner">${this.esc(s.closedMessage || "Store is currently closed.")}${s.allowOrdersWhenClosed ? " Pre-orders are open." : " Checkout is paused until we reopen."}</div>`
                    : "";
                const previewBanner = b._isPreview
                    ? `<div class="preview-banner">DRAFT PREVIEW MODE — These unpublished changes are visible only to admins.</div>`
                    : "";

                const ddItems = (this.collections.length > 0 ? this.collections : [
                    { name: "Birthday Gifts", slug: "birthday-gifts" },
                    { name: "Anniversary Gifts", slug: "anniversary-gifts" },
                    { name: "Stationery Essentials", slug: "stationery-essentials" },
                    { name: "Art and Craft", slug: "art-and-craft" }
                ]).slice(0, 12);

                const isHome = location.pathname === "/" || location.pathname === "/index.html";
                const linkFor = anchor => isHome ? anchor : `/${anchor}`;

                headerEl.innerHTML = `
                    ${previewBanner}
                    <div class="announcement-bar" id="annBar">
                        <span id="annText">${this.esc(announcements[0])}</span>
                        <a href="/shop.html">Explore&nbsp;&rarr;</a>
                    </div>
                    ${closedBanner}
                    <header class="site-header" id="mainHeader">
                        <div class="container header-inner">
                            <button type="button" class="icon-action mobile-menu-btn" id="mobileMenuOpen" aria-label="Open navigation menu">
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M3 6h18M3 12h18M3 18h18"/></svg>
                            </button>
                            <a href="/" class="brand-link" aria-label="FRIENDZ GIFT SHOP Home">
                                <img src="/assets/logo-400.webp" alt="FRIENDZ GIFT SHOP Official Logo" class="brand-logo-img">
                                <span class="brand-wordmark">
                                    <strong>FRIENDZ</strong>
                                    <span>Gift Shop</span>
                                </span>
                            </a>

                            <nav class="header-center-nav" aria-label="Primary navigation">
                                <div class="h-nav-item"><a href="/" class="h-nav-link ${isHome ? "active" : ""}">Home</a></div>
                                <div class="h-nav-item"><a href="${linkFor("#story")}" class="h-nav-link">Our Story</a></div>
                                <div class="h-nav-item">
                                    <a href="${linkFor("#collections")}" class="h-nav-link ${location.pathname.includes("shop") ? "active" : ""}">Collections <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="m6 9 6 6 6-6"/></svg></a>
                                    <div class="nav-dropdown" role="menu">
                                        ${ddItems.map(c => `<a href="/shop.html?collection=${encodeURIComponent(c.slug)}" role="menuitem"><span>${this.esc(c.name)}</span><span style="color:var(--gold-600);">&rsaquo;</span></a>`).join("")}
                                    </div>
                                </div>
                                <div class="h-nav-item"><a href="/shop.html?bestseller=true" class="h-nav-link">Bestsellers</a></div>
                                <div class="h-nav-item"><a href="${linkFor("#gift-finder")}" class="h-nav-link">Gift Ideas</a></div>
                                <div class="h-nav-item"><a href="/contact.html" class="h-nav-link ${location.pathname.includes("contact") ? "active" : ""}">Contact</a></div>
                            </nav>

                            <div class="header-actions">
                                <button type="button" class="icon-action" id="openSearchOverlayBtn" aria-label="Search products">
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
                                </button>
                                <a href="/wishlist.html" class="icon-action" aria-label="Wishlist">
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M12 21s-7-4.5-9-9.5C1.3 7.3 4.2 4 7.7 4c2 0 3.4 1.1 4.3 2.4C12.9 5.1 14.3 4 16.3 4 19.8 4 22.7 7.3 21 11.5 19 16.5 12 21 12 21Z"/></svg>
                                    <span class="count-badge empty" id="headerWishCount">0</span>
                                </a>
                                <a href="/account.html" class="icon-action" aria-label="Account">
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5"/></svg>
                                </a>
                                <button type="button" class="icon-action" id="openCartDrawerBtn" aria-label="Shopping Cart">
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M6 6h15l-1.5 9h-12z"/><circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M6 6 5 3H2"/></svg>
                                    <span class="count-badge empty" id="headerCartCount">0</span>
                                </button>
                            </div>
                        </div>
                    </header>

                    <!-- Search Overlay -->
                    <div class="search-overlay" id="searchOverlay" role="dialog" aria-modal="true" aria-label="Search store">
                        <div class="search-overlay-card">
                            <form class="search-overlay-form" id="overlaySearchForm" autocomplete="off">
                                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--emerald-800)" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
                                <input type="search" id="overlaySearchInput" placeholder="Search gifts, pens, teddy bears, notebooks, SKU…" aria-label="Search products">
                                <button type="button" id="closeSearchOverlayBtn" aria-label="Close search" style="font-size:1.5rem;color:var(--text-muted);padding:0 6px;">&times;</button>
                            </form>
                            <div id="overlaySearchResults"></div>
                        </div>
                    </div>

                    <!-- Mobile Drawer -->
                    <div class="mobile-drawer-overlay" id="mobileDrawerOverlay"></div>
                    <aside class="mobile-drawer" id="mobileDrawer" aria-label="Mobile menu">
                        <div class="mobile-drawer-head">
                            <div class="cd-head-brand">
                                <img src="/assets/logo-400.webp" alt="FRIENDZ GIFT SHOP">
                                <strong style="font-family:var(--font-display);letter-spacing:0.06em;">FRIENDZ</strong>
                            </div>
                            <button id="mobileMenuClose" class="cd-close" aria-label="Close menu">&times;</button>
                        </div>
                        <div class="mobile-drawer-links">
                            <a href="/">Home <span>&rsaquo;</span></a>
                            <a href="${linkFor("#story")}">Our Story <span>&rsaquo;</span></a>
                            <a href="${linkFor("#collections")}">Collections <span>&rsaquo;</span></a>
                            <a href="/shop.html">All Products <span>&rsaquo;</span></a>
                            <a href="/shop.html?bestseller=true">Bestsellers <span>&rsaquo;</span></a>
                            <a href="${linkFor("#gift-finder")}">Gift Finder <span>&rsaquo;</span></a>
                            <a href="/shop.html?category=pens-and-pencils">Stationery Essentials <span>&rsaquo;</span></a>
                            <a href="/orders.html">My Orders <span>&rsaquo;</span></a>
                            <a href="/track-order.html">Track Order <span>&rsaquo;</span></a>
                            <a href="/wishlist.html">Wishlist <span>&rsaquo;</span></a>
                            <a href="/account.html">Account <span>&rsaquo;</span></a>
                            <a href="/faq.html">FAQ <span>&rsaquo;</span></a>
                            <a href="/contact.html">Contact <span>&rsaquo;</span></a>
                        </div>
                    </aside>

                    <!-- Mini Cart Drawer -->
                    <div class="drawer-overlay" id="cartOverlay"></div>
                    <aside class="cart-drawer" id="cartDrawer" aria-label="Shopping cart">
                        <div class="cd-head">
                            <div class="cd-head-brand">
                                <img src="/assets/logo-400.webp" alt="FRIENDZ">
                                <h3>Your Gift Bag</h3>
                            </div>
                            <button type="button" class="cd-close" id="closeCartDrawerBtn" aria-label="Close cart">&times;</button>
                        </div>
                        <div class="cd-ship-bar" id="cdShipBar">Free standard delivery on orders above ₹499</div>
                        <div class="cd-body" id="cdBody"></div>
                        <div class="cd-foot" id="cdFoot"></div>
                    </aside>

                    <!-- Quick View Modal -->
                    <div class="modal-overlay" id="quickViewModal" role="dialog" aria-modal="true" aria-label="Product Quick View">
                        <div class="modal-card">
                            <button class="modal-close" id="closeQuickViewBtn" aria-label="Close quick view">&times;</button>
                            <div id="quickViewContent"></div>
                        </div>
                    </div>
                `;

                // Rotate announcements gently
                if (this._annTimer) clearInterval(this._annTimer);
                if (announcements.length > 1) {
                    let idx = 0;
                    this._annTimer = setInterval(() => {
                        idx = (idx + 1) % announcements.length;
                        const t = document.getElementById("annText");
                        if (!t) return;
                        t.classList.remove("ann-fade");
                        void t.offsetWidth;
                        t.textContent = announcements[idx];
                        t.classList.add("ann-fade");
                    }, 4200);
                }

                this.bindHeaderEvents();
            }

            // Signature Deep-Emerald Footer
            const footerEl = document.getElementById("site-footer");
            if (footerEl) {
                const contactLines = [];
                if (s.storeAddress) contactLines.push(`<li>${this.esc(s.storeAddress)}</li>`);
                if (s.contactPhone) contactLines.push(`<li>Phone: <a href="tel:${this.esc(s.contactPhone)}">${this.esc(s.contactPhone)}</a></li>`);
                if (s.contactEmail) contactLines.push(`<li>Email: <a href="mailto:${this.esc(s.contactEmail)}">${this.esc(s.contactEmail)}</a></li>`);
                if (b.contactInfo?.businessHours) contactLines.push(`<li>Hours: ${this.esc(b.contactInfo.businessHours)}</li>`);
                if (b.contactInfo?.instagramUrl) contactLines.push(`<li><a href="${this.esc(b.contactInfo.instagramUrl)}" target="_blank" rel="noopener noreferrer">Instagram &rarr;</a></li>`);
                if (contactLines.length === 0) contactLines.push(`<li>Reach us anytime via our <a href="/contact.html" style="color:var(--gold-400);text-decoration:underline;">Contact Page</a>.</li>`);

                footerEl.innerHTML = `
                    <footer class="site-footer">
                        <div class="container">
                            <div class="footer-grid">
                                <div>
                                    <div class="footer-brand">
                                        <img src="/assets/logo-400.webp" alt="FRIENDZ GIFT SHOP Logo" loading="lazy">
                                        <div>
                                            <strong>FRIENDZ GIFT SHOP</strong>
                                            <span>Thoughtful Gifts &middot; Stationery</span>
                                        </div>
                                    </div>
                                    <p class="footer-desc">${this.esc(b.footerDescription || "Thoughtful gifts, beautiful stationery, and delightful everyday finds — celebrating the little moments that matter.")}</p>
                                </div>
                                <div class="footer-col">
                                    <h4>Collections</h4>
                                    <ul class="footer-links">
                                        <li><a href="/shop.html?collection=birthday-gifts">Birthday Gifts</a></li>
                                        <li><a href="/shop.html?collection=gifts-for-her">Gifts for Her</a></li>
                                        <li><a href="/shop.html?collection=gifts-for-him">Gifts for Him</a></li>
                                        <li><a href="/shop.html?collection=kids-gifts">Kids' Gifts</a></li>
                                        <li><a href="/shop.html?collection=stationery-essentials">Stationery Essentials</a></li>
                                        <li><a href="/shop.html?collection=art-and-craft">Art &amp; Craft</a></li>
                                    </ul>
                                </div>
                                <div class="footer-col">
                                    <h4>Customer Care</h4>
                                    <ul class="footer-links">
                                        <li><a href="/account.html">My Account</a></li>
                                        <li><a href="/orders.html">My Orders</a></li>
                                        <li><a href="/track-order.html">Track Order</a></li>
                                        <li><a href="/wishlist.html">Wishlist</a></li>
                                        <li><a href="/faq.html">FAQ</a></li>
                                        <li><a href="${this.esc(this.waLink("Hello FRIENDZ GIFT SHOP! I need assistance with my shopping."))}" target="_blank" rel="noopener noreferrer" style="color:#5ee88d;font-weight:700;">WhatsApp: ${this.esc(this.waDisplayNumber())}</a></li>
                                        <li><a href="/policies.html#shipping">Shipping &amp; Returns</a></li>
                                    </ul>
                                </div>
                                <div class="footer-col">
                                    <h4>Connect</h4>
                                    <ul class="footer-links">
                                        ${contactLines.join("")}
                                        <li><a href="/#newsletter">Subscribe for Updates</a></li>
                                    </ul>
                                </div>
                            </div>
                            <div class="footer-bottom">
                                <span>&copy; ${new Date().getFullYear()} ${this.esc(s.storeName || "FRIENDZ GIFT SHOP")}. All rights reserved.</span>
                                <span>Made with warmth &middot; <a href="/policies.html#privacy">Privacy</a> &middot; <a href="/policies.html#terms">Terms</a> &middot; <a href="/admin/" style="color:var(--gold-400);">Staff Console</a></span>
                            </div>
                        </div>
                    </footer>
                    ${this.waCfg().enabled !== false && this.waCfg().floatingEnabled !== false ? `<a class="whatsapp-fab" href="${this.esc(this.waLink())}" target="_blank" rel="noopener noreferrer" data-tooltip="${this.esc(this.waCfg().floatingTooltip || "Chat with FRIENDZ")}" aria-label="Chat with FRIENDZ on WhatsApp">${this.waSvgIcon()}</a>` : ""}
                    <button type="button" class="back-to-top" id="backToTopBtn" aria-label="Back to top">&uarr;</button>
                `;
                document.getElementById("backToTopBtn")?.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
            }

            this.updateHeaderBadges();
        },

        bindHeaderEvents() {
            const toggleMenu = open => {
                document.getElementById("mobileDrawer")?.classList.toggle("open", open);
                document.getElementById("mobileDrawerOverlay")?.classList.toggle("open", open);
            };
            document.getElementById("mobileMenuOpen")?.addEventListener("click", () => toggleMenu(true));
            document.getElementById("mobileMenuClose")?.addEventListener("click", () => toggleMenu(false));
            document.getElementById("mobileDrawerOverlay")?.addEventListener("click", () => toggleMenu(false));
            document.querySelectorAll("#mobileDrawer a").forEach(a => a.addEventListener("click", () => toggleMenu(false)));

            document.getElementById("openCartDrawerBtn")?.addEventListener("click", () => this.openCartDrawer());
            document.getElementById("closeCartDrawerBtn")?.addEventListener("click", () => this.closeCartDrawer());
            document.getElementById("cartOverlay")?.addEventListener("click", () => this.closeCartDrawer());
            document.getElementById("closeQuickViewBtn")?.addEventListener("click", () => this.closeQuickView());
            document.getElementById("quickViewModal")?.addEventListener("click", e => { if (e.target.id === "quickViewModal") this.closeQuickView(); });

            // Search Overlay
            const sOverlay = document.getElementById("searchOverlay");
            const sInput = document.getElementById("overlaySearchInput");
            const sRes = document.getElementById("overlaySearchResults");
            const openSearch = () => {
                sOverlay.classList.add("open");
                setTimeout(() => sInput.focus(), 60);
                loadSuggestions(sInput.value.trim());
            };
            const closeSearch = () => sOverlay.classList.remove("open");

            document.getElementById("openSearchOverlayBtn")?.addEventListener("click", openSearch);
            document.getElementById("closeSearchOverlayBtn")?.addEventListener("click", closeSearch);
            sOverlay?.addEventListener("click", e => { if (e.target === sOverlay) closeSearch(); });
            document.addEventListener("keydown", e => { if (e.key === "Escape") { closeSearch(); this.closeQuickView(); this.closeCartDrawer(); } });

            const saveRecent = term => {
                if (!term) return;
                try {
                    let rec = JSON.parse(localStorage.getItem(RECENT_SEARCH_KEY) || "[]");
                    rec = [term, ...rec.filter(x => x.toLowerCase() !== term.toLowerCase())].slice(0, 6);
                    localStorage.setItem(RECENT_SEARCH_KEY, JSON.stringify(rec));
                } catch {}
            };

            const loadSuggestions = async q => {
                try {
                    const data = await this.api(`/api/catalog/search-suggestions?q=${encodeURIComponent(q)}`);
                    let recent = [];
                    try { recent = JSON.parse(localStorage.getItem(RECENT_SEARCH_KEY) || "[]"); } catch {}
                    let html = "";
                    if (!q && recent.length > 0) {
                        html += `<div class="sd-heading"><span>Recent Searches</span><button type="button" class="sd-clear-btn" data-clear-recent>Clear</button></div><div class="sd-chip-list">${recent.map(r => `<a href="/shop.html?q=${encodeURIComponent(r)}" class="sd-chip">${this.esc(r)}</a>`).join("")}</div>`;
                    }
                    if (data.categories?.length) {
                        html += `<div class="sd-heading"><span>Categories</span></div><div class="sd-chip-list">${data.categories.map(c => `<a href="/shop.html?category=${encodeURIComponent(c.slug)}" class="sd-chip">${this.esc(c.name)}</a>`).join("")}</div>`;
                    }
                    html += `<div class="sd-heading"><span>${q ? "Matching Products" : "Popular Picks"}</span></div>`;
                    if (data.products?.length) {
                        html += data.products.map(p => `
                            <a href="/product.html?slug=${encodeURIComponent(p.slug || p.sku)}" class="sd-item">
                                <img src="${this.esc(this.imgSrc((p.images && p.images[0]) || p.img))}" alt="${this.esc(p.name)}" loading="lazy">
                                <div class="sd-item-info"><div class="sd-item-title">${this.esc(p.name)}</div><div class="sd-item-sub">${this.esc(p.brandName || "")} &middot; ${this.esc(p.categoryName || "")}</div></div>
                                <div class="sd-item-price">${this.inr(p.price)}</div>
                            </a>`).join("");
                    } else {
                        html += `<p style="padding:18px;text-align:center;color:var(--text-muted);font-size:0.9rem;">No exact match for "${this.esc(q)}". Try <a href="/shop.html" style="color:var(--emerald-800);font-weight:700;">browsing all products</a>.</p>`;
                    }
                    sRes.innerHTML = html;
                    sRes.querySelector("[data-clear-recent]")?.addEventListener("click", () => { localStorage.removeItem(RECENT_SEARCH_KEY); loadSuggestions(""); });
                } catch {}
            };

            let t = null;
            sInput?.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => loadSuggestions(sInput.value.trim()), 180); });
            document.getElementById("overlaySearchForm")?.addEventListener("submit", e => {
                e.preventDefault();
                const q = sInput.value.trim();
                if (q) saveRecent(q);
                window.location.href = q ? `/shop.html?q=${encodeURIComponent(q)}` : "/shop.html";
            });
        },

        // ---------- CART STATE & SYNC ----------
        async refreshCart() {
            if (this.user) {
                try { this.cart = await this.api("/api/cart"); }
                catch { this.cart = { items: [], subtotal: 0, grandTotal: 0, shippingCharge: 0, couponDiscount: 0, itemDiscount: 0, totalSavings: 0 }; }
            } else {
                const guest = this.getGuestCart();
                if (guest.items.length === 0) {
                    this.cart = { items: [], subtotal: 0, grandTotal: 0, shippingCharge: 0, couponDiscount: 0, itemDiscount: 0, totalSavings: 0, freeShippingThreshold: this.settings?.freeShippingThreshold ?? 499, amountForFreeShipping: this.settings?.freeShippingThreshold ?? 499 };
                } else {
                    try { this.cart = await this.api("/api/cart/price-preview", { method: "POST", body: { items: guest.items, couponCode: guest.couponCode } }); } catch {}
                }
            }
            this.updateHeaderBadges();
            this.renderCartDrawer();
            document.dispatchEvent(new CustomEvent("friendz:cart-updated", { detail: this.cart }));
        },

        async addToCart(sku, quantity = 1, variantSku = "", openDrawer = true) {
            const qty = Math.max(1, Math.floor(Number(quantity) || 1));
            const pulseBadge = () => {
                const b = document.getElementById("headerCartCount");
                if (b) { b.classList.remove("cart-bounce"); void b.offsetWidth; b.classList.add("cart-bounce"); }
            };
            if (this.user) {
                try {
                    this.cart = await this.api("/api/cart/items", { method: "POST", body: { sku, quantity: qty, variantSku } });
                    this.updateHeaderBadges(); pulseBadge(); this.renderCartDrawer();
                    this.toast("Added to your gift bag!");
                    document.dispatchEvent(new CustomEvent("friendz:cart-updated", { detail: this.cart }));
                    if (openDrawer) this.openCartDrawer();
                    return true;
                } catch (err) { this.toast(err.message, "error"); return false; }
            } else {
                const guest = this.getGuestCart();
                const idx = guest.items.findIndex(i => i.sku === sku && (i.variantSku || "") === variantSku);
                const nextQty = idx >= 0 ? guest.items[idx].quantity + qty : qty;
                const previewItems = idx >= 0 ? guest.items.map((x, k) => k === idx ? { ...x, quantity: nextQty } : x) : [...guest.items, { sku, variantSku, quantity: nextQty }];
                try {
                    const preview = await this.api("/api/cart/price-preview", { method: "POST", body: { items: previewItems, couponCode: guest.couponCode } });
                    if (preview.stockErrors?.length) { this.toast(preview.stockErrors[0].message, "error"); return false; }
                    this.saveGuestCart({ items: previewItems, couponCode: guest.couponCode });
                    this.cart = preview;
                    this.updateHeaderBadges(); pulseBadge(); this.renderCartDrawer();
                    this.toast("Added to your gift bag!");
                    document.dispatchEvent(new CustomEvent("friendz:cart-updated", { detail: this.cart }));
                    if (openDrawer) this.openCartDrawer();
                    return true;
                } catch (err) { this.toast(err.message, "error"); return false; }
            }
        },

        async updateCartQty(sku, quantity, variantSku = "") {
            const qty = Math.floor(Number(quantity) || 0);
            if (qty <= 0) return this.removeFromCart(sku, variantSku);
            if (this.user) {
                try {
                    this.cart = await this.api("/api/cart/items", { method: "PUT", body: { sku, quantity: qty, variantSku } });
                    this.updateHeaderBadges(); this.renderCartDrawer();
                    document.dispatchEvent(new CustomEvent("friendz:cart-updated", { detail: this.cart }));
                } catch (err) { this.toast(err.message, "error"); }
            } else {
                const guest = this.getGuestCart();
                const nextItems = guest.items.map(i => (i.sku === sku && (i.variantSku || "") === variantSku) ? { ...i, quantity: qty } : i);
                const preview = await this.api("/api/cart/price-preview", { method: "POST", body: { items: nextItems, couponCode: guest.couponCode } });
                if (preview.stockErrors?.length) { this.toast(preview.stockErrors[0].message, "error"); return; }
                this.saveGuestCart({ items: nextItems, couponCode: guest.couponCode });
                this.cart = preview;
                this.updateHeaderBadges(); this.renderCartDrawer();
                document.dispatchEvent(new CustomEvent("friendz:cart-updated", { detail: this.cart }));
            }
        },

        async removeFromCart(sku, variantSku = "") {
            if (this.user) {
                this.cart = await this.api(`/api/cart/items/${encodeURIComponent(sku)}?variantSku=${encodeURIComponent(variantSku)}`, { method: "DELETE" });
            } else {
                const guest = this.getGuestCart();
                guest.items = guest.items.filter(i => !(i.sku === sku && (i.variantSku || "") === variantSku));
                this.saveGuestCart(guest);
                await this.refreshCart();
                return;
            }
            this.updateHeaderBadges(); this.renderCartDrawer();
            document.dispatchEvent(new CustomEvent("friendz:cart-updated", { detail: this.cart }));
        },

        openCartDrawer() {
            this.renderCartDrawer();
            document.getElementById("cartDrawer")?.classList.add("open");
            document.getElementById("cartOverlay")?.classList.add("open");
            document.body.style.overflow = "hidden";
        },
        closeCartDrawer() {
            document.getElementById("cartDrawer")?.classList.remove("open");
            document.getElementById("cartOverlay")?.classList.remove("open");
            document.body.style.overflow = "";
        },
        renderCartDrawer() {
            const body = document.getElementById("cdBody");
            const foot = document.getElementById("cdFoot");
            const shipBar = document.getElementById("cdShipBar");
            if (!body || !foot || !shipBar) return;

            const items = this.cart.items || [];
            const thresh = this.cart.freeShippingThreshold ?? this.settings?.freeShippingThreshold ?? 499;
            const rem = this.cart.amountForFreeShipping ?? thresh;

            if (items.length === 0) {
                shipBar.textContent = thresh > 0 ? `Free standard delivery on orders above ${this.inr(thresh)}` : "Thoughtfully packed & ready to order.";
                body.innerHTML = `<div class="empty-state" style="border:none;padding:44px 10px;"><h3>Your gift bag is empty</h3><p>Explore thoughtful gifts, smooth pens, plushies, and everyday delights.</p><a href="/shop.html" class="btn btn-primary btn-sm">Explore Collections</a></div>`;
                foot.innerHTML = "";
                return;
            }
            shipBar.textContent = thresh > 0 && rem > 0 ? `Add ${this.inr(rem)} more to unlock free standard delivery.` : "Free standard delivery unlocked.";
            body.innerHTML = items.map(it => `
                <div class="cd-item">
                    <img src="${this.esc(this.imgSrc(it.image))}" alt="${this.esc(it.name)}" loading="lazy">
                    <div class="cd-item-info">
                        <a href="/product.html?slug=${encodeURIComponent(it.slug || it.sku)}" class="cd-item-name">${this.esc(it.name)}</a>
                        ${it.variantLabel ? `<span class="cd-item-var">${this.esc(it.variantLabel)}</span>` : ""}
                        <div class="cd-item-row">
                            <div class="pc-qty" style="display:inline-flex;">
                                <button type="button" data-cd-dec="${this.esc(it.sku)}" data-var="${this.esc(it.variantSku || "")}" data-qty="${it.quantity}">&minus;</button>
                                <span>${it.quantity}</span>
                                <button type="button" data-cd-inc="${this.esc(it.sku)}" data-var="${this.esc(it.variantSku || "")}" data-qty="${it.quantity}">+</button>
                            </div>
                            <span class="cd-item-price">${this.inr(it.lineTotal)}</span>
                        </div>
                        <button type="button" class="cd-remove" data-cd-rm="${this.esc(it.sku)}" data-var="${this.esc(it.variantSku || "")}" style="margin-top:6px;">Remove</button>
                    </div>
                </div>`).join("");

            body.querySelectorAll("[data-cd-dec]").forEach(btn => btn.addEventListener("click", () => this.updateCartQty(btn.dataset.cdDec, Number(btn.dataset.qty) - 1, btn.dataset.var)));
            body.querySelectorAll("[data-cd-inc]").forEach(btn => btn.addEventListener("click", () => this.updateCartQty(btn.dataset.cdInc, Number(btn.dataset.qty) + 1, btn.dataset.var)));
            body.querySelectorAll("[data-cd-rm]").forEach(btn => btn.addEventListener("click", () => this.removeFromCart(btn.dataset.cdRm, btn.dataset.var)));

            foot.innerHTML = `
                <div class="cd-sum-row"><span>Subtotal</span><strong>${this.inr(this.cart.subtotal)}</strong></div>
                ${this.cart.couponDiscount > 0 ? `<div class="cd-sum-row" style="color:var(--success);"><span>Coupon (${this.esc(this.cart.couponCode)})</span><strong>&minus; ${this.inr(this.cart.couponDiscount)}</strong></div>` : ""}
                <div class="cd-sum-row"><span>Estimated Delivery</span><strong>${this.cart.shippingCharge > 0 ? this.inr(this.cart.shippingCharge) : "FREE"}</strong></div>
                <div class="cd-sum-row total"><span>Total</span><span>${this.inr(this.cart.grandTotal)}</span></div>
                <div style="display:grid;grid-template-columns:1fr 1.25fr;gap:8px;margin-top:4px;">
                    <a href="/cart.html" class="btn btn-outline btn-sm">View Bag</a>
                    <a href="/checkout.html" class="btn btn-primary btn-sm">Checkout &rarr;</a>
                </div>
                ${this.waCfg().cartOrderEnabled !== false ? `<button type="button" class="btn btn-whatsapp btn-sm btn-block" id="cdWaOrderBtn" style="margin-top:4px;">${this.esc(this.waCfg().ctaTexts?.cartOrder || "ORDER VIA WHATSAPP")}</button>` : ""}`;
            document.getElementById("cdWaOrderBtn")?.addEventListener("click", () => {
                this.logAndOpenWa({ enquiryType: "cart", message: this.buildCartWaMessage(this.cart) });
            });
        },

        // ---------- WISHLIST & QUICK VIEW ----------
        async toggleWishlist(productId, btnEl = null) {
            if (!this.user) {
                this.toast("Sign in to save items to your wishlist.", "warning");
                setTimeout(() => { window.location.href = `/account.html?next=${encodeURIComponent(location.pathname + location.search)}`; }, 650);
                return;
            }
            try {
                const res = await this.api("/api/wishlist/toggle", { method: "POST", body: { productId } });
                if (res.added) this.wishlistIds.add(productId);
                else this.wishlistIds.delete(productId);
                if (btnEl) btnEl.classList.toggle("active", res.added);
                this.updateHeaderBadges();
                this.toast(res.message);
            } catch (err) { this.toast(err.message, "error"); }
        },

        async openQuickView(slugOrSku) {
            const modal = document.getElementById("quickViewModal");
            const content = document.getElementById("quickViewContent");
            if (!modal || !content) return;
            content.innerHTML = `<div style="padding:48px;text-align:center;">Loading product…</div>`;
            modal.classList.add("open");
            try {
                const { product } = await this.api(`/api/catalog/products/${encodeURIComponent(slugOrSku)}`);
                const img = (product.images && product.images[0]) || product.img;
                const stockClass = !product.inStock ? "badge-stock-out" : product.totalStock <= (product.reorder_threshold || 5) ? "badge-stock-low" : "badge-stock-ok";
                const stockText = !product.inStock ? "Out of Stock" : product.totalStock <= (product.reorder_threshold || 5) ? `Only ${product.totalStock} left` : "In Stock";
                content.innerHTML = `
                    <div class="qv-grid">
                        <img src="${this.esc(this.imgSrc(img))}" alt="${this.esc(product.name)}" class="qv-img">
                        <div style="display:flex;flex-direction:column;gap:10px;justify-content:center;">
                            <span style="font-size:0.72rem;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:var(--gold-600);">${this.esc(product.brandName || "FRIENDZ")} &middot; ${this.esc(product.categoryName || "")}</span>
                            <h2 style="font-size:1.7rem;">${this.esc(product.name)}</h2>
                            <div style="display:flex;gap:8px;align-items:center;"><span class="badge ${stockClass}">${stockText}</span><span style="font-size:0.75rem;color:var(--text-muted);">SKU: ${this.esc(product.sku)}</span></div>
                            <div style="display:flex;align-items:baseline;gap:10px;padding:8px 0;">
                                <span style="font-size:1.75rem;font-weight:800;color:var(--emerald-900);">${this.inr(product.price)}</span>
                                ${product.mrp > product.price ? `<span class="pc-mrp">${this.inr(product.mrp)}</span><span class="badge badge-sale">${product.discountPercent}% OFF</span>` : ""}
                            </div>
                            <p style="color:var(--text-muted);font-size:0.9rem;line-height:1.65;">${this.esc(product.description || product.shortDescription || "")}</p>
                            <div style="display:flex;gap:10px;margin-top:10px;flex-wrap:wrap;">
                                <button type="button" class="btn btn-primary" id="qvAddBtn" ${!product.inStock ? "disabled" : ""}>${product.inStock ? "Add to Bag" : "Out of Stock"}</button>
                                ${this.waCfg().productOrderEnabled !== false ? `<button type="button" class="btn btn-whatsapp" id="qvWaBtn">${this.esc(this.waCfg().ctaTexts?.productOrder || "Order via WhatsApp")}</button>` : ""}
                                <a href="/product.html?slug=${encodeURIComponent(product.slug || product.sku)}" class="btn btn-outline">View Details &rarr;</a>
                            </div>
                        </div>
                    </div>`;
                document.getElementById("qvAddBtn")?.addEventListener("click", () => { this.addToCart(product.sku, 1, ""); this.closeQuickView(); });
                document.getElementById("qvWaBtn")?.addEventListener("click", () => {
                    this.logAndOpenWa({ enquiryType: "product", sku: product.sku, productName: product.name, message: this.buildProductWaMessage(product, 1, null, "order") });
                });
            } catch (err) {
                content.innerHTML = `<div style="padding:40px;text-align:center;color:var(--crimson-600);">${this.esc(err.message)}</div>`;
            }
        },
        closeQuickView() { document.getElementById("quickViewModal")?.classList.remove("open"); },

        // ---------- PRODUCT CARD ----------
        productCardHtml(p) {
            const img = (p.images && p.images[0]) || p.img;
            const slug = p.slug || p.sku;
            const wishActive = this.wishlistIds.has(String(p._id));
            const inStock = p.inStock !== undefined ? p.inStock : (p.quantity > 0);
            const disc = p.discountPercent || (p.mrp > p.price && p.price > 0 ? Math.round(((p.mrp - p.price) / p.mrp) * 100) : 0);
            const stars = p.ratingCount > 0 ? "★".repeat(Math.round(p.ratingAvg)) + "☆".repeat(5 - Math.round(p.ratingAvg)) : "";

            return `
                <article class="product-card" data-sku="${this.esc(p.sku)}">
                    <div class="pc-media">
                        <div class="pc-badges">
                            ${disc > 0 ? `<span class="badge badge-sale">${disc}% OFF</span>` : ""}
                            ${p.isBestseller ? `<span class="badge badge-best">Bestseller</span>` : p.isNewArrival ? `<span class="badge badge-new">New</span>` : ""}
                            ${!inStock ? `<span class="badge badge-stock-out">Sold Out</span>` : ""}
                        </div>
                        <div class="pc-actions-overlay">
                            <button type="button" class="pc-icon-btn ${wishActive ? "active" : ""}" data-wish="${this.esc(p._id)}" aria-label="Save to wishlist">
                                <svg width="15" height="15" viewBox="0 0 24 24" fill="${wishActive ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2"><path d="M12 21s-7-4.5-9-9.5C1.3 7.3 4.2 4 7.7 4c2 0 3.4 1.1 4.3 2.4C12.9 5.1 14.3 4 16.3 4 19.8 4 22.7 7.3 21 11.5 19 16.5 12 21 12 21Z"/></svg>
                            </button>
                            <button type="button" class="pc-icon-btn" data-qv="${this.esc(slug)}" aria-label="Quick view">
                                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12Z"/><circle cx="12" cy="12" r="3"/></svg>
                            </button>
                        </div>
                        <a href="/product.html?slug=${encodeURIComponent(slug)}" aria-label="${this.esc(p.name)}">
                            <img src="${this.esc(this.imgSrc(img))}" alt="${this.esc(p.name)}" loading="lazy">
                        </a>
                    </div>
                    <div class="pc-body">
                        <div class="pc-meta">
                            <span>${this.esc(p.brandName || "FRIENDZ")}</span>
                            <span style="color:${inStock ? "var(--success)" : "var(--crimson-600)"};">${inStock ? "Available" : "Out"}</span>
                        </div>
                        <a href="/product.html?slug=${encodeURIComponent(slug)}" class="pc-title">${this.esc(p.name)}</a>
                        ${stars ? `<div class="pc-rating"><span class="pc-stars">${stars}</span><span>(${p.ratingCount})</span></div>` : ""}
                        <div class="pc-price-row">
                            <span class="pc-price">${this.inr(p.price)}</span>
                            ${p.mrp > p.price ? `<span class="pc-mrp">${this.inr(p.mrp)}</span><span class="pc-off">${disc}% off</span>` : ""}
                        </div>
                        <div class="pc-footer">
                            <div class="pc-qty">
                                <button type="button" data-qdec aria-label="Decrease quantity">&minus;</button>
                                <span data-qval>1</span>
                                <button type="button" data-qinc aria-label="Increase quantity">+</button>
                            </div>
                            <button type="button" class="btn btn-primary pc-add-btn" data-add="${this.esc(p.sku)}" ${!inStock ? "disabled" : ""}>
                                ${inStock ? "Add to Cart" : "Notify Me"}
                            </button>
                            <button type="button" class="pc-icon-btn" data-pc-wa="${this.esc(p.sku)}" data-pc-name="${this.esc(p.name)}" data-pc-price="${p.price}" data-pc-slug="${this.esc(slug)}" title="Enquire on WhatsApp" aria-label="Enquire about ${this.esc(p.name)} on WhatsApp" style="color:#0b5d36;border-color:#169c51;">
                                <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M20.52 3.48A11.86 11.86 0 0 0 12.04 0C5.46 0 .1 5.36.1 11.94c0 2.1.55 4.15 1.59 5.95L0 24l6.28-1.65a11.9 11.9 0 0 0 5.76 1.47h.01c6.58 0 11.94-5.36 11.94-11.94 0-3.19-1.24-6.19-3.47-8.4Zm-8.48 18.31h-.01a9.89 9.89 0 0 1-5.04-1.38l-.36-.21-3.73.98.99-3.64-.24-.37a9.9 9.9 0 0 1-1.52-5.23c0-5.46 4.44-9.9 9.9-9.9 2.64 0 5.13 1.03 7 2.9a9.84 9.84 0 0 1 2.9 7c0 5.46-4.44 9.85-9.89 9.85Z"/></svg>
                            </button>
                        </div>
                    </div>
                </article>`;
        },

        bindProductCards(container) {
            if (!container) return;
            container.querySelectorAll(".product-card").forEach(card => {
                const qval = card.querySelector("[data-qval]");
                card.querySelector("[data-qdec]")?.addEventListener("click", () => { qval.textContent = Math.max(1, Number(qval.textContent) - 1); });
                card.querySelector("[data-qinc]")?.addEventListener("click", () => { qval.textContent = Math.min(50, Number(qval.textContent) + 1); });
                card.querySelector("[data-add]")?.addEventListener("click", e => this.addToCart(e.currentTarget.dataset.add, Number(qval?.textContent || 1), ""));
                card.querySelector("[data-wish]")?.addEventListener("click", e => this.toggleWishlist(e.currentTarget.dataset.wish, e.currentTarget));
                card.querySelector("[data-qv]")?.addEventListener("click", e => this.openQuickView(e.currentTarget.dataset.qv));
                card.querySelector("[data-pc-wa]")?.addEventListener("click", e => {
                    const d = e.currentTarget.dataset;
                    const q = Number(qval?.textContent || 1);
                    this.logAndOpenWa({
                        enquiryType: "product", sku: d.pcWa, productName: d.pcName, quantity: q,
                        message: this.buildProductWaMessage({ sku: d.pcWa, name: d.pcName, price: Number(d.pcPrice), slug: d.pcSlug }, q, null, "order")
                    });
                });
            });
        },

        updateHeaderBadges() {
            const totalQty = (this.cart.items || []).reduce((s, i) => s + (i.quantity || 0), 0);
            const cb = document.getElementById("headerCartCount");
            if (cb) { cb.textContent = totalQty; cb.classList.toggle("empty", totalQty === 0); }
            const wb = document.getElementById("headerWishCount");
            if (wb) { wb.textContent = this.wishlistIds.size; wb.classList.toggle("empty", this.wishlistIds.size === 0); }
        },

        async init() {
            this.showInitialLoader();
            this.initScrollChrome();

            const [settingsRes, brandRes, colsRes, sessRes] = await Promise.allSettled([
                this.api("/api/settings/public"),
                this.api(`/api/brand/content${isPreviewMode ? "?preview=1" : ""}`),
                this.api("/api/brand/collections"),
                this.api("/api/auth/session")
            ]);

            this.settings = settingsRes.status === "fulfilled" ? settingsRes.value : { storeName: "FRIENDZ GIFT SHOP", currencySymbol: "₹", isShopOpen: true };
            this.brand = brandRes.status === "fulfilled" ? brandRes.value : {};
            this.collections = colsRes.status === "fulfilled" ? colsRes.value : [];
            this.user = (sessRes.status === "fulfilled" && sessRes.value.user) ? sessRes.value.user : null;

            if (this.user) {
                const guest = this.getGuestCart();
                if (guest.items.length > 0) {
                    await this.api("/api/cart/merge", { method: "POST", body: guest }).catch(() => {});
                    this.clearGuestCart();
                }
                const wl = await this.api("/api/wishlist").catch(() => ({ products: [] }));
                this.wishlistIds = new Set((wl.products || []).map(p => String(p._id)));
            }

            this.renderHeaderFooter();
            await this.refreshCart();
            this.observeReveals(document);
            document.dispatchEvent(new CustomEvent("friendz:ready", { detail: this }));
        }
    };

    window.Friendz = Friendz;
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => Friendz.init());
    else Friendz.init();
})();
