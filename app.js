/* ============================================================
   إيلاف — متجر المنتجات المغربية الأصيلة
   app.js — المنطق الرئيسي + Firebase Realtime Database
   ============================================================ */

// ── إعدادات Firebase ─────────────────────────────────────────
// 🔧 الخطوات:
//   1. اذهب إلى https://console.firebase.google.com
//   2. أنشئ مشروعاً جديداً (مجاني)
//   3. اختر "Realtime Database" → أنشئها
//   4. في "Rules" ضع: { "rules": { ".read": true, ".write": true } }
//   5. انسخ رابط DB واستبدله هنا:
const FIREBASE_DB_URL = "https://eelaf-shop-8f0a4-default-rtdb.firebaseio.com";

// ── ثوابت ────────────────────────────────────────────────────
const SHIPPING_COST = 30.00;

// ── المنتجات الافتراضية ───────────────────────────────────────
const DEFAULT_PRODUCTS = [
    {
        id: 1,
        title: "زيت الأركان التجميلي الفاخر",
        price: 349.00,
        category: "cosmetics",
        badge: "الأكثر مبيعاً",
        desc: "زيت أركان مغربي أصيل 100% طبيعي لتغذية البشرة والشعر وترطيبهما عمقياً.",
        image: "argan_oil.png",
        images: ["argan_oil.png", "logo.png"],
        benefits: [
            "يُغذي البشرة ويمنحها نضارة وشباباً طبيعياً",
            "يُعالج جفاف الشعر ويمنحه لمعاناً طبيعياً",
            "غني بفيتامين E والأحماض الدهنية الأساسية",
            "مناسب لجميع أنواع البشرة والشعر"
        ],
        usage: "ضعي بضع قطرات على راحة يدك ودلكي بشرتك بلطف. للشعر: ضعيه على الأطراف قبل النوم."
    },
    {
        id: 2,
        title: "الصابون البلدي المغربي الأصيل",
        price: 129.00,
        category: "cosmetics",
        badge: "طبيعي 100%",
        desc: "صابون بلدي مغربي تقليدي مصنوع من زيت الزيتون والأعشاب للتنظيف العميق.",
        image: "black_soap.png",
        images: ["black_soap.png", "logo.png"],
        benefits: [
            "تنظيف عميق وإزالة الجلد الميت",
            "يفتح مسام البشرة ويرطبها",
            "مناسب للاستخدام اليومي",
            "خالٍ من المواد الكيميائية الضارة"
        ],
        usage: "بللي الجسم ثم ضعي كمية صغيرة وافركي بلطف بحركات دائرية. اشطفي جيداً بالماء الدافئ."
    }
];

// ── حالة التطبيق ─────────────────────────────────────────────
let PRODUCTS       = [...DEFAULT_PRODUCTS];
let dbOwners       = [{ phone: "01060091916", password: "12345678" }];
let dbOrdersList   = [];

let cart           = [];
let currentUser    = null;
let currentView    = "home";
let currentOrder   = null;
let otpCode        = "";
let otpTimerInterval = null;
let selectedProduct  = null;
let detailQuantity   = 1;
let selectedCountry  = "EG";
let currentFilter    = "all";
let tempOwnerPhone   = "";
let isDarkMode       = false;
let isDbConnected    = false;

/* ============================================================
   تهيئة التطبيق
   ============================================================ */
document.addEventListener("DOMContentLoaded", () => {
    loadSession();
    initDarkMode();
    updateCartCount();
    lucide.createIcons();
    initOtpInputFocus();
    initFirebase();
});

/* ============================================================
   Firebase REST API
   ============================================================ */
async function initFirebase() {
    updateDbBadge("connecting");
    try {
        const res = await fetch(`${FIREBASE_DB_URL}/store.json`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const data = await res.json();

        if (data) {
            if (data.products  && data.products.length > 0)  PRODUCTS     = data.products;
            if (data.owners    && data.owners.length > 0)    dbOwners     = data.owners;
            if (data.orders) {
                dbOrdersList = Array.isArray(data.orders)
                    ? data.orders
                    : Object.values(data.orders);
            }
        } else {
            // تهيئة قاعدة البيانات لأول مرة
            await firebasePut("store", { products: PRODUCTS, owners: dbOwners, orders: [] });
        }

        isDbConnected = true;
        updateDbBadge("connected");
    } catch (e) {
        console.warn("Firebase:", e.message);
        isDbConnected = false;
        updateDbBadge("offline");
        showToast("⚠️ يعمل المتجر محلياً — تحقق من إعداد Firebase.");
    }

    renderProducts(currentFilter);
    if (currentUser?.role === "owner") {
        renderOwnerProductsTable();
        renderOwnerOrdersTable();
        updateOwnerNotificationCount();
    }

    // مزامنة كل 10 ثوانٍ
    startRealtimeSync();
}

async function firebasePut(path, data) {
    try {
        const res = await fetch(`${FIREBASE_DB_URL}/${path}.json`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(data)
        });
        if (!res.ok) throw new Error(`Save failed ${res.status}`);
        updateDbBadge("connected");
        return true;
    } catch (e) {
        console.error("Firebase save:", e);
        updateDbBadge("offline");
        showToast("❌ لم يتم الحفظ في قاعدة البيانات.");
        return false;
    }
}

async function syncFromFirebase() {
    if (!isDbConnected) return;
    try {
        const res = await fetch(`${FIREBASE_DB_URL}/store.json`);
        if (!res.ok) return;
        const data = await res.json();
        if (!data)  return;

        let changed = false;

        if (data.products && JSON.stringify(data.products) !== JSON.stringify(PRODUCTS)) {
            PRODUCTS = data.products;
            changed  = true;
        }
        if (data.owners) dbOwners = data.owners;

        const newOrders = data.orders
            ? (Array.isArray(data.orders) ? data.orders : Object.values(data.orders))
            : [];

        // إشعار المسؤول عند وصول طلبات جديدة
        if (currentUser?.role === "owner") {
            const oldP = dbOrdersList.filter(o => o.status === "pending" || o.status === "return_pending").length;
            const newP = newOrders.filter(o => o.status === "pending" || o.status === "return_pending").length;
            if (newP > oldP) showToast("🔔 يوجد طلبات جديدة تحتاج مراجعة!");
        }

        if (JSON.stringify(newOrders) !== JSON.stringify(dbOrdersList)) {
            dbOrdersList = newOrders;
            changed      = true;

            // تحديث الفاتورة إذا تغيرت حالة الطلب الحالي
            if (currentOrder) {
                const updated = dbOrdersList.find(o => o.orderId === currentOrder.orderId);
                if (updated && updated.status !== currentOrder.status) {
                    currentOrder = updated;
                    if (currentView === "receipt") {
                        renderInvoice(currentOrder);
                        showToast(`تم تحديث حالة طلبك: ${getStatusText(updated.status)}`);
                    }
                }
            }
        }

        if (changed) {
            renderProducts(currentFilter);
            if (currentUser?.role === "owner") {
                renderOwnerProductsTable();
                renderOwnerOrdersTable();
                updateOwnerNotificationCount();
            }
        }

        updateDbBadge("connected");
    } catch (e) {
        updateDbBadge("offline");
    }
}

function startRealtimeSync() {
    setInterval(syncFromFirebase, 10000);
}

function updateDbBadge(status) {
    const badge = document.getElementById("db-status-badge");
    if (!badge) return;
    isDbConnected = status === "connected";
    const cfg = {
        connecting: { text: "جاري الاتصال...",       cls: "badge-warning" },
        connected:  { text: "Firebase ✅ متصل",       cls: "badge-success" },
        offline:    { text: "غير متصل ⚠️",            cls: "badge-error"   }
    }[status] || { text: "غير متصل ⚠️", cls: "badge-error" };
    badge.textContent = cfg.text;
    badge.className   = `db-status-badge ${cfg.cls}`;
}

/* ============================================================
   التنقل بين الصفحات
   ============================================================ */
function navigateTo(viewName) {
    document.querySelectorAll(".view-section").forEach(v => v.classList.add("hidden"));
    document.querySelectorAll(".nav-link").forEach(l => l.classList.remove("active"));
    currentView = viewName;

    const map = {
        "home":           ["home-view",          "nav-home"],
        "products":       ["products-view",       "nav-products"],
        "testimonials":   ["testimonials-view",   "nav-testimonials"],
        "product-detail": ["product-detail-view", "nav-products"],
        "checkout":       ["checkout-view",       null],
        "receipt":        ["receipt-view",        null],
        "owner-panel":    ["owner-panel-view",    "nav-owner"],
    };

    const [viewId, navId] = map[viewName] || [];
    if (viewId) document.getElementById(viewId)?.classList.remove("hidden");
    if (navId)  document.getElementById(navId)?.classList.add("active");

    if (viewName === "products")    renderProducts(currentFilter);
    if (viewName === "checkout")    renderCheckoutSummary();
    if (viewName === "owner-panel") {
        renderOwnerProductsTable();
        renderOwnerOrdersTable();
        updateOwnerNotificationCount();
    }

    window.scrollTo(0, 0);
    lucide.createIcons();
}

/* ============================================================
   عرض المنتجات
   ============================================================ */
function renderProducts(filter = "all") {
    currentFilter = filter;

    document.querySelectorAll(".filter-btn").forEach(btn =>
        btn.classList.toggle("active", btn.dataset.filter === filter)
    );

    const filtered = filter === "all" ? PRODUCTS : PRODUCTS.filter(p => p.category === filter);
    const html     = filtered.map(p => createProductCardHTML(p)).join("");

    const grid     = document.getElementById("products-grid");
    const homeGrid = document.getElementById("home-products-grid");
    if (grid)     grid.innerHTML     = html;
    if (homeGrid) homeGrid.innerHTML = html;

    lucide.createIcons();
}

function createProductCardHTML(p) {
    const isOwner = currentUser?.role === "owner";
    const ownerBtns = isOwner ? `
        <div class="product-owner-actions">
            <button class="btn-action-edit" onclick="event.stopPropagation();openProductModal('edit',${p.id})">
                <i data-lucide="edit-2"></i> تعديل
            </button>
            <button class="btn-action-delete" onclick="event.stopPropagation();deleteProduct(${p.id})">
                <i data-lucide="trash-2"></i> حذف
            </button>
        </div>` : "";

    return `
    <div class="product-card" onclick="renderProductDetail(${p.id})">
        ${p.badge ? `<span class="product-badge">${p.badge}</span>` : ""}
        <div class="product-image-container">
            <img src="${p.image}" alt="${p.title}" class="product-image" onerror="this.src='logo.png'">
        </div>
        <div class="product-info">
            <span class="product-category">${getCategoryName(p.category)}</span>
            <h3 class="product-title">${p.title}</h3>
            <p class="product-desc">${p.desc}</p>
            <div class="product-footer">
                <span class="product-price">${p.price.toFixed(2)} ج.م.</span>
                <button class="btn btn-primary btn-sm" onclick="event.stopPropagation();quickAddToCart(${p.id})">
                    <i data-lucide="shopping-cart"></i> أضف للسلة
                </button>
            </div>
            ${ownerBtns}
        </div>
    </div>`;
}

/* ============================================================
   تفاصيل المنتج
   ============================================================ */
function renderProductDetail(productId) {
    const p = PRODUCTS.find(x => x.id === productId);
    if (!p) return;
    selectedProduct = p;
    detailQuantity  = 1;

    document.getElementById("detail-main-image").src       = p.image;
    document.getElementById("detail-title").textContent    = p.title;
    document.getElementById("detail-category").textContent = getCategoryName(p.category);
    document.getElementById("detail-price").textContent    = `${p.price.toFixed(2)} ج.م.`;
    document.getElementById("detail-desc").textContent     = p.desc;
    document.getElementById("detail-qty-val").textContent  = "1";

    const thumbs = document.getElementById("detail-thumbnails");
    if (thumbs) {
        thumbs.innerHTML = (p.images || [p.image]).map((img, i) => `
            <img src="${img}" alt="صورة ${i+1}" class="thumb ${i===0 ? "active" : ""}"
                 onclick="switchMainImage('${img}', this)" onerror="this.src='logo.png'">`).join("");
    }

    const benfEl = document.getElementById("detail-benefits");
    if (benfEl) benfEl.innerHTML = (p.benefits || []).map(b => `<li>${b}</li>`).join("");

    const usageEl = document.getElementById("detail-usage");
    if (usageEl) usageEl.textContent = p.usage || "";

    navigateTo("product-detail");
}

function switchMainImage(src, el) {
    document.getElementById("detail-main-image").src = src;
    document.querySelectorAll(".thumb").forEach(t => t.classList.remove("active"));
    el.classList.add("active");
}

function adjustDetailQuantity(delta) {
    detailQuantity = Math.max(1, detailQuantity + delta);
    document.getElementById("detail-qty-val").textContent = detailQuantity;
}

function addProductFromDetailsToCart() {
    if (!selectedProduct) return;
    addToCart(selectedProduct, detailQuantity);
    showToast(`✅ تمت إضافة ${detailQuantity} من "${selectedProduct.title}" للسلة`);
}

/* ============================================================
   سلة المشتريات
   ============================================================ */
function quickAddToCart(productId) {
    const p = PRODUCTS.find(x => x.id === productId);
    if (p) { addToCart(p, 1); showToast(`✅ تمت إضافة "${p.title}" للسلة`); }
}

function addToCart(product, qty = 1) {
    const ex = cart.find(i => i.product.id === product.id);
    if (ex) ex.quantity += qty;
    else    cart.push({ product, quantity: qty });
    saveSession();
    updateCartCount();
    renderCartItems();
}

function updateCartCount() {
    const total = cart.reduce((s, i) => s + i.quantity, 0);
    const badge = document.getElementById("cart-badge");
    if (badge) {
        badge.textContent   = total;
        badge.style.display = total > 0 ? "flex" : "none";
    }
}

function renderCartItems() {
    const container = document.getElementById("cart-items-container");
    if (!container) return;

    if (cart.length === 0) {
        container.innerHTML = `
            <div class="cart-empty">
                <i data-lucide="shopping-bag"></i>
                <p>سلتك فارغة حالياً</p>
                <button class="btn btn-primary" onclick="toggleCart();navigateTo('products')">تسوق الآن</button>
            </div>`;
        lucide.createIcons();
        updateCartTotals();
        return;
    }

    container.innerHTML = cart.map((item, idx) => `
        <div class="cart-item">
            <img src="${item.product.image}" alt="${item.product.title}" onerror="this.src='logo.png'">
            <div class="cart-item-info">
                <p class="cart-item-title">${item.product.title}</p>
                <p class="cart-item-price">${item.product.price.toFixed(2)} ج.م.</p>
            </div>
            <div class="quantity-controller">
                <button class="qty-btn" onclick="changeCartItemQty(${idx},-1)"><i data-lucide="minus"></i></button>
                <span class="qty-val">${item.quantity}</span>
                <button class="qty-btn" onclick="changeCartItemQty(${idx},1)"><i data-lucide="plus"></i></button>
            </div>
            <button class="cart-item-remove" onclick="removeCartItem(${idx})"><i data-lucide="x"></i></button>
        </div>`).join("");

    updateCartTotals();
    lucide.createIcons();
}

function changeCartItemQty(idx, delta) {
    cart[idx].quantity = Math.max(1, cart[idx].quantity + delta);
    saveSession(); updateCartCount(); renderCartItems();
}

function removeCartItem(idx) {
    cart.splice(idx, 1);
    saveSession(); updateCartCount(); renderCartItems();
}

function updateCartTotals() {
    const sub = cart.reduce((s, i) => s + i.product.price * i.quantity, 0);
    const subEl = document.getElementById("cart-subtotal");
    const totEl = document.getElementById("cart-total");
    if (subEl) subEl.textContent = `${sub.toFixed(2)} ج.م.`;
    if (totEl) totEl.textContent = `${(sub + SHIPPING_COST).toFixed(2)} ج.م.`;
}

function toggleCart() {
    const drawer  = document.getElementById("cart-drawer");
    const overlay = document.getElementById("cart-overlay");
    if (!drawer) return;
    const isOpen = !drawer.classList.contains("open");
    drawer.classList.toggle("open", isOpen);
    overlay?.classList.toggle("open", isOpen);
    if (isOpen) renderCartItems();
}

function proceedToCheckout() {
    if (cart.length === 0) { showToast("سلتك فارغة!"); return; }
    toggleCart();
    navigateTo("checkout");
}

/* ============================================================
   إتمام الطلب
   ============================================================ */
function renderCheckoutSummary() {
    const container = document.getElementById("checkout-summary-items");
    if (!container) return;
    const sub = cart.reduce((s, i) => s + i.product.price * i.quantity, 0);
    container.innerHTML = cart.map(i => `
        <div class="summary-item">
            <span>${i.product.title} × ${i.quantity}</span>
            <span>${(i.product.price * i.quantity).toFixed(2)} ج.م.</span>
        </div>`).join("");
    const s = document.getElementById("checkout-subtotal");
    const t = document.getElementById("checkout-total");
    if (s) s.textContent = `${sub.toFixed(2)} ج.م.`;
    if (t) t.textContent = `${(sub + SHIPPING_COST).toFixed(2)} ج.م.`;
}

async function handlePlaceOrder(event) {
    event.preventDefault();

    const orderId  = "EEL-" + Math.floor(10000 + Math.random() * 90000);
    const sub      = cart.reduce((s, i) => s + i.product.price * i.quantity, 0);

    currentOrder = {
        orderId,
        date:          formatDate(new Date()),
        customerName:  document.getElementById("shipping-name").value.trim(),
        customerPhone: document.getElementById("shipping-phone").value.trim(),
        city:          document.getElementById("shipping-city").value.trim(),
        address:       document.getElementById("shipping-address").value.trim(),
        notes:         document.getElementById("shipping-notes").value.trim(),
        items:         [...cart],
        subtotal:      sub,
        shipping:      SHIPPING_COST,
        total:         sub + SHIPPING_COST,
        status:        "pending",
        timestamp:     Date.now()
    };

    dbOrdersList.push(currentOrder);
    await firebasePut("store/orders", dbOrdersList);

    cart = [];
    saveSession();
    updateCartCount();
    renderInvoice(currentOrder);
    navigateTo("receipt");
    showToast("🚀 تم إرسال طلبك! سيراجعه المشرف قريباً.");
}

/* ============================================================
   الفاتورة
   ============================================================ */
function renderInvoice(order) {
    const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };

    set("receipt-id",      `#${order.orderId}`);
    set("receipt-date",    order.date);
    set("receipt-name",    order.customerName);
    set("receipt-phone",   order.customerPhone);
    set("receipt-city",    order.city);
    set("receipt-address", order.address);
    set("barcode-text",    `EELAF-ORDER-${order.orderId}`);

    // شارة الحالة
    const badge = document.getElementById("invoice-status");
    if (badge) {
        badge.className   = `invoice-status-badge ${order.status}`;
        badge.textContent = getStatusText(order.status);
    }

    // زر الإرجاع
    const retBtn = document.getElementById("btn-return-request");
    if (retBtn) {
        if (order.status === "approved") {
            retBtn.classList.remove("hidden");
            retBtn.disabled     = false;
            retBtn.textContent  = "↩ تقديم طلب إرجاع المنتجات";
        } else if (order.status === "return_pending") {
            retBtn.classList.remove("hidden");
            retBtn.disabled    = true;
            retBtn.textContent = "طلب الإرجاع قيد المراجعة ⏳";
        } else if (order.status === "returned") {
            retBtn.classList.remove("hidden");
            retBtn.disabled    = true;
            retBtn.textContent = "تم الإرجاع بنجاح ✅";
        } else {
            retBtn.classList.add("hidden");
        }
    }

    // جدول المنتجات
    const tbody = document.getElementById("receipt-table-body");
    if (tbody) {
        tbody.innerHTML = order.items.map(item => `
            <tr>
                <td><strong>${item.product.title}</strong></td>
                <td class="text-center">${item.product.price.toFixed(2)} ج.م.</td>
                <td class="text-center">${item.quantity}</td>
                <td class="text-left"><strong>${(item.product.price * item.quantity).toFixed(2)} ج.م.</strong></td>
            </tr>`).join("");
    }

    set("receipt-subtotal", `${order.subtotal.toFixed(2)} ج.م.`);
    set("receipt-shipping", `${order.shipping.toFixed(2)} ج.م.`);
    set("receipt-total",    `${order.total.toFixed(2)} ج.م.`);
    lucide.createIcons();
}

async function handleReturnRequestClick() {
    if (!currentOrder) return;
    if (!confirm(`تقديم طلب إرجاع للطلب #${currentOrder.orderId}؟`)) return;

    currentOrder.status = "return_pending";
    const idx = dbOrdersList.findIndex(o => o.orderId === currentOrder.orderId);
    if (idx > -1) {
        dbOrdersList[idx].status = "return_pending";
        await firebasePut("store/orders", dbOrdersList);
        renderInvoice(currentOrder);
        showToast("تم إرسال طلب الإرجاع للمشرف ⏳");
    }
}

function downloadInvoice() {
    const card = document.getElementById("invoice-card");
    if (!card || typeof html2canvas === "undefined") {
        showToast("تعذر تحميل الفاتورة."); return;
    }
    showToast("جاري تحضير الفاتورة...");
    html2canvas(card, { scale: 2, useCORS: true }).then(canvas => {
        const a = document.createElement("a");
        a.download = `فاتورة-${currentOrder?.orderId || "eelaf"}.png`;
        a.href = canvas.toDataURL("image/png");
        a.click();
        showToast("✅ تم تحميل الفاتورة!");
    });
}

function sendToWhatsApp() {
    if (!currentOrder) return;
    const msg = `السلام عليكم،\nطلبي رقم: #${currentOrder.orderId}\nالاسم: ${currentOrder.customerName}\nالمدينة: ${currentOrder.city}\nالمبلغ: ${currentOrder.total.toFixed(2)} ج.م.\nأرجو التأكيد، شكراً.`;
    window.open(`https://wa.me/201060091916?text=${encodeURIComponent(msg)}`, "_blank");
}

/* ============================================================
   المصادقة — تسجيل الدخول
   ============================================================ */
function openAuthModal() {
    if (currentUser) {
        if (confirm("هل تريد تسجيل الخروج؟")) handleLogout();
        return;
    }
    showAuthStep("phone");
    document.getElementById("auth-modal")?.classList.remove("hidden");
}

function closeAuthModal() {
    document.getElementById("auth-modal")?.classList.add("hidden");
    clearOtpTimer();
    clearOtpInputs();
}

function closeAuthModalOnOverlay(e) {
    if (e.target.id === "auth-modal") closeAuthModal();
}

// إظهار خطوة المصادقة + إلغاء OTP عند الرجوع
function showAuthStep(step) {
    document.querySelectorAll(".auth-step").forEach(s => s.classList.add("hidden"));
    document.getElementById(`auth-step-${step}`)?.classList.remove("hidden");
    if (step === "phone") {
        clearOtpTimer();
        clearOtpInputs();
    }
}

function handleCountryChange() {
    const sel = document.getElementById("auth-country");
    const opt = sel.options[sel.selectedIndex];
    document.getElementById("country-prefix").textContent = opt.dataset.code;
    document.getElementById("auth-phone").placeholder     = opt.dataset.placeholder;
    selectedCountry = sel.value;
}

function handleSendOTP(event) {
    event.preventDefault();
    const phone = document.getElementById("auth-phone").value.trim();
    if (!phone) { showToast("يرجى إدخال رقم الهاتف"); return; }

    const fullPhone = document.getElementById("country-prefix").textContent + phone;

    // التحقق من المسؤول
    const normalizedInput = phone.replace(/\D/g, "").replace(/^0+/, "");
    const ownerMatch = dbOwners.find(o => {
        const n = o.phone.replace(/\D/g, "").replace(/^0+/, "");
        return n.endsWith(normalizedInput) || normalizedInput.endsWith(n);
    });

    if (ownerMatch) {
        tempOwnerPhone = ownerMatch.phone;
        showAuthStep("password");
        return;
    }

    // OTP للعملاء
    otpCode = Math.floor(1000 + Math.random() * 9000).toString();
    console.log(`%c[OTP] رمز التحقق: ${otpCode}`, "color:#174c34;font-weight:bold;font-size:16px");

    document.getElementById("display-auth-phone").textContent = fullPhone;
    showAuthStep("otp");
    startOtpTimer();
    showToast(`📱 رمز OTP (للتطوير): ${otpCode}`);
}

function handleVerifyOTP(event) {
    event.preventDefault();
    const digits  = document.querySelectorAll(".otp-digit");
    const entered = Array.from(digits).map(d => d.value).join("");

    if (entered === otpCode) {
        const phone = document.getElementById("auth-phone").value.trim();
        currentUser = { phone, role: "customer" };
        saveSession();
        updateUserButtonState(true);
        closeAuthModal();
        showToast("✅ تم تسجيل الدخول بنجاح!");
    } else {
        showToast("❌ رمز التحقق غير صحيح.");
        clearOtpInputs();
    }
}

function handleVerifyOwnerPassword(event) {
    event.preventDefault();
    const pass  = document.getElementById("auth-password").value.trim();
    const owner = dbOwners.find(o => o.phone === tempOwnerPhone);

    if (owner && owner.password === pass) {
        currentUser = { phone: owner.phone, role: "owner" };
        saveSession();
        updateUserButtonState(true);
        closeAuthModal();
        showToast("🎉 أهلاً بك يا مسؤول!");
        navigateTo("owner-panel");
    } else {
        showToast("❌ كلمة المرور غير صحيحة.");
    }
    document.getElementById("auth-password").value = "";
}

function handleLogout() {
    currentUser = null;
    saveSession();
    updateUserButtonState(false);
    document.getElementById("nav-owner")?.classList.add("hidden");
    if (currentView === "owner-panel") navigateTo("home");
    showToast("تم تسجيل الخروج.");
}

function handleResendOTP() {
    otpCode = Math.floor(1000 + Math.random() * 9000).toString();
    console.log(`%c[OTP] رمز جديد: ${otpCode}`, "color:#174c34;font-weight:bold;font-size:16px");
    clearOtpInputs();
    startOtpTimer();
    showToast(`📱 رمز جديد (للتطوير): ${otpCode}`);
}

function startOtpTimer() {
    clearOtpTimer();
    let s = 59;
    const timerEl  = document.getElementById("otp-timer");
    const resendBtn = document.getElementById("resend-btn");
    if (resendBtn) resendBtn.disabled = true;
    otpTimerInterval = setInterval(() => {
        if (timerEl) timerEl.textContent = s;
        if (s <= 0) {
            clearOtpTimer();
            if (resendBtn) { resendBtn.disabled = false; resendBtn.innerHTML = "إعادة إرسال"; }
        }
        s--;
    }, 1000);
}

function clearOtpTimer() {
    if (otpTimerInterval) { clearInterval(otpTimerInterval); otpTimerInterval = null; }
}

function clearOtpInputs() {
    document.querySelectorAll(".otp-digit").forEach(d => d.value = "");
    document.querySelector(".otp-digit")?.focus();
}

function initOtpInputFocus() {
    document.querySelectorAll(".otp-digit").forEach((input, idx, all) => {
        input.addEventListener("input", e => {
            if (e.target.value && idx < all.length - 1) all[idx + 1].focus();
        });
        input.addEventListener("keydown", e => {
            if (e.key === "Backspace" && !e.target.value && idx > 0) all[idx - 1].focus();
        });
    });
}

/* ============================================================
   لوحة تحكم المسؤول
   ============================================================ */
function switchOwnerTab(tabId) {
    document.querySelectorAll(".owner-tab-content").forEach(c => c.classList.add("hidden"));
    document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
    document.getElementById(`owner-${tabId}-mgmt`)?.classList.remove("hidden");
    document.getElementById(`tab-btn-${tabId}`)?.classList.add("active");
    if (tabId === "orders")   renderOwnerOrdersTable();
    if (tabId === "products") renderOwnerProductsTable();
}

function renderOwnerProductsTable() {
    const tbody = document.getElementById("owner-products-tbody");
    if (!tbody) return;
    tbody.innerHTML = PRODUCTS.map(p => `
        <tr>
            <td><img src="${p.image}" style="width:50px;height:50px;object-fit:cover;border-radius:8px;" onerror="this.src='logo.png'"></td>
            <td><strong>${p.title}</strong></td>
            <td>${getCategoryName(p.category)}</td>
            <td><strong>${p.price.toFixed(2)} ج.م.</strong></td>
            <td>
                <div class="actions-cell">
                    <button class="btn-action-edit" onclick="openProductModal('edit',${p.id})">
                        <i data-lucide="edit-2"></i> تعديل
                    </button>
                    <button class="btn-action-delete" onclick="deleteProduct(${p.id})">
                        <i data-lucide="trash-2"></i> حذف
                    </button>
                </div>
            </td>
        </tr>`).join("");
    lucide.createIcons();
}

function renderOwnerOrdersTable() {
    const tbody    = document.getElementById("owner-orders-tbody");
    const statusEl = document.getElementById("owner-orders-status-text");
    if (!tbody) return;

    if (dbOrdersList.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;padding:2rem;color:#6b7280;">لا توجد طلبات بعد.</td></tr>`;
        return;
    }

    tbody.innerHTML = [...dbOrdersList].reverse().map(o => {
        const items = o.items.map(i => `• ${i.product.title} ×${i.quantity}`).join("<br>");
        let actions = "";
        if (o.status === "pending") {
            actions = `
                <button class="btn-action-edit" style="background:rgba(23,76,52,.1);color:var(--primary-color);" onclick="approveOrder('${o.orderId}')">✔ قبول</button>
                <button class="btn-action-delete" onclick="rejectOrder('${o.orderId}')">✘ رفض</button>`;
        } else if (o.status === "return_pending") {
            actions = `
                <button class="btn-action-edit" style="background:rgba(37,99,235,.1);color:#2563eb;" onclick="approveReturn('${o.orderId}')">↩ قبول الإرجاع</button>
                <button class="btn-action-delete" onclick="rejectReturn('${o.orderId}')">✘ رفض</button>`;
        } else {
            actions = `<span style="color:#6b7280;font-size:.85rem;">مكتمل ✔</span>`;
        }
        return `
        <tr>
            <td><strong>#${o.orderId}</strong></td>
            <td style="font-size:.85rem">${o.date}</td>
            <td><strong>${o.customerName}</strong><br><small>${o.customerPhone}</small></td>
            <td>${o.city}<br><small>${o.address}</small>${o.notes ? `<br><small style="color:#d97706">📝 ${o.notes}</small>` : ""}</td>
            <td style="font-size:.85rem">${items}</td>
            <td><strong>${o.total.toFixed(2)} ج.م.</strong></td>
            <td><span class="invoice-status-badge ${o.status}">${getStatusText(o.status)}</span></td>
            <td><div class="actions-cell" style="flex-direction:column;gap:6px">${actions}</div></td>
        </tr>`;
    }).join("");

    lucide.createIcons();

    if (statusEl) {
        const pend = dbOrdersList.filter(o => o.status === "pending" || o.status === "return_pending").length;
        statusEl.textContent = `الإجمالي: ${dbOrdersList.length} | معلق: ${pend}`;
    }
}

function updateOwnerNotificationCount() {
    const badge = document.getElementById("owner-orders-badge");
    if (!badge) return;
    const count = dbOrdersList.filter(o => o.status === "pending" || o.status === "return_pending").length;
    badge.textContent = count;
    badge.classList.toggle("hidden", count === 0);
}

async function approveOrder(orderId) {
    const o = dbOrdersList.find(x => x.orderId === orderId);
    if (!o) return;
    o.status = "approved";
    await firebasePut("store/orders", dbOrdersList);
    renderOwnerOrdersTable(); updateOwnerNotificationCount();
    showToast(`✅ تم قبول الطلب #${orderId} وإرساله للشحن!`);
}

async function rejectOrder(orderId) {
    if (!confirm(`رفض الطلب #${orderId}؟`)) return;
    const o = dbOrdersList.find(x => x.orderId === orderId);
    if (!o) return;
    o.status = "rejected";
    await firebasePut("store/orders", dbOrdersList);
    renderOwnerOrdersTable(); updateOwnerNotificationCount();
    showToast(`تم رفض الطلب #${orderId}.`);
}

async function approveReturn(orderId) {
    const o = dbOrdersList.find(x => x.orderId === orderId);
    if (!o) return;
    o.status = "returned";
    await firebasePut("store/orders", dbOrdersList);
    renderOwnerOrdersTable(); updateOwnerNotificationCount();
    showToast(`✅ تم قبول إرجاع الطلب #${orderId}.`);
}

async function rejectReturn(orderId) {
    if (!confirm(`رفض طلب الإرجاع #${orderId}؟`)) return;
    const o = dbOrdersList.find(x => x.orderId === orderId);
    if (!o) return;
    o.status = "return_rejected";
    await firebasePut("store/orders", dbOrdersList);
    renderOwnerOrdersTable(); updateOwnerNotificationCount();
    showToast(`تم رفض إرجاع الطلب #${orderId}.`);
}

/* ============================================================
   إدارة المنتجات (المسؤول)
   ============================================================ */
function openProductModal(mode, productId = null) {
    document.getElementById("product-form")?.reset();
    const idInput = document.getElementById("edit-product-id");
    if (idInput) idInput.value = "";
    const title = document.getElementById("product-modal-title");
    if (title) title.textContent = mode === "add" ? "إضافة منتج جديد" : "تعديل المنتج";

    if (mode === "edit" && productId) {
        const p = PRODUCTS.find(x => x.id === productId);
        if (p) {
            document.getElementById("edit-product-id").value = p.id;
            document.getElementById("prod-title").value      = p.title;
            document.getElementById("prod-price").value      = p.price;
            document.getElementById("prod-category").value   = p.category;
            document.getElementById("prod-badge").value      = p.badge || "";
            document.getElementById("prod-desc").value       = p.desc;
            document.getElementById("prod-image").value      = p.image;
            document.getElementById("prod-images").value     = (p.images || []).join(", ");
            document.getElementById("prod-benefits").value   = (p.benefits || []).join("\n");
            document.getElementById("prod-usage").value      = p.usage || "";
        }
    }

    document.getElementById("product-modal")?.classList.remove("hidden");
    lucide.createIcons();
}

function closeProductModal() { document.getElementById("product-modal")?.classList.add("hidden"); }
function closeProductModalOnOverlay(e) { if (e.target.id === "product-modal") closeProductModal(); }

async function handleSaveProduct(event) {
    event.preventDefault();
    const idVal    = document.getElementById("edit-product-id").value;
    const title    = document.getElementById("prod-title").value.trim();
    const price    = parseFloat(document.getElementById("prod-price").value);
    const category = document.getElementById("prod-category").value;
    const badge    = document.getElementById("prod-badge").value.trim();
    const desc     = document.getElementById("prod-desc").value.trim();
    const image    = document.getElementById("prod-image").value.trim();
    const imagesRaw= document.getElementById("prod-images").value.trim();
    const images   = [image, ...imagesRaw.split(",").map(x=>x.trim()).filter(x=>x)];
    const benefits = document.getElementById("prod-benefits").value.split("\n").map(x=>x.trim()).filter(x=>x);
    const usage    = document.getElementById("prod-usage").value.trim();

    if (idVal) {
        const idx = PRODUCTS.findIndex(p => p.id === parseInt(idVal));
        if (idx > -1) PRODUCTS[idx] = { id: parseInt(idVal), title, price, category, badge: badge||undefined, desc, image, images, benefits, usage };
        showToast("✅ تم تعديل المنتج.");
    } else {
        const newId = PRODUCTS.length > 0 ? Math.max(...PRODUCTS.map(p => p.id)) + 1 : 1;
        PRODUCTS.push({ id: newId, title, price, category, badge: badge||undefined, desc, image, images, benefits, usage });
        showToast("✅ تم إضافة المنتج.");
    }

    await firebasePut("store/products", PRODUCTS);
    closeProductModal();
    renderProducts(currentFilter);
    renderOwnerProductsTable();
}

async function deleteProduct(productId) {
    const p = PRODUCTS.find(x => x.id === productId);
    if (!p || !confirm(`حذف "${p.title}" نهائياً؟`)) return;
    PRODUCTS = PRODUCTS.filter(x => x.id !== productId);
    await firebasePut("store/products", PRODUCTS);
    renderProducts(currentFilter);
    renderOwnerProductsTable();
    if (selectedProduct?.id === productId) navigateTo("products");
    showToast(`تم حذف "${p.title}".`);
}

/* ============================================================
   إعدادات المسؤول
   ============================================================ */
async function handleOwnerChangePassword(event) {
    event.preventDefault();
    const newPass = document.getElementById("owner-new-pass").value.trim();
    if (!newPass || newPass.length < 6) { showToast("كلمة المرور أقل من 6 أحرف."); return; }
    const idx = dbOwners.findIndex(o => o.phone === currentUser.phone);
    if (idx > -1) {
        dbOwners[idx].password = newPass;
        await firebasePut("store/owners", dbOwners);
        document.getElementById("owner-new-pass").value = "";
        showToast("✅ تم تغيير كلمة المرور بنجاح.");
    }
}

async function handleAddNewOwner(event) {
    event.preventDefault();
    const phone = document.getElementById("new-owner-phone").value.trim().replace(/\s/g, "");
    const pass  = document.getElementById("new-owner-pass").value.trim();
    if (!phone || !pass) { showToast("يرجى إدخال جميع الحقول."); return; }
    if (dbOwners.some(o => o.phone === phone)) { showToast("هذا الرقم مسجل مسبقاً."); return; }
    dbOwners.push({ phone, password: pass });
    await firebasePut("store/owners", dbOwners);
    document.getElementById("new-owner-phone").value = "";
    document.getElementById("new-owner-pass").value  = "";
    showToast(`✅ تم إضافة المسؤول (${phone}) بنجاح.`);
}

/* ============================================================
   الوضع الداكن
   ============================================================ */
function initDarkMode() {
    isDarkMode = localStorage.getItem("eelaf_theme") === "dark";
    applyDarkMode(false);
}

function toggleDarkMode() {
    isDarkMode = !isDarkMode;
    localStorage.setItem("eelaf_theme", isDarkMode ? "dark" : "light");
    applyDarkMode(true);
}

function applyDarkMode(notify = false) {
    document.body.classList.toggle("dark-mode", isDarkMode);
    const icon = document.getElementById("theme-toggle-icon");
    if (icon) icon.setAttribute("data-lucide", isDarkMode ? "sun" : "moon");
    lucide.createIcons();
    if (notify) showToast(isDarkMode ? "تم تفعيل الوضع الداكن 🌙" : "تم تفعيل الوضع المضيء ☀️");
}

/* ============================================================
   مساعدات عامة
   ============================================================ */
function updateUserButtonState(loggedIn) {
    const text = document.getElementById("user-btn-text");
    const nav  = document.getElementById("nav-owner");
    if (loggedIn && currentUser) {
        if (text) text.textContent = currentUser.role === "owner" ? "المسؤول 👑" : currentUser.phone;
        if (nav)  nav.classList.toggle("hidden", currentUser.role !== "owner");
    } else {
        if (text) text.textContent = "تسجيل الدخول";
        nav?.classList.add("hidden");
    }
    renderProducts(currentFilter);
}

function getStatusText(status) {
    return ({
        pending:         "بانتظار الموافقة ⏳",
        approved:        "تم القبول والشحن 🚚",
        rejected:        "مرفوض ❌",
        return_pending:  "طلب إرجاع معلق ⏳",
        returned:        "تم الإرجاع ✅",
        return_rejected: "رُفض طلب الإرجاع ❌"
    })[status] || "—";
}

function getCategoryName(cat) {
    return ({ cosmetics: "مستحضرات تجميل", food: "منتجات غذائية", sets: "باقات وهدايا" })[cat] || cat;
}

function formatDate(d) {
    return d.toLocaleDateString("ar-EG", { year: "numeric", month: "long", day: "numeric" });
}

function showToast(msg) {
    const t = document.getElementById("toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.remove("hidden");
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.add("hidden"), 4000);
}

function loadSession() {
    try {
        const s = localStorage.getItem("eelaf_session");
        if (s) { const d = JSON.parse(s); cart = d.cart || []; currentUser = d.currentUser || null; }
    } catch { cart = []; currentUser = null; }
    updateUserButtonState(!!currentUser);
}

function saveSession() {
    localStorage.setItem("eelaf_session", JSON.stringify({ cart, currentUser }));
}

// دعم الاستدعاء القديم من بعض أجزاء HTML
function updateDbStatusBadge(ok, text) { updateDbBadge(ok ? "connected" : "offline"); }