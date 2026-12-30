/* =====================================================================
   FRIENDZ ADMIN MANAGEMENT SUITE — COMPLETE MODULAR CONTROLLER
   Preserves 100% of legacy inventory, QR scanner, Aadhaar APS/CASH/GPAY,
   Dead Stock, Profit & Expenses, Close Shop & Telegram workflows!
   ===================================================================== */

(function () {
    "use strict";

    let currentUser = null;
    let currentView = "dashboard";
    let charts = [];
    let qrScanner = null;
    let cachedProducts = [];
    let cachedCategories = [];
    let cachedSettings = {};

    const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    const inr = n => "₹" + (Number(n) || 0).toLocaleString("en-IN", { maximumFractionDigits: (Number(n) || 0) % 1 === 0 ? 0 : 2 });

    async function api(url, opts = {}) {
        const o = { credentials: "same-origin", headers: { ...(opts.headers || {}) }, ...opts };
        if (o.body && typeof o.body === "object" && !(o.body instanceof FormData)) {
            o.headers["Content-Type"] = "application/json";
            o.body = JSON.stringify(o.body);
        }
        const res = await fetch(url, o);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            const err = new Error(data.message || `Error ${res.status}`);
            err.status = res.status;
            throw err;
        }
        return data;
    }

    function toast(msg, type = "ok") {
        const el = document.createElement("div");
        el.className = `toast-msg ${type === "error" ? "error" : ""}`;
        el.textContent = msg;
        document.getElementById("admToasts").appendChild(el);
        setTimeout(() => el.remove(), 3500);
    }

    function openModal(title, html) {
        document.getElementById("admModalTitle").textContent = title;
        document.getElementById("admModalBody").innerHTML = html;
        document.getElementById("adminModal").classList.add("open");
    }
    function closeModal() {
        stopQr();
        document.getElementById("adminModal").classList.remove("open");
    }

    function stopQr() {
        if (qrScanner) {
            try { qrScanner.stop().catch(() => {}); } catch {}
            qrScanner = null;
        }
    }

    function destroyCharts() {
        charts.forEach(c => { try { c.destroy(); } catch {} });
        charts = [];
    }

    function updateShopPill(isOpen) {
        const pill = document.getElementById("shopStatusPill");
        const btn = document.getElementById("closeShopBtn");
        if (isOpen === false) {
            pill.className = "shop-status-pill closed"; pill.textContent = "● CLOSED";
            btn.className = "btn-close-shop btn-reopen-shop"; btn.textContent = "🟢 Reopen Shop";
        } else {
            pill.className = "shop-status-pill open"; pill.textContent = "● OPEN";
            btn.className = "btn-close-shop"; btn.textContent = "🔴 Close Shop";
        }
    }

    async function refreshCore() {
        try {
            const s = await api("/api/settings/public");
            cachedSettings = s;
            updateShopPill(s.isShopOpen);
        } catch {}
    }

    function setActiveView(view) {
        destroyCharts();
        stopQr();
        currentView = view;
        document.querySelectorAll(".sb-btn").forEach(b => b.classList.toggle("active", b.dataset.view === view));
        document.getElementById("adminSidebar").classList.remove("open");
        document.getElementById("sbOverlay").classList.remove("open");

        const titles = {
            dashboard: "Dashboard Overview", orders: "Orders Management", brand: "Brand & Homepage Studio", products: "Product Management", imageAudit: "Product Image Audit",
            inventory: "Inventory & QR POS", deadStock: "Dead Stock Analysis", categories: "Categories & Brands",
            profits: "Profits & Expenses", payments: "Aadhaar & Payment Ledger", reports: "Daily Reports & Exports",
            whatsapp: "WhatsApp Enquiries & Config", customers: "Customers", coupons: "Coupons & Promotions", reviews: "Reviews & Returns",
            messages: "Inquiries & Newsletter", notifications: "Telegram Notifications", settings: "Store Settings", audit: "Audit Logs"
        };
        document.getElementById("viewTitle").textContent = titles[view] || view;
        const root = document.getElementById("adminContent");
        root.innerHTML = `<div class="card">Loading…</div>`;

        const map = {
            dashboard: renderDashboard, orders: renderOrders, brand: renderBrandStudio, products: renderProducts, imageAudit: renderImageAudit,
            inventory: renderInventory, deadStock: renderDeadStock, categories: renderCategories,
            profits: renderProfits, payments: renderPayments, reports: renderReports,
            whatsapp: renderWhatsAppHub, customers: renderCustomers, coupons: renderCoupons, reviews: renderReviewsReturns,
            messages: renderMessages, notifications: renderNotifications, settings: renderSettings, audit: renderAudit
        };
        (map[view] || renderDashboard)(root).catch(err => {
            root.innerHTML = `<div class="card" style="color:var(--crimson-600);">Failed to load: ${esc(err.message)}</div>`;
        });
    }

    // ==================== WHATSAPP HUB (ENQUIRIES + SETTINGS + PREVIEW) ====================
    async function renderWhatsAppHub(root) {
        const [enqData, storeSet] = await Promise.all([api("/api/admin/whatsapp/enquiries"), api("/api/admin/settings")]);
        const wc = storeSet.whatsappConfig || {};
        const statuses = ["New", "Contacted", "Awaiting Response", "Resolved", "Closed"];
        root.innerHTML = `
            <div class="kpi-grid">
                <div class="kpi-card gold"><div class="kpi-label">New Enquiries</div><div class="kpi-value">${enqData.summary?.New || 0}</div></div>
                <div class="kpi-card"><div class="kpi-label">Contacted</div><div class="kpi-value">${enqData.summary?.Contacted || 0}</div></div>
                <div class="kpi-card"><div class="kpi-label">Awaiting Reply</div><div class="kpi-value">${enqData.summary?.["Awaiting Response"] || 0}</div></div>
                <div class="kpi-card"><div class="kpi-label">Resolved / Closed</div><div class="kpi-value">${(enqData.summary?.Resolved || 0) + (enqData.summary?.Closed || 0)}</div></div>
            </div>
            <div class="card">
                <div class="card-head">
                    <h3>WhatsApp Configuration</h3>
                    <span class="pill ${enqData.cloudApiConfigured ? "pill-ok" : "pill-gold"}">${enqData.cloudApiConfigured ? "Cloud API Live" : "Click-to-Chat Mode (wa.me)"}</span>
                </div>
                <p style="font-size:0.8rem;color:var(--muted);margin-bottom:14px;">Note: Click-to-chat opens WhatsApp in the customer's app — it does not automatically deliver or confirm messages on the server. Configure <code>WHATSAPP_CLOUD_*</code> env vars only when activating Meta Business Cloud API.</p>
                <form id="waSetForm">
                    <div class="form-row-3">
                        <div class="fg"><label>Official Number (digits only)</label><input id="waNum" class="fc" value="${esc(storeSet.whatsappNumber || "918838632600")}"></div>
                        <div class="fg"><label>Display Number</label><input id="waDisp" class="fc" value="${esc(wc.displayNumber || "+91 883 863 2600")}"></div>
                        <div class="fg"><label>Floating Tooltip</label><input id="waTip" class="fc" value="${esc(wc.floatingTooltip || "Chat with FRIENDZ")}"></div>
                    </div>
                    <div class="form-row-3">
                        <div class="fg"><label>Homepage CTA Text</label><input id="waTxtHome" class="fc" value="${esc(wc.ctaTexts?.homepage || "LET'S CHAT ON WHATSAPP")}"></div>
                        <div class="fg"><label>Product Order CTA</label><input id="waTxtProd" class="fc" value="${esc(wc.ctaTexts?.productOrder || "Order via WhatsApp")}"></div>
                        <div class="fg"><label>Cart Order CTA</label><input id="waTxtCart" class="fc" value="${esc(wc.ctaTexts?.cartOrder || "ORDER VIA WHATSAPP")}"></div>
                    </div>
                    <div class="fg"><label>Default Greeting Message</label><input id="waGreet" class="fc" value="${esc(wc.defaultGreeting || "Hello FRIENDZ GIFT SHOP! I would like help finding a gift.")}"></div>
                    <div style="display:flex;gap:14px;flex-wrap:wrap;margin:10px 0 14px;">
                        <label><input type="checkbox" id="waEn" ${wc.enabled !== false ? "checked" : ""}> Enable WhatsApp Globally</label>
                        <label><input type="checkbox" id="waFloat" ${wc.floatingEnabled !== false ? "checked" : ""}> Floating Button</label>
                        <label><input type="checkbox" id="waHome" ${wc.homepageCtaEnabled !== false ? "checked" : ""}> Homepage Promo</label>
                        <label><input type="checkbox" id="waProdOrd" ${wc.productOrderEnabled !== false ? "checked" : ""}> Product Order</label>
                        <label><input type="checkbox" id="waProdAsk" ${wc.productAskEnabled !== false ? "checked" : ""}> Ask Product</label>
                        <label><input type="checkbox" id="waCartOrd" ${wc.cartOrderEnabled !== false ? "checked" : ""}> Cart Order</label>
                    </div>
                    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
                        <button type="submit" class="btn btn-primary">Save WhatsApp Settings</button>
                        <button type="button" class="btn btn-outline btn-sm" id="waPreviewMsgBtn">Preview Message</button>
                    </div>
                </form>
            </div>
            <div class="card">
                <div class="card-head"><h3>Customer WhatsApp Enquiries (${enqData.enquiries.length})</h3></div>
                <div class="table-wrap"><table class="adm-table">
                    <thead><tr><th>Date</th><th>Customer</th><th>Type</th><th>Product / Ref</th><th>Status</th><th>Actions</th></tr></thead>
                    <tbody>${enqData.enquiries.map(e => `<tr>
                        <td>${new Date(e.createdAt).toLocaleString("en-IN")}</td>
                        <td><strong>${esc(e.customerName)}</strong><div style="font-size:0.74rem;color:var(--muted);">${esc(e.phone || "—")}</div></td>
                        <td><span class="pill pill-gold">${esc(e.enquiryType)}</span></td>
                        <td>${esc(e.productName || e.orderNumber || "General")}</td>
                        <td><select class="fc" data-wast="${e._id}" style="width:auto;padding:4px 8px;">${statuses.map(s => `<option ${e.status === s ? "selected" : ""}>${s}</option>`).join("")}</select></td>
                        <td>
                            <button class="btn btn-soft btn-sm" data-waview="${e._id}">View</button>
                            ${e.phone ? `<a href="https://wa.me/${esc(e.phone.replace(/\D/g, ""))}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm">Reply ↗</a>` : ""}
                        </td>
                    </tr>`).join("") || `<tr><td colspan="6" style="text-align:center;color:var(--muted);">No WhatsApp enquiries logged yet.</td></tr>`}</tbody>
                </table></div>
            </div>`;

        document.getElementById("waPreviewMsgBtn").addEventListener("click", () => {
            const num = document.getElementById("waNum").value.replace(/\D/g, "");
            const greet = document.getElementById("waGreet").value;
            openModal("WhatsApp Message Preview", `<pre style="white-space:pre-wrap;background:#f4f1ea;padding:16px;border-radius:10px;border:1px solid var(--border);">${esc(greet)}</pre><p style="font-size:0.82rem;margin-top:10px;">Generated link: <code>https://wa.me/${esc(num)}?text=${esc(encodeURIComponent(greet))}</code></p>`);
        });
        document.getElementById("waSetForm").addEventListener("submit", async e => {
            e.preventDefault();
            try {
                await api("/api/admin/whatsapp/settings", { method: "PUT", body: {
                    whatsappNumber: document.getElementById("waNum").value.trim(),
                    whatsappConfig: {
                        enabled: document.getElementById("waEn").checked,
                        displayNumber: document.getElementById("waDisp").value.trim(),
                        floatingEnabled: document.getElementById("waFloat").checked,
                        floatingTooltip: document.getElementById("waTip").value.trim(),
                        homepageCtaEnabled: document.getElementById("waHome").checked,
                        productOrderEnabled: document.getElementById("waProdOrd").checked,
                        productAskEnabled: document.getElementById("waProdAsk").checked,
                        cartOrderEnabled: document.getElementById("waCartOrd").checked,
                        shareEnabled: true,
                        defaultGreeting: document.getElementById("waGreet").value.trim(),
                        ctaTexts: {
                            homepage: document.getElementById("waTxtHome").value.trim(),
                            productOrder: document.getElementById("waTxtProd").value.trim(),
                            productAsk: "Ask About This Product",
                            cartOrder: document.getElementById("waTxtCart").value.trim()
                        }
                    }
                }});
                toast("WhatsApp settings saved!");
            } catch (err) { toast(err.message, "error"); }
        });
        root.querySelectorAll("[data-wast]").forEach(sel => sel.addEventListener("change", async () => {
            await api(`/api/admin/whatsapp/enquiries/${sel.dataset.wast}`, { method: "PUT", body: { status: sel.value } });
            toast("Status updated");
        }));
        root.querySelectorAll("[data-waview]").forEach(b => b.addEventListener("click", () => {
            const e = enqData.enquiries.find(x => x._id === b.dataset.waview);
            openModal(`Enquiry — ${e.customerName}`, `
                <pre style="white-space:pre-wrap;background:#f8f5ee;padding:14px;border-radius:10px;border:1px solid var(--border);font-family:inherit;font-size:0.86rem;">${esc(e.message)}</pre>
                <div class="fg" style="margin-top:12px;"><label>Admin Notes</label><textarea id="waNoteTxt" class="fc" rows="2">${esc(e.adminNotes || "")}</textarea></div>
                <button class="btn btn-primary btn-sm" id="waSaveNoteBtn">Save Note</button>
            `);
            document.getElementById("waSaveNoteBtn").addEventListener("click", async () => {
                await api(`/api/admin/whatsapp/enquiries/${e._id}`, { method: "PUT", body: { adminNotes: document.getElementById("waNoteTxt").value } });
                toast("Saved"); closeModal(); renderWhatsAppHub(root);
            });
        }));
    }

    // ==================== PRODUCT IMAGE AUDIT & GALLERY MANAGER ====================
    async function renderImageAudit(root) {
        const data = await api("/api/admin/whatsapp/image-audit");
        const s = data.summary;
        let filterStatus = "all";
        root.innerHTML = `
            <div class="kpi-grid">
                <div class="kpi-card"><div class="kpi-label">Total Products</div><div class="kpi-value">${s.totalProducts}</div></div>
                <div class="kpi-card gold"><div class="kpi-label">Unique Images</div><div class="kpi-value">${s.uniqueImages}</div></div>
                <div class="kpi-card"><div class="kpi-label">Shared / Placeholder</div><div class="kpi-value">${s.sharedImages}</div></div>
                <div class="kpi-card danger"><div class="kpi-label">Needs Verification / Missing</div><div class="kpi-value">${s.needsVerification} / ${s.missingImages}</div></div>
            </div>
            <div class="card">
                <div class="card-head">
                    <h3>Product Image Audit</h3>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;" id="iaFilters">
                        ${[["all","All"],["unique","Unique"],["category_placeholder","Placeholders"],["needs_verification","Needs Verification"],["missing","Missing"]].map(([v,l]) => `<button class="btn btn-sm ${v==="all"?"btn-primary":"btn-soft"}" data-iaf="${v}">${l}</button>`).join("")}
                    </div>
                </div>
                <div class="table-wrap"><table class="adm-table">
                    <thead><tr><th>Preview</th><th>Product</th><th>Status</th><th>Shared By</th><th>Alt Text</th><th>Manage</th></tr></thead>
                    <tbody id="iaBody"></tbody>
                </table></div>
            </div>`;
        const paint = () => {
            const list = data.products.filter(p => filterStatus === "all" || p.computedStatus === filterStatus);
            document.getElementById("iaBody").innerHTML = list.map(p => {
                const cls = p.computedStatus === "unique" ? "pill-ok" : p.computedStatus === "needs_verification" || p.computedStatus === "missing" ? "pill-bad" : "pill-warn";
                return `<tr>
                    <td><img src="${esc(p.img || "/assets/images/categories/gift-items.webp")}" class="prod-thumb"></td>
                    <td><strong>${esc(p.name)}</strong><div style="font-size:0.72rem;color:var(--muted);">${esc(p.sku)}</div></td>
                    <td><span class="pill ${cls}">${esc(p.computedStatus)}</span></td>
                    <td>${p.shareCount} item(s)</td>
                    <td style="font-size:0.8rem;color:var(--muted);">${esc(p.imageAlt)}</td>
                    <td><button class="btn btn-outline btn-sm" data-iaman="${esc(p.sku)}">Manage Gallery</button></td>
                </tr>`;
            }).join("");
            document.querySelectorAll("[data-iaman]").forEach(b => b.addEventListener("click", () => {
                const p = data.products.find(x => x.sku === b.dataset.iaman);
                let gallery = [...(p.images || [])];
                const drawGalleryModal = () => {
                    openModal(`Gallery — ${p.name}`, `
                        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px;">
                            ${gallery.map((u, idx) => `<div style="border:1px solid ${idx===0?"var(--gold-500)":"var(--border)"};border-radius:10px;padding:6px;text-align:center;width:120px;">
                                <img src="${esc(u)}" style="width:104px;height:104px;object-fit:cover;border-radius:6px;margin:0 auto 6px;">
                                ${idx===0 ? `<span class="pill pill-gold" style="margin-bottom:4px;">Main</span>` : `<button class="btn btn-soft btn-sm" data-gmain="${idx}" style="margin-bottom:4px;">Set Main</button>`}
                                <button class="btn btn-soft btn-sm" data-gdel="${idx}" style="color:var(--crimson-600);">Remove</button>
                            </div>`).join("") || `<p style="color:var(--muted);">No images in gallery.</p>`}
                        </div>
                        <div class="fg"><label>Upload Real Product Photo(s)</label><input type="file" id="gUpFile" accept="image/jpeg,image/png,image/webp" multiple></div>
                        <div class="fg"><label>Add Image URL</label><div style="display:flex;gap:8px;"><input id="gAddUrl" class="fc" placeholder="/assets/images/products/..."><button type="button" class="btn btn-soft btn-sm" id="gAddUrlBtn">Add</button></div></div>
                        <div class="fg"><label>Alt Text (SEO &amp; Accessibility)</label><input id="gAlt" class="fc" value="${esc(p.imageAlt || p.name)}"></div>
                        <label style="display:flex;align-items:center;gap:8px;margin-bottom:14px;"><input type="checkbox" id="gVer" ${p.imageVerified ? "checked" : ""}> Mark image verified against actual store product</label>
                        <button class="btn btn-primary" id="gSaveBtn">Save Gallery Changes</button>
                    `);
                    document.querySelectorAll("[data-gmain]").forEach(btn => btn.addEventListener("click", () => {
                        const i = Number(btn.dataset.gmain);
                        const [picked] = gallery.splice(i, 1); gallery.unshift(picked); drawGalleryModal();
                    }));
                    document.querySelectorAll("[data-gdel]").forEach(btn => btn.addEventListener("click", () => {
                        gallery.splice(Number(btn.dataset.gdel), 1); drawGalleryModal();
                    }));
                    document.getElementById("gAddUrlBtn").addEventListener("click", () => {
                        const u = document.getElementById("gAddUrl").value.trim(); if (u) { gallery.push(u); drawGalleryModal(); }
                    });
                    document.getElementById("gSaveBtn").addEventListener("click", async () => {
                        const files = document.getElementById("gUpFile").files;
                        if (files.length) {
                            const fd = new FormData(); for (const f of files) fd.append("images", f);
                            const up = await api("/api/admin/upload/products", { method: "POST", body: fd });
                            gallery = [...(up.urls || []), ...gallery];
                        }
                        await api(`/api/admin/whatsapp/products/${encodeURIComponent(p.sku)}/images`, {
                            method: "PUT",
                            body: { images: gallery, imageAlt: document.getElementById("gAlt").value.trim(), imageVerified: document.getElementById("gVer").checked }
                        });
                        toast("Gallery updated!"); closeModal(); renderImageAudit(root);
                    });
                };
                drawGalleryModal();
            }));
        };
        paint();
        root.querySelectorAll("[data-iaf]").forEach(btn => btn.addEventListener("click", () => {
            filterStatus = btn.dataset.iaf;
            root.querySelectorAll("[data-iaf]").forEach(b => b.className = `btn btn-sm ${b === btn ? "btn-primary" : "btn-soft"}`);
            paint();
        }));
    }

    // ==================== 17. BRAND & HOMEPAGE CMS STUDIO ====================
    async function renderBrandStudio(root) {
        const [content, cols, camps, bis] = await Promise.all([
            api("/api/admin/brand/content"),
            api("/api/admin/brand/collections"),
            api("/api/admin/brand/campaigns"),
            api("/api/admin/brand/back-in-stock")
        ]);
        const c = content.draft ? { ...content, ...content.draft } : content;
        root.innerHTML = `
            <div class="card" style="background:var(--gold-100);border-color:var(--gold-500);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
                <div>
                    <strong>${content.hasUnpublishedChanges ? "Unpublished Draft Ready" : "All Changes Published Live"}</strong>
                    <div style="font-size:0.78rem;color:var(--muted);">Preview draft edits privately on the storefront before publishing to customers.</div>
                </div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                    <a href="/?preview=1" target="_blank" class="btn btn-outline btn-sm">Preview Storefront ↗</a>
                    ${content.hasUnpublishedChanges ? `<button class="btn btn-soft btn-sm" id="brDiscardBtn">Discard Draft</button>` : ""}
                    <button class="btn btn-gold btn-sm" id="brPublishNowBtn">Publish Live</button>
                </div>
            </div>
            <div class="card">
                <form id="brandForm">
                    <h3>Hero &amp; Announcements</h3>
                    <div class="form-row" style="margin-top:10px;">
                        <div class="fg"><label>Hero Eyebrow</label><input id="bhEye" class="fc" value="${esc(c.hero?.eyebrow || "")}"></div>
                        <div class="fg"><label>Hero Primary Image URL</label><input id="bhImg" class="fc" value="${esc((c.hero?.images && c.hero.images[0]) || "")}"></div>
                    </div>
                    <div class="fg"><label>Hero Heading</label><input id="bhHead" class="fc" value="${esc(c.hero?.heading || "")}"></div>
                    <div class="fg"><label>Hero Subheading</label><textarea id="bhSub" class="fc" rows="2">${esc(c.hero?.subheading || "")}</textarea></div>
                    <div class="fg"><label>Rotating Announcements (one per line)</label><textarea id="bhAnn" class="fc" rows="3">${esc((c.announcements || []).join("\n"))}</textarea></div>

                    <h3 style="margin:18px 0 10px;">Our Story</h3>
                    <div class="form-row">
                        <div class="fg"><label>Story Heading</label><input id="bsHead" class="fc" value="${esc(c.story?.heading || "")}"></div>
                        <div class="fg"><label>Story Image URL</label><input id="bsImg" class="fc" value="${esc(c.story?.image || "")}"></div>
                    </div>
                    <div class="fg"><label>Story Paragraphs (blank line between paragraphs)</label><textarea id="bsParas" class="fc" rows="4">${esc((c.story?.paragraphs || []).join("\n\n"))}</textarea></div>

                    <h3 style="margin:18px 0 10px;">Gift Wrapping, Contact &amp; Social</h3>
                    <div class="form-row-3">
                        <div class="fg"><label>Gift Wrap Fee (₹)</label><input id="bgwFee" type="number" min="0" class="fc" value="${c.giftWrapping?.fee ?? 30}"></div>
                        <div class="fg"><label>Gift Wrap Label</label><input id="bgwLabel" class="fc" value="${esc(c.giftWrapping?.label || "Gift Wrapping with Ribbon")}"></div>
                        <div class="fg"><label>Business Hours</label><input id="bcHours" class="fc" placeholder="e.g. Mon–Sun, 9am–9pm" value="${esc(c.contactInfo?.businessHours || "")}"></div>
                    </div>
                    <div class="form-row-3">
                        <div class="fg"><label>Google Maps URL</label><input id="bcMaps" class="fc" value="${esc(c.contactInfo?.googleMapsUrl || "")}"></div>
                        <div class="fg"><label>Instagram Handle (optional)</label><input id="bgHandle" class="fc" placeholder="@yourhandle" value="${esc(c.socialGallery?.handle || "")}"></div>
                        <div class="fg"><label>Instagram Profile URL</label><input id="bcInsta" class="fc" value="${esc(c.contactInfo?.instagramUrl || c.socialGallery?.followUrl || "")}"></div>
                    </div>
                    <div style="display:flex;gap:18px;flex-wrap:wrap;margin:10px 0 16px;">
                        <label><input type="checkbox" id="bgwEn" ${c.giftWrapping?.enabled ? "checked" : ""}> Enable Gift Wrapping at Checkout</label>
                        <label><input type="checkbox" id="btVis" ${c.testimonialsVisible !== false ? "checked" : ""}> Show Approved Reviews on Homepage</label>
                    </div>
                    <div style="display:flex;gap:10px;flex-wrap:wrap;">
                        <button type="button" class="btn btn-outline" id="brSaveDraftBtn">Save Draft (Preview First)</button>
                        <button type="submit" class="btn btn-primary">Save &amp; Publish Live</button>
                    </div>
                </form>
            </div>
            <div class="grid-2">
                <div class="card">
                    <div class="card-head"><h3>Seasonal Campaigns (${camps.length})</h3><button class="btn btn-primary btn-sm" id="addCampBtn">+ Add Campaign</button></div>
                    <div class="table-wrap"><table class="adm-table" style="min-width:100%;">
                        <thead><tr><th>Title</th><th>Dates</th><th></th></tr></thead>
                        <tbody>${camps.map(cp => `<tr><td><strong>${esc(cp.title)}</strong><div style="font-size:0.74rem;color:var(--muted);">${esc(cp.occasion)}</div></td><td>${new Date(cp.startDate).toLocaleDateString("en-IN")} – ${new Date(cp.endDate).toLocaleDateString("en-IN")}</td><td><button class="btn btn-soft btn-sm" data-campdel="${cp._id}">✕</button></td></tr>`).join("") || `<tr><td colspan="3" style="color:var(--muted);text-align:center;">No seasonal campaigns yet.</td></tr>`}</tbody>
                    </table></div>
                </div>
                <div class="card">
                    <div class="card-head"><h3>Back-in-Stock Alerts (${bis.length})</h3></div>
                    <div class="table-wrap"><table class="adm-table" style="min-width:100%;">
                        <thead><tr><th>Product</th><th>Contact</th><th>Stock</th></tr></thead>
                        <tbody>${bis.slice(0, 20).map(a => `<tr><td>${esc(a.product?.name || a.sku)}</td><td>${esc(a.email || a.phone)}</td><td>${a.product?.quantity ?? "?"}</td></tr>`).join("") || `<tr><td colspan="3" style="color:var(--muted);text-align:center;">No customer alerts yet.</td></tr>`}</tbody>
                    </table></div>
                </div>
            </div>
            <div class="card">
                <div class="card-head"><h3>Curated Gift Collections (${cols.length})</h3><button class="btn btn-primary btn-sm" id="addColBtn">+ Add Collection</button></div>
                <div class="table-wrap"><table class="adm-table">
                    <thead><tr><th>Name</th><th>Slug</th><th>Description</th><th></th></tr></thead>
                    <tbody>${cols.map(col => `<tr><td><strong>${esc(col.name)}</strong></td><td><code>${esc(col.slug)}</code></td><td>${esc(col.description)}</td><td><button class="btn btn-soft btn-sm" data-coldel="${col._id}">✕</button></td></tr>`).join("")}</tbody>
                </table></div>
            </div>
        `;

        const collectPayload = () => ({
            announcements: document.getElementById("bhAnn").value.split(/\r?\n/).map(s => s.trim()).filter(Boolean),
            hero: {
                ...(c.hero || {}),
                eyebrow: document.getElementById("bhEye").value.trim(),
                heading: document.getElementById("bhHead").value.trim(),
                subheading: document.getElementById("bhSub").value.trim(),
                images: [document.getElementById("bhImg").value.trim(), ...((c.hero?.images || []).slice(1))].filter(Boolean)
            },
            story: {
                ...(c.story || {}),
                heading: document.getElementById("bsHead").value.trim(),
                image: document.getElementById("bsImg").value.trim(),
                paragraphs: document.getElementById("bsParas").value.split(/\r?\n\r?\n/).map(s => s.trim()).filter(Boolean)
            },
            giftWrapping: {
                enabled: document.getElementById("bgwEn").checked,
                fee: Number(document.getElementById("bgwFee").value) || 0,
                label: document.getElementById("bgwLabel").value.trim(),
                description: c.giftWrapping?.description || "Wrapped with emerald & gold gift paper and a neat satin ribbon."
            },
            contactInfo: {
                businessHours: document.getElementById("bcHours").value.trim(),
                googleMapsUrl: document.getElementById("bcMaps").value.trim(),
                instagramUrl: document.getElementById("bcInsta").value.trim()
            },
            socialGallery: {
                ...(c.socialGallery || {}),
                handle: document.getElementById("bgHandle").value.trim(),
                followUrl: document.getElementById("bcInsta").value.trim()
            },
            testimonialsVisible: document.getElementById("btVis").checked
        });

        document.getElementById("brSaveDraftBtn").addEventListener("click", async () => {
            try { await api("/api/admin/brand/content/draft", { method: "PUT", body: collectPayload() }); toast("Draft saved! Click Preview Storefront."); renderBrandStudio(root); }
            catch (err) { toast(err.message, "error"); }
        });
        document.getElementById("brandForm").addEventListener("submit", async e => {
            e.preventDefault();
            try { await api("/api/admin/brand/content/publish", { method: "POST", body: collectPayload() }); toast("Published live!"); renderBrandStudio(root); }
            catch (err) { toast(err.message, "error"); }
        });
        document.getElementById("brPublishNowBtn").addEventListener("click", async () => {
            try { await api("/api/admin/brand/content/publish", { method: "POST", body: collectPayload() }); toast("Published live!"); renderBrandStudio(root); }
            catch (err) { toast(err.message, "error"); }
        });
        document.getElementById("brDiscardBtn")?.addEventListener("click", async () => {
            await api("/api/admin/brand/content/discard-draft", { method: "POST" }); toast("Draft discarded."); renderBrandStudio(root);
        });
        document.getElementById("addCampBtn").addEventListener("click", () => {
            openModal("New Seasonal Campaign", `<form id="campForm">
                <div class="fg"><label>Campaign Title *</label><input id="cmTitle" class="fc" required placeholder="e.g. Festive Gifting Season"></div>
                <div class="form-row"><div class="fg"><label>Occasion</label><input id="cmOcc" class="fc" value="Festival"></div><div class="fg"><label>Banner Image URL</label><input id="cmImg" class="fc" value="/assets/images/hero-gifting.webp"></div></div>
                <div class="form-row"><div class="fg"><label>Start Date *</label><input type="date" id="cmStart" class="fc" required></div><div class="fg"><label>End Date *</label><input type="date" id="cmEnd" class="fc" required></div></div>
                <div class="fg"><label>Description</label><textarea id="cmDesc" class="fc" rows="2"></textarea></div>
                <button type="submit" class="btn btn-primary">Create Campaign</button>
            </form>`);
            document.getElementById("campForm").addEventListener("submit", async e => {
                e.preventDefault();
                await api("/api/admin/brand/campaigns", { method: "POST", body: {
                    title: document.getElementById("cmTitle").value, occasion: document.getElementById("cmOcc").value,
                    bannerImage: document.getElementById("cmImg").value, startDate: document.getElementById("cmStart").value,
                    endDate: document.getElementById("cmEnd").value, description: document.getElementById("cmDesc").value
                }});
                toast("Campaign added!"); closeModal(); renderBrandStudio(root);
            });
        });
        document.getElementById("addColBtn").addEventListener("click", () => {
            openModal("New Curated Collection", `<form id="colForm">
                <div class="fg"><label>Collection Name *</label><input id="clName" class="fc" required></div>
                <div class="fg"><label>Description</label><input id="clDesc" class="fc"></div>
                <div class="fg"><label>Image URL</label><input id="clImg" class="fc" value="/assets/images/categories/gift-items.webp"></div>
                <div class="fg"><label>Keywords (comma separated)</label><input id="clKw" class="fc" placeholder="gift, teddy, pen"></div>
                <button type="submit" class="btn btn-primary">Create Collection</button>
            </form>`);
            document.getElementById("colForm").addEventListener("submit", async e => {
                e.preventDefault();
                await api("/api/admin/brand/collections", { method: "POST", body: {
                    name: document.getElementById("clName").value, description: document.getElementById("clDesc").value,
                    image: document.getElementById("clImg").value,
                    searchKeywords: document.getElementById("clKw").value.split(",").map(s => s.trim()).filter(Boolean)
                }});
                toast("Collection created!"); closeModal(); renderBrandStudio(root);
            });
        });
        document.querySelectorAll("[data-campdel]").forEach(b => b.addEventListener("click", async () => { await api(`/api/admin/brand/campaigns/${b.dataset.campdel}`, { method: "DELETE" }); toast("Deleted"); renderBrandStudio(root); }));
        document.querySelectorAll("[data-coldel]").forEach(b => b.addEventListener("click", async () => { await api(`/api/admin/brand/collections/${b.dataset.coldel}`, { method: "DELETE" }); toast("Deleted"); renderBrandStudio(root); }));
    }

    // ==================== 1. DASHBOARD ====================
    async function renderDashboard(root, range = "30d", from = "", to = "") {
        const qs = new URLSearchParams({ range });
        if (from && to) { qs.set("from", from); qs.set("to", to); }
        const data = await api(`/api/admin/dashboard?${qs}`);
        const k = data.kpis;

        root.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:16px;">
                <div style="display:flex;gap:6px;flex-wrap:wrap;" id="rangeBtns">
                    ${[["today","Today"],["yesterday","Yesterday"],["7d","7 Days"],["30d","30 Days"],["month","This Month"],["all","All Time"]].map(([val, lbl]) =>
                        `<button class="btn btn-sm ${range === val ? "btn-primary" : "btn-soft"}" data-rng="${val}">${lbl}</button>`
                    ).join("")}
                </div>
                <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                    <input type="date" id="rngFrom" class="fc" style="width:auto;padding:6px 8px;" value="${esc(from)}">
                    <input type="date" id="rngTo" class="fc" style="width:auto;padding:6px 8px;" value="${esc(to)}">
                    <button class="btn btn-outline btn-sm" id="rngApply">Apply</button>
                </div>
            </div>

            <div class="kpi-grid">
                <div class="kpi-card gold"><div class="kpi-label">Revenue (${range})</div><div class="kpi-value">${inr(k.totalRevenue)}</div><div class="kpi-sub">POS ${inr(k.posRevenue)} · Online ${inr(k.onlineRevenue)}</div></div>
                <div class="kpi-card"><div class="kpi-label">Orders (${range})</div><div class="kpi-value">${k.totalOrders}</div><div class="kpi-sub">${k.pendingOrders} pending · ${k.deliveredOrders} delivered</div></div>
                <div class="kpi-card"><div class="kpi-label">Today's Sales</div><div class="kpi-value">${inr(k.todaySales)}</div><div class="kpi-sub">${k.todayOrders} online order(s) today</div></div>
                <div class="kpi-card gold"><div class="kpi-label">Net Profit (${range})</div><div class="kpi-value">${inr(k.netProfit)}</div><div class="kpi-sub">Gross ${inr(k.grossProfit)} · Margin ${k.profitMargin}%</div></div>
                <div class="kpi-card"><div class="kpi-label">Total Products</div><div class="kpi-value">${k.totalProducts}</div><div class="kpi-sub">${k.totalUnits.toLocaleString("en-IN")} units in stock</div></div>
                <div class="kpi-card"><div class="kpi-label">Customers</div><div class="kpi-value">${k.totalCustomers}</div><div class="kpi-sub">Registered storefront accounts</div></div>
                <div class="kpi-card danger"><div class="kpi-label">Stock Alerts</div><div class="kpi-value">${k.lowStockCount} low · ${k.outOfStockCount} out</div><div class="kpi-sub">Reorder threshold tracking</div></div>
                <div class="kpi-card"><div class="kpi-label">Inventory Value</div><div class="kpi-value">${inr(k.inventoryRetailValue)}</div><div class="kpi-sub">At Cost: ${inr(k.inventoryCostValue)}</div></div>
            </div>

            <div class="grid-2">
                <div class="card"><div class="card-head"><h3>Monthly Revenue &amp; Profit Trend</h3></div><div class="chart-wrap"><canvas id="dashTrendChart"></canvas></div></div>
                <div class="card"><div class="card-head"><h3>Payment Channel Mix (${range})</h3></div><div class="chart-wrap"><canvas id="dashPayChart"></canvas></div></div>
            </div>

            <div class="grid-2">
                <div class="card">
                    <div class="card-head"><h3>Recent Orders</h3><button class="btn btn-soft btn-sm" onclick="document.querySelector('[data-view=orders]').click()">Manage All →</button></div>
                    <div class="table-wrap">
                        <table class="adm-table">
                            <thead><tr><th>Order</th><th>Customer</th><th>Total</th><th>Status</th></tr></thead>
                            <tbody>
                                ${data.recentOrders.map(o => `<tr><td><strong>${esc(o.orderNumber)}</strong></td><td>${esc(o.customer?.name)}</td><td>${inr(o.grandTotal)}</td><td><span class="pill pill-gold">${esc(o.status)}</span></td></tr>`).join("") || `<tr><td colspan="4" style="text-align:center;color:var(--muted);">No online orders yet.</td></tr>`}
                            </tbody>
                        </table>
                    </div>
                </div>
                <div class="card">
                    <div class="card-head"><h3>Bestselling Products</h3></div>
                    <div class="table-wrap">
                        <table class="adm-table">
                            <thead><tr><th>Product</th><th>Units</th><th>Revenue</th></tr></thead>
                            <tbody>
                                ${data.bestsellers.map(b => `<tr><td><strong>${esc(b.name)}</strong></td><td>${b.qty}</td><td>${inr(b.revenue)}</td></tr>`).join("") || `<tr><td colspan="3" style="text-align:center;color:var(--muted);">Sales will appear as orders/POS transactions occur.</td></tr>`}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        `;

        root.querySelectorAll("[data-rng]").forEach(b => b.addEventListener("click", () => renderDashboard(root, b.dataset.rng)));
        document.getElementById("rngApply")?.addEventListener("click", () => {
            renderDashboard(root, "custom", document.getElementById("rngFrom").value, document.getElementById("rngTo").value);
        });

        if (typeof Chart !== "undefined") {
            const ctx1 = document.getElementById("dashTrendChart")?.getContext("2d");
            if (ctx1) {
                charts.push(new Chart(ctx1, {
                    type: "bar",
                    data: {
                        labels: data.monthlyTrend.map(m => m.month),
                        datasets: [
                            { label: "Revenue (₹)", data: data.monthlyTrend.map(m => m.revenue), backgroundColor: "rgba(11,61,44,0.82)", borderRadius: 6 },
                            { label: "Expenses (₹)", data: data.monthlyTrend.map(m => m.expenses), backgroundColor: "rgba(158,42,43,0.7)", borderRadius: 6 },
                            { label: "Net Profit (₹)", data: data.monthlyTrend.map(m => m.netProfit), type: "line", borderColor: "#C9A24B", backgroundColor: "#C9A24B", tension: 0.35 }
                        ]
                    },
                    options: { responsive: true, maintainAspectRatio: false }
                }));
            }
            const ctx2 = document.getElementById("dashPayChart")?.getContext("2d");
            if (ctx2) {
                const entries = Object.entries(data.paymentBreakdown).filter(([, v]) => v > 0);
                charts.push(new Chart(ctx2, {
                    type: "doughnut",
                    data: {
                        labels: entries.length ? entries.map(([k]) => k) : ["No data yet"],
                        datasets: [{
                            data: entries.length ? entries.map(([, v]) => v) : [1],
                            backgroundColor: entries.length ? ["#0B3D2C","#C9A24B","#1D7052","#9E2A2B","#3B6978","#8A6421"] : ["#E8E0CF"]
                        }]
                    },
                    options: { responsive: true, maintainAspectRatio: false }
                }));
            }
        }
    }

    // ==================== 2. PRODUCTS MANAGEMENT ====================
    async function renderProducts(root) {
        const [products, categories] = await Promise.all([api("/api/admin/products"), api("/api/admin/categories")]);
        cachedProducts = products; cachedCategories = categories;

        root.innerHTML = `
            <div class="card">
                <div class="card-head">
                    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
                        <input id="prodSearch" class="fc" placeholder="Search name, SKU, brand…" style="width:240px;">
                        <select id="prodCatFilter" class="fc" style="width:auto;">
                            <option value="">All Categories</option>
                            ${categories.map(c => `<option value="${esc(c.slug)}">${esc(c.name)}</option>`).join("")}
                        </select>
                    </div>
                    <div style="display:flex;gap:8px;flex-wrap:wrap;">
                        <a href="/api/admin/products/export/csv" class="btn btn-soft btn-sm">Export CSV</a>
                        <label class="btn btn-outline btn-sm" style="cursor:pointer;">Import CSV <input type="file" id="csvImportInput" accept=".csv" hidden></label>
                        <button class="btn btn-primary btn-sm" id="addProdBtn">+ Add Product</button>
                    </div>
                </div>
                <div class="table-wrap">
                    <table class="adm-table">
                        <thead><tr><th>Item</th><th>SKU</th><th>Category</th><th>Price / MRP</th><th>Cost</th><th>Stock</th><th>Flags</th><th>Actions</th></tr></thead>
                        <tbody id="prodTableBody"></tbody>
                    </table>
                </div>
            </div>
        `;

        const paint = () => {
            const q = document.getElementById("prodSearch").value.toLowerCase();
            const cat = document.getElementById("prodCatFilter").value;
            const list = cachedProducts.filter(p =>
                (!cat || p.categorySlug === cat) &&
                (!q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q) || (p.brandName || "").toLowerCase().includes(q))
            );
            document.getElementById("prodTableBody").innerHTML = list.map(p => {
                const stCls = p.quantity <= 0 ? "pill-bad" : p.quantity <= (p.reorder_threshold ?? 5) ? "pill-warn" : "pill-ok";
                return `<tr>
                    <td><div style="display:flex;align-items:center;gap:10px;"><img src="${esc(p.img || "/assets/images/categories/office-school.webp")}" class="prod-thumb"><strong>${esc(p.name)}</strong></div></td>
                    <td><code>${esc(p.sku.slice(0, 18))}</code></td>
                    <td>${esc(p.categoryName || "")}</td>
                    <td><strong>${inr(p.price)}</strong>${p.mrp > p.price ? ` <s style="color:var(--muted);">${inr(p.mrp)}</s>` : ""}</td>
                    <td>${inr(p.cost_price || 0)}</td>
                    <td><span class="pill ${stCls}">${p.quantity}</span></td>
                    <td>${p.isFeatured ? `<span class="pill pill-gold">Feat</span> ` : ""}${p.isBestseller ? `<span class="pill pill-ok">Best</span>` : ""}${!p.isVisible ? ` <span class="pill pill-bad">Hidden</span>` : ""}</td>
                    <td>
                        <button class="btn btn-soft btn-sm" data-edit="${esc(p.sku)}">Edit</button>
                        <button class="btn btn-soft btn-sm" style="color:var(--crimson-600);" data-del="${esc(p.sku)}">✕</button>
                    </td>
                </tr>`;
            }).join("");

            document.querySelectorAll("[data-edit]").forEach(b => b.addEventListener("click", () => {
                openProductEditor(cachedProducts.find(x => x.sku === b.dataset.edit));
            }));
            document.querySelectorAll("[data-del]").forEach(b => b.addEventListener("click", async () => {
                if (!confirm(`Delete product ${b.dataset.del}?`)) return;
                try { await api(`/api/admin/products/${encodeURIComponent(b.dataset.del)}`, { method: "DELETE" }); toast("Product deleted"); renderProducts(root); }
                catch (err) { toast(err.message, "error"); }
            }));
        };
        paint();
        document.getElementById("prodSearch").addEventListener("input", paint);
        document.getElementById("prodCatFilter").addEventListener("change", paint);
        document.getElementById("addProdBtn").addEventListener("click", () => openProductEditor(null));
        document.getElementById("csvImportInput").addEventListener("change", async e => {
            const file = e.target.files[0]; if (!file) return;
            const fd = new FormData(); fd.append("file", file);
            try { const r = await api("/api/admin/products/import/csv", { method: "POST", body: fd }); toast(r.message); renderProducts(root); }
            catch (err) { toast(err.message, "error"); }
        });
    }

    function openProductEditor(p) {
        const isEdit = Boolean(p);
        openModal(isEdit ? `Edit: ${p.name}` : "Add New Product", `
            <form id="peForm">
                <div class="form-row">
                    <div class="fg"><label>Product Name *</label><input id="peName" class="fc" value="${esc(p?.name || "")}" required></div>
                    <div class="fg"><label>SKU ${isEdit ? "(locked)" : "(leave blank to auto-generate)"}</label>
                        <div style="display:flex;gap:6px;"><input id="peSku" class="fc" value="${esc(p?.sku || "")}" ${isEdit ? "disabled" : ""}><button type="button" class="btn btn-soft btn-sm" id="peScanBtn">📷 QR</button></div>
                    </div>
                </div>
                <div id="peQrBox" class="qr-box"></div>
                <div class="form-row-3">
                    <div class="fg"><label>Selling Price (₹) *</label><input id="pePrice" type="number" step="0.01" min="0" class="fc" value="${p?.price ?? ""}" required></div>
                    <div class="fg"><label>MRP / Original (₹)</label><input id="peMrp" type="number" step="0.01" min="0" class="fc" value="${p?.mrp ?? ""}"></div>
                    <div class="fg"><label>Cost Price (₹)</label><input id="peCost" type="number" step="0.01" min="0" class="fc" value="${p?.cost_price ?? 0}"></div>
                </div>
                <div class="form-row-3">
                    <div class="fg"><label>Stock Qty</label><input id="peQty" type="number" min="0" class="fc" value="${p?.quantity ?? 0}"></div>
                    <div class="fg"><label>Reorder Threshold</label><input id="peReorder" type="number" min="0" class="fc" value="${p?.reorder_threshold ?? 5}"></div>
                    <div class="fg"><label>Brand</label><input id="peBrand" class="fc" value="${esc(p?.brandName || "FRIENDZ")}"></div>
                </div>
                <div class="fg"><label>Category</label>
                    <select id="peCat" class="fc">${cachedCategories.map(c => `<option value="${esc(c.slug)}" ${p?.categorySlug === c.slug ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>
                </div>
                <div class="fg"><label>Description</label><textarea id="peDesc" class="fc" rows="3">${esc(p?.description || "")}</textarea></div>
                <div class="fg"><label>Image URL or Upload Photos (JPEG/PNG/WebP)</label>
                    <input id="peImg" class="fc" value="${esc(p?.img || "")}" placeholder="/uploads/products/... or https://...">
                    <input type="file" id="peFiles" accept="image/jpeg,image/png,image/webp" multiple style="margin-top:6px;">
                </div>
                <div style="display:flex;gap:14px;flex-wrap:wrap;margin:10px 0 16px;">
                    <label><input type="checkbox" id="peFeat" ${p?.isFeatured ? "checked" : ""}> Featured</label>
                    <label><input type="checkbox" id="peBest" ${p?.isBestseller ? "checked" : ""}> Bestseller</label>
                    <label><input type="checkbox" id="peNew" ${p?.isNewArrival !== false ? "checked" : ""}> New Arrival</label>
                    <label><input type="checkbox" id="peVis" ${p?.isVisible !== false ? "checked" : ""}> Visible in Store</label>
                </div>
                <button type="submit" class="btn btn-primary" style="width:100%;padding:11px;">${isEdit ? "Save Changes" : "Create Product"}</button>
            </form>
        `);

        document.getElementById("peScanBtn")?.addEventListener("click", () => {
            if (isEdit) return toast("SKU is locked for existing items", "error");
            if (typeof Html5Qrcode === "undefined") return toast("QR library not loaded", "error");
            if (qrScanner) { stopQr(); document.getElementById("peQrBox").innerHTML = ""; return; }
            qrScanner = new Html5Qrcode("peQrBox");
            qrScanner.start({ facingMode: "environment" }, { fps: 12, qrbox: 200 }, text => {
                document.getElementById("peSku").value = text;
                stopQr(); document.getElementById("peQrBox").innerHTML = "";
                toast("Scanned: " + text);
            }).catch(() => toast("Camera permission denied or unavailable", "error"));
        });

        document.getElementById("peForm").addEventListener("submit", async e => {
            e.preventDefault();
            try {
                let uploadedUrls = [];
                const files = document.getElementById("peFiles").files;
                if (files.length > 0) {
                    const fd = new FormData();
                    for (const f of files) fd.append("images", f);
                    const up = await api("/api/admin/upload/products", { method: "POST", body: fd });
                    uploadedUrls = up.urls || [];
                }
                const manualUrl = document.getElementById("peImg").value.trim();
                const images = [...uploadedUrls, ...(manualUrl ? [manualUrl] : (p?.images || []))].slice(0, 8);
                const payload = {
                    name: document.getElementById("peName").value.trim(),
                    sku: document.getElementById("peSku").value.trim(),
                    price: Number(document.getElementById("pePrice").value),
                    mrp: Number(document.getElementById("peMrp").value || document.getElementById("pePrice").value),
                    cost_price: Number(document.getElementById("peCost").value || 0),
                    quantity: Number(document.getElementById("peQty").value || 0),
                    reorder_threshold: Number(document.getElementById("peReorder").value || 5),
                    brandName: document.getElementById("peBrand").value.trim(),
                    categorySlug: document.getElementById("peCat").value,
                    description: document.getElementById("peDesc").value.trim(),
                    img: uploadedUrls[0] || manualUrl || "",
                    images,
                    isFeatured: document.getElementById("peFeat").checked,
                    isBestseller: document.getElementById("peBest").checked,
                    isNewArrival: document.getElementById("peNew").checked,
                    isVisible: document.getElementById("peVis").checked
                };
                if (isEdit) await api(`/api/admin/products/${encodeURIComponent(p.sku)}`, { method: "PUT", body: payload });
                else await api("/api/admin/products", { method: "POST", body: payload });
                toast(isEdit ? "Product updated!" : "Product created!");
                closeModal();
                setActiveView("products");
            } catch (err) { toast(err.message, "error"); }
        });
    }

    // ==================== 3. INVENTORY & QR POS (Preserves legacy SOLD + QR scanner!) ====================
    async function renderInventory(root) {
        const [products, movements] = await Promise.all([api("/api/admin/products"), api("/api/admin/inventory/movements")]);
        cachedProducts = products;
        root.innerHTML = `
            <div class="card">
                <div class="card-head">
                    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
                        <input id="invSearch" class="fc" placeholder="Search SKU / Product…" style="width:240px;">
                        <button class="btn btn-gold btn-sm" id="invQrBtn">📷 Scan SKU Barcode/QR</button>
                    </div>
                    <a href="/api/admin/reports/export/inventory" class="btn btn-soft btn-sm">Export Movements CSV</a>
                </div>
                <div id="invQrArea" class="qr-box"></div>
                <div class="grid-3" id="invGrid"></div>
            </div>
            <div class="card">
                <div class="card-head"><h3>Recent Stock Movement Ledger</h3></div>
                <div class="table-wrap"><table class="adm-table">
                    <thead><tr><th>Time</th><th>Product</th><th>Type</th><th>Delta</th><th>Stock</th><th>Ref / Notes</th><th>By</th></tr></thead>
                    <tbody>${movements.slice(0, 60).map(m => `<tr>
                        <td>${new Date(m.createdAt).toLocaleString("en-IN")}</td>
                        <td><strong>${esc(m.productName || m.sku)}</strong></td>
                        <td><span class="pill pill-gold">${esc(m.type)}</span></td>
                        <td style="font-weight:800;color:${m.delta > 0 ? "var(--emerald-700)" : "var(--crimson-600)"};">${m.delta > 0 ? "+" : ""}${m.delta}</td>
                        <td>${m.previousQuantity} → <strong>${m.newQuantity}</strong></td>
                        <td>${esc(m.referenceId || m.notes || "")}</td>
                        <td>${esc(m.performedBy)}</td>
                    </tr>`).join("") || `<tr><td colspan="7" style="text-align:center;color:var(--muted);">No movements logged yet.</td></tr>`}</tbody>
                </table></div>
            </div>
        `;

        const paint = () => {
            const q = document.getElementById("invSearch").value.toLowerCase();
            const list = cachedProducts.filter(p => !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q));
            document.getElementById("invGrid").innerHTML = list.map(p => {
                const low = p.quantity <= (p.reorder_threshold ?? 5);
                return `<div style="border:1px solid ${low ? "var(--crimson-600)" : "var(--border)"};border-radius:12px;padding:14px;background:#fff;">
                    <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;">
                        <div><strong>${esc(p.name)}</strong><div style="font-size:0.72rem;color:var(--muted);">${esc(p.sku)}</div></div>
                        <strong style="color:var(--emerald-800);">${inr(p.price)}</strong>
                    </div>
                    <div style="margin:10px 0;display:flex;justify-content:space-between;align-items:center;">
                        <span class="pill ${p.quantity === 0 ? "pill-bad" : low ? "pill-warn" : "pill-ok"}">Stock: ${p.quantity} / min ${p.reorder_threshold ?? 5}</span>
                    </div>
                    <div style="display:flex;gap:6px;">
                        <button class="btn btn-primary btn-sm" style="flex:1;" data-sold="${esc(p.sku)}" ${p.quantity <= 0 ? "disabled" : ""}>🛒 SOLD (-1)</button>
                        <button class="btn btn-soft btn-sm" data-restock="${esc(p.sku)}">+ Stock</button>
                    </div>
                </div>`;
            }).join("");

            document.querySelectorAll("[data-sold]").forEach(b => b.addEventListener("click", async () => {
                try { await api(`/api/products/${encodeURIComponent(b.dataset.sold)}/adjust`, { method: "POST", body: { delta: -1 } }); toast("POS sale recorded!"); renderInventory(root); }
                catch (err) { toast(err.message, "error"); }
            }));
            document.querySelectorAll("[data-restock]").forEach(b => b.addEventListener("click", async () => {
                const qty = Number(prompt("Enter quantity to add (use negative to deduct manually):", "10"));
                if (!qty) return;
                try {
                    await api("/api/admin/inventory/adjust", { method: "POST", body: { sku: b.dataset.restock, delta: qty, type: qty > 0 ? "purchase" : "manual_adjust", notes: "Quick stock adjust" } });
                    toast("Stock updated!"); renderInventory(root);
                } catch (err) { toast(err.message, "error"); }
            }));
        };
        paint();
        document.getElementById("invSearch").addEventListener("input", paint);
        document.getElementById("invQrBtn").addEventListener("click", () => {
            if (qrScanner) { stopQr(); document.getElementById("invQrArea").innerHTML = ""; return; }
            qrScanner = new Html5Qrcode("invQrArea");
            qrScanner.start({ facingMode: "environment" }, { fps: 12, qrbox: 220 }, text => {
                document.getElementById("invSearch").value = text;
                paint(); stopQr(); document.getElementById("invQrArea").innerHTML = "";
                toast("Filtered by scanned code: " + text);
            }).catch(() => toast("Camera unavailable", "error"));
        });
    }

    // ==================== 4. DEAD STOCK ====================
    async function renderDeadStock(root) {
        const products = await api("/api/admin/products");
        const today = new Date();
        let blocked = 0, critical = 0, oldest = 0, deadItems = 0;
        const rows = [];
        for (const it of products) {
            if (it.quantity <= 0) continue;
            const last = it.sales?.length ? it.sales[it.sales.length - 1].date : null;
            const days = last ? Math.floor((today - new Date(last)) / 86400000) : null;
            let prio = 5, label = "Active", cls = "pill-ok";
            if (!last) { prio = 1; label = "Never Sold"; cls = "pill-bad"; deadItems++; critical++; blocked += it.quantity * it.price; }
            else if (days >= 90) { prio = 2; label = "Dead Stock"; cls = "pill-bad"; deadItems++; critical++; blocked += it.quantity * it.price; oldest = Math.max(oldest, days); }
            else if (days >= 60) { prio = 3; label = "High Risk"; cls = "pill-warn"; deadItems++; blocked += it.quantity * it.price; oldest = Math.max(oldest, days); }
            else if (days >= 30) { prio = 4; label = "Slow Moving"; cls = "pill-gold"; deadItems++; blocked += it.quantity * it.price; oldest = Math.max(oldest, days); }
            rows.push({ prio, it, last, days, label, cls, val: it.quantity * it.price });
        }
        rows.sort((a, b) => a.prio - b.prio || b.val - a.val);

        root.innerHTML = `
            <div class="kpi-grid">
                <div class="kpi-card danger"><div class="kpi-label">Slow / Dead Items</div><div class="kpi-value">${deadItems}</div></div>
                <div class="kpi-card gold"><div class="kpi-label">Blocked Stock Value</div><div class="kpi-value">${inr(blocked)}</div></div>
                <div class="kpi-card"><div class="kpi-label">Critical / Never Sold</div><div class="kpi-value">${critical}</div></div>
                <div class="kpi-card"><div class="kpi-label">Oldest Inactive Days</div><div class="kpi-value">${oldest} d</div></div>
            </div>
            <div class="card"><div class="table-wrap"><table class="adm-table">
                <thead><tr><th>Product</th><th>Stock</th><th>Value</th><th>Sold</th><th>Inactive</th><th>Status</th></tr></thead>
                <tbody>${rows.map(r => `<tr><td><strong>${esc(r.it.name)}</strong></td><td>${r.it.quantity}</td><td>${inr(r.val)}</td><td>${r.it.sales?.length || 0}</td><td>${r.last ? r.days + " days" : "Never"}</td><td><span class="pill ${r.cls}">${r.label}</span></td></tr>`).join("")}</tbody>
            </table></div></div>
        `;
    }

    // ==================== 5. ORDERS MANAGEMENT ====================
    async function renderOrders(root) {
        const orders = await api("/api/admin/orders");
        const statuses = ["Order Placed","Confirmed","Processing","Packed","Shipped","Out for Delivery","Delivered","Cancelled","Return Requested","Refunded"];
        root.innerHTML = `
            <div class="card">
                <div class="card-head">
                    <input id="ordSearch" class="fc" placeholder="Search Order ID, name, phone…" style="width:260px;">
                    <a href="/api/admin/reports/export/orders" class="btn btn-soft btn-sm">Export Orders CSV</a>
                </div>
                <div class="table-wrap"><table class="adm-table">
                    <thead><tr><th>Order</th><th>Customer</th><th>Total</th><th>Payment</th><th>Status</th><th>Actions</th></tr></thead>
                    <tbody id="ordBody"></tbody>
                </table></div>
            </div>
        `;
        const paint = () => {
            const q = document.getElementById("ordSearch").value.toLowerCase();
            const list = orders.filter(o => !q || o.orderNumber.toLowerCase().includes(q) || (o.customer?.name || "").toLowerCase().includes(q) || (o.customer?.phone || "").includes(q));
            document.getElementById("ordBody").innerHTML = list.map(o => `<tr>
                <td><strong>${esc(o.orderNumber)}</strong><div style="font-size:0.74rem;color:var(--muted);">${esc(o.orderDate)}</div></td>
                <td>${esc(o.customer?.name)}<div style="font-size:0.74rem;color:var(--muted);">${esc(o.customer?.phone)}</div></td>
                <td><strong>${inr(o.grandTotal)}</strong></td>
                <td>${esc(o.paymentMethod)} <span class="pill ${o.paymentStatus === "paid" ? "pill-ok" : o.paymentStatus === "failed" ? "pill-bad" : "pill-warn"}">${esc(o.paymentStatus)}</span></td>
                <td><select class="fc" data-ost="${esc(o.orderNumber)}" style="width:auto;padding:5px 8px;">${statuses.map(s => `<option ${o.status === s ? "selected" : ""}>${s}</option>`).join("")}</select></td>
                <td>
                    <button class="btn btn-soft btn-sm" data-odet="${esc(o.orderNumber)}">View</button>
                    <a href="/api/orders/${encodeURIComponent(o.orderNumber)}/invoice" target="_blank" class="btn btn-outline btn-sm">PDF</a>
                </td>
            </tr>`).join("") || `<tr><td colspan="6" style="text-align:center;color:var(--muted);">No orders found.</td></tr>`;

            document.querySelectorAll("[data-ost]").forEach(sel => sel.addEventListener("change", async () => {
                try { await api(`/api/admin/orders/${encodeURIComponent(sel.dataset.ost)}/status`, { method: "PUT", body: { status: sel.value } }); toast("Order status updated"); }
                catch (err) { toast(err.message, "error"); }
            }));
            document.querySelectorAll("[data-odet]").forEach(b => b.addEventListener("click", () => {
                const o = orders.find(x => x.orderNumber === b.dataset.odet);
                openModal(`Order ${o.orderNumber}`, `
                    <p><strong>Customer:</strong> ${esc(o.customer.name)} · ${esc(o.customer.phone)} ${esc(o.customer.email)}</p>
                    <p><strong>Address:</strong> ${esc(o.shippingAddress.line1)}, ${esc(o.shippingAddress.city)}, ${esc(o.shippingAddress.state)} - ${esc(o.shippingAddress.pincode)}</p>
                    <p><strong>Payment:</strong> ${esc(o.paymentMethod)} (${esc(o.paymentStatus)}) ${o.paymentDetails?.upiRef ? `· UPI Ref: ${esc(o.paymentDetails.upiRef)}` : ""}</p>
                    <div style="margin:12px 0;">
                        <button class="btn btn-primary btn-sm" id="markPaidBtn">Mark Payment PAID</button>
                    </div>
                    <table class="adm-table" style="min-width:100%;"><thead><tr><th>Item</th><th>Qty</th><th>Total</th></tr></thead><tbody>
                        ${o.items.map(i => `<tr><td>${esc(i.name)}</td><td>${i.quantity}</td><td>${inr(i.lineTotal)}</td></tr>`).join("")}
                    </tbody></table>
                    <div class="fg" style="margin-top:14px;"><label>Add Internal Note</label>
                        <div style="display:flex;gap:8px;"><input id="inNote" class="fc"><button class="btn btn-soft btn-sm" id="saveNoteBtn">Add</button></div>
                    </div>
                    ${(o.internalNotes || []).map(n => `<div style="font-size:0.8rem;padding:6px 10px;background:#f7f4ec;border-radius:6px;margin-top:4px;"><strong>${esc(n.author)}:</strong> ${esc(n.note)}</div>`).join("")}
                `);
                document.getElementById("markPaidBtn")?.addEventListener("click", async () => {
                    await api(`/api/admin/orders/${encodeURIComponent(o.orderNumber)}/payment`, { method: "PUT", body: { paymentStatus: "paid" } });
                    toast("Marked paid!"); closeModal(); renderOrders(root);
                });
                document.getElementById("saveNoteBtn")?.addEventListener("click", async () => {
                    const note = document.getElementById("inNote").value.trim(); if (!note) return;
                    await api(`/api/admin/orders/${encodeURIComponent(o.orderNumber)}/notes`, { method: "POST", body: { note } });
                    toast("Note added"); closeModal(); renderOrders(root);
                });
            }));
        };
        paint();
        document.getElementById("ordSearch").addEventListener("input", paint);
    }

    // ==================== 6. CATEGORIES ====================
    async function renderCategories(root) {
        const cats = await api("/api/admin/categories");
        root.innerHTML = `
            <div class="card">
                <div class="card-head"><h3>Manage Categories</h3><button class="btn btn-primary btn-sm" id="addCatBtn">+ Add Category</button></div>
                <div class="table-wrap"><table class="adm-table">
                    <thead><tr><th>Order</th><th>Category</th><th>Slug</th><th>Products</th><th>Active</th><th>Actions</th></tr></thead>
                    <tbody>${cats.map(c => `<tr>
                        <td>${c.sortOrder}</td>
                        <td><strong>${esc(c.name)}</strong></td>
                        <td><code>${esc(c.slug)}</code></td>
                        <td>${c.productCount}</td>
                        <td><span class="pill ${c.isActive ? "pill-ok" : "pill-bad"}">${c.isActive ? "Yes" : "No"}</span></td>
                        <td><button class="btn btn-soft btn-sm" data-cdel="${c._id}">Delete</button></td>
                    </tr>`).join("")}</tbody>
                </table></div>
            </div>
        `;
        document.getElementById("addCatBtn").addEventListener("click", () => {
            openModal("New Category", `<form id="ncForm">
                <div class="fg"><label>Name *</label><input id="ncName" class="fc" required></div>
                <div class="fg"><label>Description</label><textarea id="ncDesc" class="fc" rows="2"></textarea></div>
                <div class="fg"><label>Sort Order</label><input id="ncOrd" type="number" class="fc" value="20"></div>
                <button type="submit" class="btn btn-primary">Create Category</button>
            </form>`);
            document.getElementById("ncForm").addEventListener("submit", async e => {
                e.preventDefault();
                await api("/api/admin/categories", { method: "POST", body: { name: document.getElementById("ncName").value, description: document.getElementById("ncDesc").value, sortOrder: Number(document.getElementById("ncOrd").value) } });
                toast("Category created!"); closeModal(); renderCategories(root);
            });
        });
        document.querySelectorAll("[data-cdel]").forEach(b => b.addEventListener("click", async () => {
            if (!confirm("Delete category? Products move to Other Products.")) return;
            await api(`/api/admin/categories/${b.dataset.cdel}`, { method: "DELETE" });
            toast("Deleted"); renderCategories(root);
        }));
    }

    // ==================== 7. PROFITS & EXPENSES (MongoDB-backed!) ====================
    async function renderProfits(root) {
        const [dash, expenses] = await Promise.all([api("/api/admin/dashboard?range=all"), api("/api/admin/expenses")]);
        const k = dash.kpis;
        root.innerHTML = `
            <div class="kpi-grid">
                <div class="kpi-card gold"><div class="kpi-label">All-Time Revenue</div><div class="kpi-value">${inr(k.totalRevenue)}</div></div>
                <div class="kpi-card"><div class="kpi-label">Gross Profit</div><div class="kpi-value">${inr(k.grossProfit)}</div><div class="kpi-sub">COGS: ${inr(k.totalCogs)}</div></div>
                <div class="kpi-card danger"><div class="kpi-label">Total Expenses</div><div class="kpi-value">${inr(k.totalExpenses)}</div><div class="kpi-sub">Top: ${esc(k.topExpenseCategory)}</div></div>
                <div class="kpi-card"><div class="kpi-label">Net Profit &amp; Margin</div><div class="kpi-value">${inr(k.netProfit)}</div><div class="kpi-sub">Margin: ${k.profitMargin}%</div></div>
            </div>
            <div class="card" style="background:var(--gold-100);border-color:var(--gold-500);font-size:0.82rem;">
                <strong>Unified Formula Documentation:</strong> Gross Profit = (POS Sales + Online Product Subtotal net of Coupon) − COGS &nbsp;|&nbsp; Net Profit = Gross Profit − Operating Expenses. (Note: enter accurate <em>Cost Price</em> on products for exact COGS.)
            </div>
            <div class="grid-2">
                <div class="card">
                    <h3>Add Expense (MongoDB)</h3>
                    <form id="expForm" style="margin-top:12px;">
                        <div class="form-row">
                            <div class="fg"><label>Category</label><select id="exCat" class="fc"><option>Rent</option><option>Electricity</option><option>Transport</option><option>Packaging</option><option>Salary</option><option>Maintenance</option><option>Other</option></select></div>
                            <div class="fg"><label>Amount (₹)</label><input type="number" step="0.01" min="0.01" id="exAmt" class="fc" required></div>
                        </div>
                        <div class="form-row">
                            <div class="fg"><label>Date</label><input type="date" id="exDate" class="fc" value="${new Date().toISOString().slice(0,10)}"></div>
                            <div class="fg"><label>Notes</label><input id="exNotes" class="fc"></div>
                        </div>
                        <button type="submit" class="btn btn-primary">Save Expense</button>
                    </form>
                </div>
                <div class="card"><div class="card-head"><h3>Monthly Trend</h3></div><div class="chart-wrap"><canvas id="profChart"></canvas></div></div>
            </div>
            <div class="card">
                <div class="card-head"><h3>Expense Ledger</h3></div>
                <div class="table-wrap"><table class="adm-table">
                    <thead><tr><th>Date</th><th>Category</th><th>Amount</th><th>Notes</th><th></th></tr></thead>
                    <tbody>${expenses.map(e => `<tr><td>${esc(e.date)}</td><td>${esc(e.category)}</td><td><strong>${inr(e.amount)}</strong></td><td>${esc(e.notes)}</td><td><button class="btn btn-soft btn-sm" data-exdel="${e._id}">✕</button></td></tr>`).join("") || `<tr><td colspan="5" style="text-align:center;color:var(--muted);">No expenses recorded yet.</td></tr>`}</tbody>
                </table></div>
            </div>
        `;

        document.getElementById("expForm").addEventListener("submit", async e => {
            e.preventDefault();
            try {
                await api("/api/admin/expenses", { method: "POST", body: { category: document.getElementById("exCat").value, amount: Number(document.getElementById("exAmt").value), date: document.getElementById("exDate").value, notes: document.getElementById("exNotes").value } });
                toast("Expense saved to MongoDB!"); renderProfits(root);
            } catch (err) { toast(err.message, "error"); }
        });
        document.querySelectorAll("[data-exdel]").forEach(b => b.addEventListener("click", async () => {
            await api(`/api/admin/expenses/${b.dataset.exdel}`, { method: "DELETE" });
            toast("Deleted"); renderProfits(root);
        }));

        if (typeof Chart !== "undefined") {
            charts.push(new Chart(document.getElementById("profChart").getContext("2d"), {
                type: "line",
                data: {
                    labels: dash.monthlyTrend.map(m => m.month),
                    datasets: [
                        { label: "Revenue", data: dash.monthlyTrend.map(m => m.revenue), borderColor: "#0B3D2C", tension: 0.3 },
                        { label: "Expenses", data: dash.monthlyTrend.map(m => m.expenses), borderColor: "#9E2A2B", tension: 0.3 },
                        { label: "Net Profit", data: dash.monthlyTrend.map(m => m.netProfit), borderColor: "#C9A24B", tension: 0.3 }
                    ]
                },
                options: { responsive: true, maintainAspectRatio: false }
            }));
        }
    }

    // ==================== 8. AADHAAR & PAYMENTS (Preserved!) ====================
    async function renderPayments(root) {
        const payments = await api("/api/payments");
        const totals = { APS: 0, CASH: 0, GPAY: 0, UPI: 0, RAZORPAY: 0, COD: 0 };
        payments.forEach(p => { if (totals[p.type] !== undefined) totals[p.type] += Number(p.amount || 0); });
        root.innerHTML = `
            <div class="kpi-grid">
                <div class="kpi-card"><div class="kpi-label">APS Total</div><div class="kpi-value">${inr(totals.APS)}</div></div>
                <div class="kpi-card gold"><div class="kpi-label">CASH Total</div><div class="kpi-value">${inr(totals.CASH)}</div></div>
                <div class="kpi-card"><div class="kpi-label">GPay Total</div><div class="kpi-value">${inr(totals.GPAY)}</div></div>
                <div class="kpi-card"><div class="kpi-label">Online (UPI/RZP/COD)</div><div class="kpi-value">${inr(totals.UPI + totals.RAZORPAY + totals.COD)}</div></div>
            </div>
            <div class="card">
                <div class="card-head"><h3>Record Aadhaar / Store Payment</h3><a href="/api/admin/reports/export/payments" class="btn btn-soft btn-sm">Export Payments CSV</a></div>
                <form id="payForm" class="form-row-3" style="align-items:end;">
                    <div class="fg" style="margin:0;"><label>Payment Type</label><select id="ptType" class="fc" required><option value="APS">APS</option><option value="CASH">CASH</option><option value="GPAY">GPAY</option><option value="UPI">UPI</option></select></div>
                    <div class="fg" style="margin:0;"><label>Amount (₹)</label><input type="number" id="ptAmt" min="1" class="fc" required></div>
                    <div class="fg" style="margin:0;"><label>Employee / Ref</label><div style="display:flex;gap:8px;"><input id="ptEmp" class="fc" required><button type="submit" class="btn btn-primary">Save</button></div></div>
                </form>
            </div>
            <div class="card"><div class="table-wrap"><table class="adm-table">
                <thead><tr><th>Date</th><th>Type</th><th>Amount</th><th>Employee / Customer</th><th>Source</th><th>Status</th></tr></thead>
                <tbody>${payments.map(p => `<tr><td>${new Date(p.date).toLocaleString("en-IN")}</td><td><strong>${esc(p.type)}</strong></td><td>${inr(p.amount)}</td><td>${esc(p.employee)}</td><td>${esc(p.source || "pos_aadhaar")}</td><td><span class="pill ${p.status === "completed" ? "pill-ok" : "pill-warn"}">${esc(p.status || "completed")}</span></td></tr>`).join("")}</tbody>
            </table></div></div>
        `;
        document.getElementById("payForm").addEventListener("submit", async e => {
            e.preventDefault();
            try {
                await api("/api/payments", { method: "POST", body: { type: document.getElementById("ptType").value, amount: Number(document.getElementById("ptAmt").value), employee: document.getElementById("ptEmp").value } });
                toast("Payment recorded!"); renderPayments(root);
            } catch (err) { toast(err.message, "error"); }
        });
    }

    // ==================== 9. DAILY REPORTS & EXPORTS ====================
    async function renderReports(root) {
        const reports = await api("/api/daily-reports");
        root.innerHTML = `
            <div class="card">
                <div class="card-head"><h3>Downloadable CSV Reports</h3></div>
                <div style="display:flex;gap:10px;flex-wrap:wrap;">
                    <a href="/api/admin/reports/export/daily" class="btn btn-primary btn-sm">Daily Reports CSV</a>
                    <a href="/api/admin/reports/export/orders" class="btn btn-gold btn-sm">Orders CSV</a>
                    <a href="/api/admin/reports/export/payments" class="btn btn-soft btn-sm">Payments CSV</a>
                    <a href="/api/admin/reports/export/inventory" class="btn btn-soft btn-sm">Inventory Movements CSV</a>
                    <a href="/api/admin/products/export/csv" class="btn btn-soft btn-sm">Products CSV</a>
                </div>
            </div>
            <div class="card"><div class="card-head"><h3>Historical Daily Closing Reports</h3></div>
                <div class="table-wrap"><table class="adm-table">
                    <thead><tr><th>Date</th><th>Total Revenue</th><th>Gross / Net Profit</th><th>APS</th><th>CASH</th><th>GPAY</th><th>Online</th><th>Units</th></tr></thead>
                    <tbody>${reports.map(r => `<tr>
                        <td><strong>${esc(r.date)}</strong></td>
                        <td><strong>${inr(r.totalRevenue)}</strong></td>
                        <td>${inr(r.grossProfit || 0)} / ${inr(r.netProfit || 0)}</td>
                        <td>${inr(r.payments?.APS || 0)}</td>
                        <td>${inr(r.payments?.CASH || 0)}</td>
                        <td>${inr(r.payments?.GPAY || 0)}</td>
                        <td>${inr((r.payments?.UPI || 0) + (r.payments?.RAZORPAY || 0) + (r.payments?.COD || 0))}</td>
                        <td>${r.productsSold || 0}</td>
                    </tr>`).join("")}</tbody>
                </table></div>
            </div>
        `;
    }

    // ==================== 10. CUSTOMERS ====================
    async function renderCustomers(root) {
        const customers = await api("/api/admin/customers");
        root.innerHTML = `<div class="card"><div class="card-head"><h3>Registered Customers (${customers.length})</h3></div>
            <div class="table-wrap"><table class="adm-table">
                <thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Orders</th><th>Spent</th><th>Status</th><th></th></tr></thead>
                <tbody>${customers.map(c => `<tr>
                    <td><strong>${esc(c.name)}</strong></td><td>${esc(c.email)}</td><td>${esc(c.phone || "—")}</td>
                    <td>${c.orderCount}</td><td>${inr(c.totalSpent)}</td>
                    <td><span class="pill ${c.isActive ? "pill-ok" : "pill-bad"}">${c.isActive ? "Active" : "Disabled"}</span></td>
                    <td><button class="btn btn-soft btn-sm" data-ctog="${c.id}">${c.isActive ? "Disable" : "Enable"}</button></td>
                </tr>`).join("") || `<tr><td colspan="7" style="text-align:center;color:var(--muted);">No customers registered yet.</td></tr>`}</tbody>
            </table></div></div>`;
        document.querySelectorAll("[data-ctog]").forEach(b => b.addEventListener("click", async () => {
            await api(`/api/admin/customers/${b.dataset.ctog}/toggle`, { method: "PUT" });
            toast("Customer status updated"); renderCustomers(root);
        }));
    }

    // ==================== 11. COUPONS ====================
    async function renderCoupons(root) {
        const coupons = await api("/api/admin/coupons");
        root.innerHTML = `
            <div class="card"><div class="card-head"><h3>Coupons &amp; Promotions</h3><button class="btn btn-primary btn-sm" id="addCpBtn">+ Create Coupon</button></div>
                <div class="table-wrap"><table class="adm-table">
                    <thead><tr><th>Code</th><th>Discount</th><th>Min Order</th><th>Usage</th><th>Expiry</th><th>Status</th><th></th></tr></thead>
                    <tbody>${coupons.map(c => `<tr>
                        <td><strong>${esc(c.code)}</strong></td>
                        <td>${c.type === "percentage" ? `${c.value}%` : inr(c.value)}${c.maxDiscount > 0 ? ` (max ${inr(c.maxDiscount)})` : ""}</td>
                        <td>${inr(c.minOrderValue)}</td>
                        <td>${c.usedCount} / ${c.usageLimit || "∞"}</td>
                        <td>${c.expiryDate ? new Date(c.expiryDate).toLocaleDateString("en-IN") : "No expiry"}</td>
                        <td><span class="pill ${c.isActive ? "pill-ok" : "pill-bad"}">${c.isActive ? "Active" : "Paused"}</span></td>
                        <td><button class="btn btn-soft btn-sm" data-cpdel="${c._id}">✕</button></td>
                    </tr>`).join("") || `<tr><td colspan="7" style="text-align:center;color:var(--muted);">No coupons created yet.</td></tr>`}</tbody>
                </table></div>
            </div>`;
        document.getElementById("addCpBtn").addEventListener("click", () => {
            openModal("Create Coupon", `<form id="cpForm">
                <div class="form-row"><div class="fg"><label>Code *</label><input id="cpCode" class="fc" required style="text-transform:uppercase;"></div>
                <div class="fg"><label>Type</label><select id="cpType" class="fc"><option value="percentage">Percentage (%)</option><option value="fixed">Fixed Amount (₹)</option></select></div></div>
                <div class="form-row-3"><div class="fg"><label>Value *</label><input type="number" id="cpVal" class="fc" required></div>
                <div class="fg"><label>Min Order (₹)</label><input type="number" id="cpMin" class="fc" value="0"></div>
                <div class="fg"><label>Max Discount (₹)</label><input type="number" id="cpMax" class="fc" value="0"></div></div>
                <div class="form-row"><div class="fg"><label>Expiry Date</label><input type="date" id="cpExp" class="fc"></div>
                <div class="fg"><label>Usage Limit (0=∞)</label><input type="number" id="cpLim" class="fc" value="0"></div></div>
                <div class="fg"><label>Description</label><input id="cpDesc" class="fc"></div>
                <button type="submit" class="btn btn-primary">Create Coupon</button>
            </form>`);
            document.getElementById("cpForm").addEventListener("submit", async e => {
                e.preventDefault();
                try {
                    await api("/api/admin/coupons", { method: "POST", body: {
                        code: document.getElementById("cpCode").value, type: document.getElementById("cpType").value,
                        value: Number(document.getElementById("cpVal").value), minOrderValue: Number(document.getElementById("cpMin").value),
                        maxDiscount: Number(document.getElementById("cpMax").value), expiryDate: document.getElementById("cpExp").value || null,
                        usageLimit: Number(document.getElementById("cpLim").value), description: document.getElementById("cpDesc").value
                    }});
                    toast("Coupon created!"); closeModal(); renderCoupons(root);
                } catch (err) { toast(err.message, "error"); }
            });
        });
        document.querySelectorAll("[data-cpdel]").forEach(b => b.addEventListener("click", async () => {
            await api(`/api/admin/coupons/${b.dataset.cpdel}`, { method: "DELETE" }); toast("Deleted"); renderCoupons(root);
        }));
    }

    // ==================== 12. REVIEWS & RETURNS ====================
    async function renderReviewsReturns(root) {
        const [reviews, returns] = await Promise.all([api("/api/admin/reviews"), api("/api/admin/returns")]);
        root.innerHTML = `
            <div class="card"><div class="card-head"><h3>Customer Reviews Moderation</h3></div>
                <div class="table-wrap"><table class="adm-table">
                    <thead><tr><th>Product</th><th>Author</th><th>Rating</th><th>Comment</th><th>Status</th><th>Action</th></tr></thead>
                    <tbody>${reviews.map(r => `<tr>
                        <td>${esc(r.product?.name || "")}</td><td>${esc(r.authorName)}</td><td>${"★".repeat(r.rating)}</td>
                        <td>${esc(r.comment)}</td><td><span class="pill ${r.status === "approved" ? "pill-ok" : r.status === "rejected" ? "pill-bad" : "pill-warn"}">${esc(r.status)}</span></td>
                        <td><button class="btn btn-primary btn-sm" data-rv="${r._id}" data-st="approved">Approve</button> <button class="btn btn-soft btn-sm" data-rv="${r._id}" data-st="rejected">Reject</button></td>
                    </tr>`).join("") || `<tr><td colspan="6" style="text-align:center;color:var(--muted);">No reviews submitted yet.</td></tr>`}</tbody>
                </table></div>
            </div>
            <div class="card"><div class="card-head"><h3>Return &amp; Refund Requests</h3></div>
                <div class="table-wrap"><table class="adm-table">
                    <thead><tr><th>Order</th><th>Reason</th><th>Amount</th><th>Status</th><th>Update</th></tr></thead>
                    <tbody>${returns.map(r => `<tr>
                        <td><strong>${esc(r.orderNumber)}</strong></td><td>${esc(r.reason)}</td><td>${inr(r.requestedAmount)}</td>
                        <td><span class="pill pill-gold">${esc(r.status)}</span></td>
                        <td><select class="fc" data-rt="${r._id}" style="width:auto;padding:5px;"><option ${r.status==="requested"?"selected":""}>requested</option><option ${r.status==="approved"?"selected":""}>approved</option><option ${r.status==="rejected"?"selected":""}>rejected</option><option ${r.status==="received"?"selected":""}>received</option><option ${r.status==="refunded"?"selected":""}>refunded</option></select></td>
                    </tr>`).join("") || `<tr><td colspan="5" style="text-align:center;color:var(--muted);">No return requests.</td></tr>`}</tbody>
                </table></div>
            </div>`;
        document.querySelectorAll("[data-rv]").forEach(b => b.addEventListener("click", async () => {
            await api(`/api/admin/reviews/${b.dataset.rv}`, { method: "PUT", body: { status: b.dataset.st } }); toast("Updated!"); renderReviewsReturns(root);
        }));
        document.querySelectorAll("[data-rt]").forEach(sel => sel.addEventListener("change", async () => {
            await api(`/api/admin/returns/${sel.dataset.rt}`, { method: "PUT", body: { status: sel.value } }); toast("Return status updated!");
        }));
    }

    // ==================== 13. MESSAGES & NEWSLETTER ====================
    async function renderMessages(root) {
        const [msgs, subs] = await Promise.all([api("/api/admin/messages"), api("/api/admin/newsletter")]);
        root.innerHTML = `
            <div class="card"><h3>Customer Inquiries (${msgs.length})</h3>
                <div class="table-wrap" style="margin-top:12px;"><table class="adm-table">
                    <thead><tr><th>Date</th><th>From</th><th>Subject</th><th>Message</th><th>Status</th></tr></thead>
                    <tbody>${msgs.map(m => `<tr><td>${new Date(m.createdAt).toLocaleDateString("en-IN")}</td><td><strong>${esc(m.name)}</strong><div style="font-size:0.74rem;color:var(--muted);">${esc(m.email)}</div></td><td>${esc(m.subject)}</td><td>${esc(m.message)}</td><td><span class="pill pill-gold">${esc(m.status)}</span></td></tr>`).join("") || `<tr><td colspan="5" style="text-align:center;color:var(--muted);">No contact messages yet.</td></tr>`}</tbody>
                </table></div>
            </div>
            <div class="card"><h3>Newsletter Subscribers (${subs.length})</h3>
                <p style="color:var(--muted);font-size:0.84rem;margin-top:8px;">${subs.map(s => esc(s.email)).join(", ") || "No subscribers yet."}</p>
            </div>`;
    }

    // ==================== 14. TELEGRAM LOGS ====================
    async function renderNotifications(root) {
        const data = await api("/api/admin/notifications");
        root.innerHTML = `
            <div class="card">
                <div class="card-head">
                    <div>
                        <span class="pill ${data.telegramConfigured ? "pill-ok" : "pill-warn"}">Telegram: ${data.telegramConfigured ? "CONFIGURED" : "NOT CONFIGURED"}</span>
                        <span class="pill ${data.razorpayConfigured ? "pill-ok" : "pill-warn"}" style="margin-left:6px;">Razorpay: ${data.razorpayConfigured ? "LIVE" : "READY FOR KEYS"}</span>
                    </div>
                    <div style="display:flex;gap:8px;">
                        <button class="btn btn-primary btn-sm" id="testTgBtn">Send Test Telegram</button>
                        <button class="btn btn-gold btn-sm" id="sendSumBtn">Send Daily Summary</button>
                    </div>
                </div>
                <div class="table-wrap"><table class="adm-table">
                    <thead><tr><th>Time</th><th>Event</th><th>Title</th><th>Status</th><th>Details</th></tr></thead>
                    <tbody>${data.logs.map(l => `<tr><td>${new Date(l.createdAt).toLocaleString("en-IN")}</td><td><code>${esc(l.eventType)}</code></td><td>${esc(l.title)}</td><td><span class="pill ${l.status==="sent"?"pill-ok":l.status==="skipped"?"pill-warn":"pill-bad"}">${esc(l.status)}</span></td><td>${esc(l.error || "Delivered")}</td></tr>`).join("") || `<tr><td colspan="5" style="text-align:center;color:var(--muted);">No notifications logged yet.</td></tr>`}</tbody>
                </table></div>
            </div>`;
        document.getElementById("testTgBtn").addEventListener("click", async () => {
            try { const r = await api("/api/admin/notifications/test-telegram", { method: "POST" }); toast(`Test result: ${r.status} ${r.reason || r.error || ""}`); renderNotifications(root); }
            catch (err) { toast(err.message, "error"); }
        });
        document.getElementById("sendSumBtn").addEventListener("click", async () => {
            try { const r = await api("/api/admin/notifications/daily-summary", { method: "POST" }); toast(`Summary: ${r.result.status}`); renderNotifications(root); }
            catch (err) { toast(err.message, "error"); }
        });
    }

    // ==================== 15. SETTINGS ====================
    async function renderSettings(root) {
        const s = await api("/api/admin/settings");
        root.innerHTML = `<div class="card"><form id="setForm">
            <h3 style="margin-bottom:14px;">Store Identity &amp; Support Contact</h3>
            <div class="form-row"><div class="fg"><label>Store Name</label><input id="stName" class="fc" value="${esc(s.storeName)}"></div>
            <div class="fg"><label>Tagline</label><input id="stTag" class="fc" value="${esc(s.tagline)}"></div></div>
            <div class="form-row-3"><div class="fg"><label>Contact Phone</label><input id="stPhone" class="fc" value="${esc(s.contactPhone || "")}"></div>
            <div class="fg"><label>WhatsApp Number (with country code)</label><input id="stWa" class="fc" placeholder="9198XXXXXXXX" value="${esc(s.whatsappNumber || "")}"></div>
            <div class="fg"><label>Support Email</label><input id="stEmail" class="fc" value="${esc(s.contactEmail || "")}"></div></div>
            <div class="fg"><label>Store Address</label><input id="stAddr" class="fc" value="${esc(s.storeAddress || "")}"></div>

            <h3 style="margin:20px 0 12px;">Shipping, Payments &amp; Tax</h3>
            <div class="form-row-3"><div class="fg"><label>Standard Shipping (₹)</label><input type="number" id="stShip" class="fc" value="${s.shippingCharge}"></div>
            <div class="fg"><label>Express Shipping (₹)</label><input type="number" id="stExp" class="fc" value="${s.expressShippingCharge}"></div>
            <div class="fg"><label>Free Shipping Above (₹)</label><input type="number" id="stFree" class="fc" value="${s.freeShippingThreshold}"></div></div>
            <div class="form-row-3"><div class="fg"><label>UPI ID (for manual UPI)</label><input id="stUpi" class="fc" placeholder="yourshop@upi" value="${esc(s.upiId || "")}"></div>
            <div class="fg"><label>Tax Rate (%)</label><input type="number" step="0.01" id="stTaxRate" class="fc" value="${s.taxRate || 0}"></div>
            <div class="fg"><label>GST Number (blank if not registered)</label><input id="stGst" class="fc" value="${esc(s.gstNumber || "")}"></div></div>
            <div style="display:flex;gap:16px;flex-wrap:wrap;margin:10px 0 18px;">
                <label><input type="checkbox" id="stCod" ${s.codEnabled ? "checked" : ""}> Enable COD</label>
                <label><input type="checkbox" id="stTaxEn" ${s.taxEnabled ? "checked" : ""}> Enable Tax on Invoices</label>
                <label><input type="checkbox" id="stOpen" ${s.isShopOpen ? "checked" : ""}> Store Open</label>
                <label><input type="checkbox" id="stClosedOrd" ${s.allowOrdersWhenClosed ? "checked" : ""}> Allow Pre-orders When Closed</label>
                <label><input type="checkbox" id="stTg" ${s.telegramEnabled ? "checked" : ""}> Telegram Alerts</label>
            </div>
            <div class="fg"><label>Announcement Bar Message</label><input id="stAnn" class="fc" value="${esc(s.announcementText || "")}"></div>
            <div class="fg"><label>Store Closed Notice Message</label><input id="stClosedMsg" class="fc" value="${esc(s.closedMessage || "")}"></div>
            <button type="submit" class="btn btn-primary">Save Settings</button>
        </form></div>`;

        document.getElementById("setForm").addEventListener("submit", async e => {
            e.preventDefault();
            try {
                const updated = await api("/api/admin/settings", { method: "PUT", body: {
                    storeName: document.getElementById("stName").value, tagline: document.getElementById("stTag").value,
                    contactPhone: document.getElementById("stPhone").value, whatsappNumber: document.getElementById("stWa").value,
                    contactEmail: document.getElementById("stEmail").value, storeAddress: document.getElementById("stAddr").value,
                    shippingCharge: Number(document.getElementById("stShip").value), expressShippingCharge: Number(document.getElementById("stExp").value),
                    freeShippingThreshold: Number(document.getElementById("stFree").value), upiId: document.getElementById("stUpi").value,
                    taxRate: Number(document.getElementById("stTaxRate").value), gstNumber: document.getElementById("stGst").value,
                    codEnabled: document.getElementById("stCod").checked, taxEnabled: document.getElementById("stTaxEn").checked,
                    isShopOpen: document.getElementById("stOpen").checked, allowOrdersWhenClosed: document.getElementById("stClosedOrd").checked,
                    telegramEnabled: document.getElementById("stTg").checked, announcementText: document.getElementById("stAnn").value,
                    closedMessage: document.getElementById("stClosedMsg").value
                }});
                updateShopPill(updated.isShopOpen);
                toast("Settings saved!");
            } catch (err) { toast(err.message, "error"); }
        });
    }

    // ==================== 16. AUDIT LOGS ====================
    async function renderAudit(root) {
        const logs = await api("/api/admin/audit-logs");
        root.innerHTML = `<div class="card"><h3>Admin &amp; Security Audit Logs</h3>
            <div class="table-wrap" style="margin-top:12px;"><table class="adm-table">
                <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Resource</th><th>Summary</th></tr></thead>
                <tbody>${logs.map(l => `<tr><td>${new Date(l.createdAt).toLocaleString("en-IN")}</td><td>${esc(l.actorEmail || "system")}</td><td><code>${esc(l.action)}</code></td><td>${esc(l.resourceType)} ${esc(l.resourceId)}</td><td>${esc(l.summary)}</td></tr>`).join("")}</tbody>
            </table></div></div>`;
    }

    // ==================== CLOSE / REOPEN SHOP ====================
    async function handleCloseOrReopen() {
        const isOpen = document.getElementById("shopStatusPill").classList.contains("open");
        if (!isOpen) {
            if (!confirm("Reopen FRIENDZ Stationery Shop for online orders?")) return;
            await api("/api/reopen-shop", { method: "POST" });
            updateShopPill(true);
            toast("Shop reopened!");
            return;
        }
        if (!confirm("Close shop for today, save daily report, update store status to CLOSED, and send Telegram summary?")) return;
        try {
            const res = await api("/api/close-shop", { method: "POST", body: {} });
            updateShopPill(false);
            const s = res.snapshot;
            openModal("Shop Closed — Daily Summary", `
                <p style="text-align:center;color:var(--muted);margin-bottom:14px;">Report Date: <strong>${esc(s.date)}</strong> · Telegram: <strong>${esc(res.telegram?.status || "skipped")}</strong></p>
                <div class="grid-2">
                    <div class="kpi-card gold"><div class="kpi-label">Total Revenue</div><div class="kpi-value">${inr(s.totalRevenue)}</div></div>
                    <div class="kpi-card"><div class="kpi-label">Units Sold</div><div class="kpi-value">${s.productsSold}</div></div>
                    <div class="kpi-card"><div class="kpi-label">Gross / Net Profit</div><div class="kpi-value">${inr(s.grossProfit)} / ${inr(s.netProfit)}</div></div>
                    <div class="kpi-card danger"><div class="kpi-label">Low / Out Stock</div><div class="kpi-value">${s.lowStockCount} / ${s.outOfStockCount}</div></div>
                </div>
                <p style="margin-top:14px;font-size:0.86rem;">Payments — APS: <strong>${inr(s.payments.APS)}</strong> · CASH: <strong>${inr(s.payments.CASH)}</strong> · GPAY: <strong>${inr(s.payments.GPAY)}</strong> · UPI: <strong>${inr(s.payments.UPI)}</strong> · RAZORPAY: <strong>${inr(s.payments.RAZORPAY)}</strong> · COD: <strong>${inr(s.payments.COD)}</strong></p>
            `);
            toast("Shop closed and daily report saved!");
        } catch (err) { toast(err.message, "error"); }
    }

    // ==================== BOOTSTRAP ====================
    function showShell(user) {
        currentUser = user;
        document.getElementById("adminLoginScreen").style.display = "none";
        document.getElementById("adminShell").style.display = "flex";
        document.getElementById("adminUserEmail").textContent = user.email;
        refreshCore();
        setActiveView("dashboard");
    }

    document.getElementById("adminLoginForm").addEventListener("submit", async e => {
        e.preventDefault();
        const errEl = document.getElementById("alErr");
        errEl.textContent = "";
        try {
            const res = await api("/api/auth/login", { method: "POST", body: { email: document.getElementById("alEmail").value, password: document.getElementById("alPass").value } });
            if (!["admin", "staff"].includes(res.user.role)) {
                errEl.textContent = "This account does not have admin/staff privileges.";
                return;
            }
            showShell(res.user);
        } catch (err) { errEl.textContent = err.message; }
    });

    document.getElementById("adminLogoutBtn").addEventListener("click", async () => {
        await api("/api/auth/logout", { method: "POST" });
        location.reload();
    });
    document.getElementById("closeShopBtn").addEventListener("click", handleCloseOrReopen);
    document.getElementById("admModalClose").addEventListener("click", closeModal);
    document.getElementById("adminModal").addEventListener("click", e => { if (e.target.id === "adminModal") closeModal(); });
    document.getElementById("mobileSbToggle").addEventListener("click", () => {
        document.getElementById("adminSidebar").classList.add("open");
        document.getElementById("sbOverlay").classList.add("open");
    });
    document.getElementById("sbOverlay").addEventListener("click", () => {
        document.getElementById("adminSidebar").classList.remove("open");
        document.getElementById("sbOverlay").classList.remove("open");
    });
    document.querySelectorAll(".sb-btn").forEach(b => b.addEventListener("click", () => setActiveView(b.dataset.view)));

    setInterval(() => {
        const el = document.getElementById("adminClock");
        if (el) el.textContent = new Date().toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true });
    }, 1000);

    (async () => {
        try {
            const sess = await api("/api/auth/session");
            if (sess.user && ["admin", "staff"].includes(sess.user.role)) showShell(sess.user);
        } catch {}
    })();
})();
