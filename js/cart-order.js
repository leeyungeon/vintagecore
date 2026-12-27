import {
  supabase,
  store,
  safeConsoleError,
  getEffectiveUserProfile,
  loadUserProfileFromSupabase,
  syncProfileToSupabase,
  fetchCustomsIdMapByUserIds
} from "./supabase-client.js";
import {
  escapeHtml,
  sanitizeUrl,
  parseImageList,
  resolveBrand,
  getSafeVariants,
  loadProducts,
  renderProducts
} from "./catalog.js";

let pdpQty = 1;
let pdpImages = [];
let pdpImgIndex = 0;

export function loadSafeCart() {
  try {
    const raw = JSON.parse(localStorage.getItem("vc_cart") || "[]");
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((item) => item && typeof item === "object")
      .slice(0, 50)
      .map((item) => ({
        id: item.id,
        name: String(item.name ?? "").slice(0, 120),
        price: Math.max(0, Number(item.price || 0)),
        size: String(item.size ?? "FREE").slice(0, 30),
        qty: Math.max(1, parseInt(item.qty ?? 1, 10) || 1),
        img: sanitizeUrl(item.img)
      }));
  } catch (e) {
    return [];
  }
}

export function getTotalCartAmount() {
  return store.cart.reduce(
    (sum, item) => sum + Number(item.price || 0) * Math.max(1, Number(item.qty || 1)),
    0
  );
}

export function getCartItemCount() {
  return store.cart.reduce((sum, item) => sum + Math.max(1, Number(item.qty || 1)), 0);
}

export function getCartSubtotal() {
  return getTotalCartAmount();
}

export function syncOpenSizeModal() {
  const pdpSec = document.getElementById("productDetail");
  const pdpOptionsEl = document.getElementById("pdpSizeOptions");
  const pdpSizeLabel = document.getElementById("pdpSelectedSizeLabel");
  const pdpAddBtn = document.getElementById("pdpAddToCartBtn");
  const pdpBuyBtn = document.getElementById("pdpBuyNowBtn");

  const updatedGrp = store.groupedProducts.find((g) => g.groupKey === store.activeGroupKey);
  const variants = getSafeVariants(updatedGrp);
  const prevSelectedId = store.selectedSizeOption?.id ?? null;

  if ((pdpSec && pdpOptionsEl && pdpSec.classList.contains("active")) || store.activeGroupKey) {
    let nextSel = null;
    if (pdpOptionsEl) {
      pdpOptionsEl.innerHTML = variants
        .map((variant, vIdx) => {
          const isStillSelected = !variant.is_sold_out && variant.id === prevSelectedId;
          if (isStillSelected) nextSel = variant;
          const safeSize = String(variant.size || "FREE");
          return `<button type="button" class="pdp-size-btn ${variant.is_sold_out ? "sold-out" : ""} ${isStillSelected ? "selected" : ""}" data-vidx="${vIdx}" ${variant.is_sold_out ? "disabled" : ""}>${escapeHtml(safeSize)}</button>`;
        })
        .join("");
    }
    store.selectedSizeOption = nextSel;
    const hasAvailable = variants.some((v) => !v.is_sold_out);
    if (pdpSizeLabel) {
      pdpSizeLabel.innerText = store.selectedSizeOption
        ? store.selectedSizeOption.size
        : hasAvailable
          ? "선택하세요"
          : "매진";
    }
    if (pdpAddBtn) {
      pdpAddBtn.disabled = !store.selectedSizeOption;
      pdpAddBtn.innerText = store.selectedSizeOption
        ? "장바구니 담기"
        : hasAvailable
          ? "사이즈를 선택해 주세요"
          : "매진";
    }
    if (pdpBuyBtn) {
      pdpBuyBtn.disabled = !store.selectedSizeOption;
      pdpBuyBtn.innerText = "지금 구매";
    }
  }

  const overlay = document.getElementById("sizeModalOverlay");
  const optionsEl = document.getElementById("sizeOptions");
  const confirmBtn = document.getElementById("confirmSizeAddBtn");
  if (!overlay || !optionsEl || !confirmBtn || overlay.classList.contains("hidden")) return;

  optionsEl.innerHTML = variants
    .map((variant, vIdx) => {
      const isStillSelected = !variant.is_sold_out && variant.id === prevSelectedId;
      if (isStillSelected) store.selectedSizeOption = variant;
      const safeSize = String(variant.size || "FREE");
      return `<button type="button" class="size-btn ${variant.is_sold_out ? "sold-out" : ""} ${isStillSelected ? "selected" : ""}" data-vidx="${vIdx}" ${variant.is_sold_out ? "disabled" : ""}>${variant.is_sold_out ? `${escapeHtml(safeSize)} (품절)` : escapeHtml(safeSize)}</button>`;
    })
    .join("");

  const hasAvailable = variants.some((v) => !v.is_sold_out);
  if (store.selectedSizeOption) {
    confirmBtn.disabled = false;
    confirmBtn.innerText = `${store.selectedSizeOption.size} 사이즈 장바구니 담기`;
  } else {
    confirmBtn.disabled = true;
    confirmBtn.innerText = hasAvailable ? "사이즈를 선택해 주세요" : "선택 가능한 사이즈가 없습니다";
  }
}

export function updatePdpGalleryUI() {
  const mainWrap = document.getElementById("pdpMainImgWrap");
  const thumbsWrap = document.getElementById("pdpThumbs");
  const grp = store.groupedProducts.find((g) => g.groupKey === store.activeGroupKey);
  const safeName = escapeHtml(grp?.name || "상품");
  const safeImg = sanitizeUrl(pdpImages[pdpImgIndex] || "");
  if (mainWrap) {
    mainWrap.innerHTML = safeImg
      ? `<img src="${escapeHtml(safeImg)}" alt="${safeName}" decoding="async">`
      : "VINTAGECORE";
  }
  if (thumbsWrap) {
    thumbsWrap.innerHTML = pdpImages
      .map((imgUrl, idx) => {
        const sUrl = sanitizeUrl(imgUrl);
        return `<button type="button" class="pdp-thumb-btn ${idx === pdpImgIndex ? "active" : ""}" data-pdp-img-idx="${idx}" aria-label="상품 이미지 ${idx + 1}">${sUrl ? `<img src="${escapeHtml(sUrl)}" alt="${safeName} ${idx + 1}" decoding="async">` : "<span>IMG</span>"}</button>`;
      })
      .join("");
  }
}

export function stepPdpGallery(delta) {
  if (pdpImages.length <= 1) return;
  pdpImgIndex = (pdpImgIndex + delta + pdpImages.length) % pdpImages.length;
  updatePdpGalleryUI();
}

export function setPdpGalleryIndex(idx) {
  pdpImgIndex = Number(idx || 0);
  updatePdpGalleryUI();
}

export function stepPdpQty(delta) {
  pdpQty = Math.max(1, Math.min(99, pdpQty + delta));
  const el = document.getElementById("pdpQtyVal");
  if (el) el.innerText = String(pdpQty);
}

function renderPdpRelated(currentGrp) {
  const relatedEl = document.getElementById("pdpRelatedList");
  if (!relatedEl) return;
  const candidates = store.groupedProducts.filter((g) => g.groupKey !== currentGrp?.groupKey);
  const sameBrand = candidates.filter((g) => resolveBrand(g) === resolveBrand(currentGrp));
  const others = candidates.filter((g) => resolveBrand(g) !== resolveBrand(currentGrp));
  const picks = [...sameBrand, ...others].slice(0, 4);
  relatedEl.innerHTML = picks
    .map((grp) => {
      const idx = store.groupedProducts.indexOf(grp);
      const allSoldOut = getSafeVariants(grp).every((v) => v.is_sold_out);
      const safeImg = sanitizeUrl(grp.img);
      const safeName = escapeHtml(grp.name);
      return `
        <div class="product-card" role="button" tabindex="0" data-group-idx="${idx}">
          <div class="product-img">${safeImg ? `<img src="${escapeHtml(safeImg)}" alt="${safeName}" loading="lazy" decoding="async">` : "VINTAGECORE"}</div>
          <h3>${safeName}</h3>
          <p class="product-price">₩${Number(grp.price).toLocaleString()}</p>
          ${allSoldOut ? '<p class="product-soldout-label">매진</p>' : ""}
        </div>
      `;
    })
    .join("");
}

export function renderPdpView(grp) {
  if (!grp) return;
  document.getElementById("pdpBrand").innerText = grp.brand || "VINTAGECORE";
  document.getElementById("pdpTitle").innerText = grp.name || "상품명";
  document.getElementById("pdpPrice").innerText = `₩${Number(grp.price || 0).toLocaleString()}`;
  document.getElementById("pdpCode").innerText = `VC-${String(grp.variants?.[0]?.id || "001").padStart(4, "0")}`;
  document.getElementById("pdpMetaBrand").innerText = grp.brand || "-";
  document.getElementById("pdpQtyVal").innerText = String(pdpQty);
  pdpImages =
    Array.isArray(grp.images) && grp.images.length > 0
      ? grp.images
      : grp.img
        ? parseImageList(grp.img)
        : [""];
  pdpImgIndex = 0;
  updatePdpGalleryUI();
  syncOpenSizeModal();
  renderPdpRelated(grp);
}

export async function openSizeModal(groupIndex) {
  window.closeCategoryDrawer?.();
  const grp = store.groupedProducts[groupIndex];
  if (!grp) return;
  store.activeGroupKey = grp.groupKey;
  const variants = getSafeVariants(grp);
  store.selectedSizeOption = variants.find((v) => !v.is_sold_out) || null;
  pdpQty = 1;
  renderPdpView(grp);
  const pdpSec = document.getElementById("productDetail");
  if (pdpSec) {
    pdpSec.classList.add("active");
    pdpSec.scrollTop = 0;
  }
  document.body.classList.add("pdp-open");
  loadProducts({ silent: true }, () => {
    syncOpenSizeModal();
    if (typeof window.renderAdminStockList === "function" && store.adminProfile && document.getElementById("admin")?.classList.contains("active")) {
      window.renderAdminStockList();
    }
  });
}

export function closeProductDetail() {
  document.getElementById("productDetail")?.classList.remove("active");
  document.body.classList.remove("pdp-open");
}

export function selectSizeOption(variantIndex) {
  const grp = store.groupedProducts.find((g) => g.groupKey === store.activeGroupKey);
  const variant = getSafeVariants(grp)[variantIndex];
  if (!variant || variant.is_sold_out) return;
  store.selectedSizeOption = variant;
  const sizeLabel = document.getElementById("pdpSelectedSizeLabel");
  if (sizeLabel) sizeLabel.innerText = variant.size;
  document.querySelectorAll("#pdpSizeOptions .pdp-size-btn, #sizeOptions .size-btn").forEach((btn, idx) => {
    btn.classList.toggle("selected", idx === variantIndex);
  });
  const addBtn = document.getElementById("pdpAddToCartBtn");
  const buyBtn = document.getElementById("pdpBuyNowBtn");
  if (addBtn) {
    addBtn.disabled = false;
    addBtn.innerText = "장바구니 담기";
  }
  if (buyBtn) {
    buyBtn.disabled = false;
    buyBtn.innerText = "지금 구매";
  }
  const confirmBtn = document.getElementById("confirmSizeAddBtn");
  if (confirmBtn) {
    confirmBtn.disabled = false;
    confirmBtn.innerText = `${variant.size} 사이즈 장바구니 담기`;
  }
}

export async function confirmAddSelectedSize(goCheckoutImmediately = false) {
  await loadProducts({ silent: true }, () => {
    syncOpenSizeModal();
  });
  const latestProduct = !store.usingFallbackProducts && store.selectedSizeOption
    ? store.products.find((p) => String(p.id) === String(store.selectedSizeOption.id))
    : store.selectedSizeOption;

  if (!store.selectedSizeOption || store.selectedSizeOption.is_sold_out || latestProduct?.is_sold_out) {
    syncOpenSizeModal();
    return alert("해당 사이즈는 품절되어 선택할 수 없습니다.");
  }

  const addQty = Math.max(1, Number(pdpQty || 1));
  const existingIdx = store.cart.findIndex(
    (c) => String(c.id) === String(store.selectedSizeOption.id) && String(c.size) === String(store.selectedSizeOption.size)
  );
  if (existingIdx >= 0) {
    store.cart[existingIdx].qty = Math.max(1, Number(store.cart[existingIdx].qty || 1)) + addQty;
  } else {
    store.cart.push({
      id: store.selectedSizeOption.id,
      name: store.selectedSizeOption.name,
      price: store.selectedSizeOption.price,
      size: store.selectedSizeOption.size,
      qty: addQty,
      img: store.selectedSizeOption.img
    });
  }
  localStorage.setItem("vc_cart", JSON.stringify(store.cart));
  renderCart();
  closeSizeModal();
  if (goCheckoutImmediately) await goToCheckout();
  else openCartDrawer();
}

export function closeSizeModal() {
  document.getElementById("sizeModalOverlay")?.classList.add("hidden");
}

export function handleSizeOverlayClick(event) {
  if (event.target.id === "sizeModalOverlay") closeSizeModal();
}

export function updateCartQty(index, delta) {
  if (!store.cart[index]) return;
  const nextQty = Math.max(1, Number(store.cart[index].qty || 1)) + delta;
  if (nextQty <= 0) store.cart.splice(index, 1);
  else store.cart[index].qty = nextQty;
  localStorage.setItem("vc_cart", JSON.stringify(store.cart));
  renderCart();
}

export function removeFromCart(index) {
  store.cart.splice(index, 1);
  localStorage.setItem("vc_cart", JSON.stringify(store.cart));
  renderCart();
}

document.addEventListener("click", (e) => {
  const btn = e.target?.closest?.("[data-cart-action]");
  if (!btn) return;
  const idx = Number(btn.dataset.idx);
  if (!Number.isInteger(idx) || idx < 0) return;
  const action = btn.dataset.cartAction;
  if (action === "dec") updateCartQty(idx, -1);
  else if (action === "inc") updateCartQty(idx, 1);
  else if (action === "remove") removeFromCart(idx);
});

export function openCartDrawer() {
  window.closeCategoryDrawer?.();
  renderCart();
  document.getElementById("cartDrawer")?.classList.remove("hidden");
  document.getElementById("cartDrawerBackdrop")?.classList.remove("hidden");
  document.body.classList.add("modal-open");
}

export function closeCartDrawer() {
  document.getElementById("cartDrawer")?.classList.add("hidden");
  document.getElementById("cartDrawerBackdrop")?.classList.add("hidden");
  const noticeHidden = document.getElementById("noticeOverlay")?.classList.contains("hidden");
  const sizeHidden = document.getElementById("sizeModalOverlay")?.classList.contains("hidden");
  if (noticeHidden && sizeHidden) document.body.classList.remove("modal-open");
}

export function renderCart() {
  const totalCount = getCartItemCount();
  const subtotal = getCartSubtotal();
  const formattedTotal = `₩${subtotal.toLocaleString()}`;

  const cartCountEl = document.getElementById("cartCount");
  if (cartCountEl) cartCountEl.innerText = totalCount;
  const pageCountEl = document.getElementById("cartPageCount");
  if (pageCountEl) pageCountEl.innerText = `${totalCount} 품목(들)`;
  const drawerCountEl = document.getElementById("cartDrawerCount");
  if (drawerCountEl) drawerCountEl.innerText = totalCount > 0 ? `${totalCount} 품목(들)` : "품목(들)";

  const container = document.getElementById("cartItems");
  const subtotalEl = document.getElementById("cartSubtotal");
  const totalEl = document.getElementById("cartTotal");
  const checkoutBtn = document.getElementById("cartCheckoutBtn");
  const drawerBody = document.getElementById("cartDrawerBody");
  const drawerFooter = document.getElementById("cartDrawerFooter");
  const drawerSubtotalEl = document.getElementById("cartDrawerSubtotal");
  const drawerTotalEl = document.getElementById("cartDrawerTotal");

  if (store.cart.length === 0) {
    if (container) container.innerHTML = '<div class="cart-empty-box">현재 장바구니가 비어 있습니다.</div>';
    if (subtotalEl) subtotalEl.innerText = "₩0";
    if (totalEl) totalEl.innerText = "₩0";
    if (checkoutBtn) checkoutBtn.disabled = true;
    if (drawerBody) drawerBody.innerHTML = '<div class="cart-drawer-empty">현재 장바구니가 비어 있습니다.</div>';
    if (drawerFooter) drawerFooter.style.display = "none";
    return;
  }

  if (checkoutBtn) checkoutBtn.disabled = false;

  if (container) {
    container.innerHTML = store.cart
      .map((item, idx) => {
        const qty = Math.max(1, Number(item.qty || 1));
        const unitPrice = Number(item.price || 0);
        const safeImg = sanitizeUrl(item.img);
        const safeName = escapeHtml(item.name);
        return `
          <div class="cart-item">
            <div class="cart-item-thumb">${safeImg ? `<img src="${escapeHtml(safeImg)}" alt="${safeName}" decoding="async">` : "VINTAGECORE"}</div>
            <div class="cart-item-meta">
              <div class="cart-item-title">${safeName}</div>
              <div class="cart-item-sub">Size: ${escapeHtml(item.size)}</div>
              <div class="cart-item-unit-price">₩${unitPrice.toLocaleString()}</div>
            </div>
            <div class="cart-qty-control" aria-label="수량 조절">
              <button type="button" class="cart-qty-btn" data-cart-action="dec" data-idx="${idx}" aria-label="수량 감소">-</button>
              <span class="cart-qty-val">${qty}</span>
              <button type="button" class="cart-qty-btn" data-cart-action="inc" data-idx="${idx}" aria-label="수량 증가">+</button>
            </div>
            <div class="cart-item-line-total">₩${(unitPrice * qty).toLocaleString()}</div>
            <button type="button" class="cart-remove-btn" data-cart-action="remove" data-idx="${idx}" aria-label="상품 삭제">✕</button>
          </div>
        `;
      })
      .join("");
  }

  if (subtotalEl) subtotalEl.innerText = formattedTotal;
  if (totalEl) totalEl.innerText = formattedTotal;

  if (drawerBody) {
    drawerBody.innerHTML = store.cart
      .map((item, idx) => {
        const qty = Math.max(1, Number(item.qty || 1));
        const unitPrice = Number(item.price || 0);
        const safeImg = sanitizeUrl(item.img);
        const safeName = escapeHtml(item.name);
        return `
          <div class="cart-drawer-item">
            <div class="cart-drawer-thumb">${safeImg ? `<img src="${escapeHtml(safeImg)}" alt="${safeName}" decoding="async">` : "VINTAGECORE"}</div>
            <div class="cart-drawer-meta">
              <div class="cart-drawer-item-title">${safeName}</div>
              <div class="cart-drawer-item-sub">Size: ${escapeHtml(item.size)}</div>
              <div class="cart-drawer-item-price">₩${unitPrice.toLocaleString()}</div>
            </div>
            <button type="button" class="cart-drawer-remove" data-cart-action="remove" data-idx="${idx}" aria-label="상품 삭제">✕</button>
            <div class="cart-drawer-qty" aria-label="수량 조절">
              <button type="button" class="cart-drawer-qty-btn" data-cart-action="dec" data-idx="${idx}" aria-label="수량 감소">-</button>
              <span class="cart-drawer-qty-val">${qty}</span>
              <button type="button" class="cart-drawer-qty-btn" data-cart-action="inc" data-idx="${idx}" aria-label="수량 증가">+</button>
            </div>
          </div>
        `;
      })
      .join("");
  }

  if (drawerFooter) drawerFooter.style.display = "block";
  if (drawerSubtotalEl) drawerSubtotalEl.innerText = formattedTotal;
  if (drawerTotalEl) drawerTotalEl.innerText = formattedTotal;
}

export async function openFullCartPage() {
  closeCartDrawer();
  await window.showSection("cart");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

export async function checkoutFromDrawer() {
  closeCartDrawer();
  await goToCheckout();
}

async function findSoldOutCartItems() {
  await loadProducts({ silent: true }, () => {
    syncOpenSizeModal();
  });
  if (store.usingFallbackProducts) return [];
  const soldOutMap = new Map(store.products.map((p) => [String(p.id), Boolean(p.is_sold_out)]));
  return store.cart.filter((item) => soldOutMap.get(String(item.id)) === true);
}

async function loadShopBankInfo() {
  const accEl = document.getElementById("shopAccountDisplay");
  const holderEl = document.getElementById("shopHolderDisplay");
  accEl.innerText = "불러오는 중...";
  holderEl.innerText = "";

  const { data, error } = await supabase
    .from("shop_settings")
    .select("bank_name, account_number, account_holder")
    .eq("id", 1)
    .maybeSingle();

  if (error) {
    safeConsoleError("SHOP_SETTINGS_FETCH", error);
    accEl.innerText = "계좌 정보를 불러오지 못했습니다.";
    holderEl.innerText = `오류: ${error.message}`;
    return;
  }
  if (!data) {
    accEl.innerText = "등록된 입금 계좌가 없습니다.";
    return;
  }
  accEl.innerText = `${data.bank_name} ${data.account_number}`;
  holderEl.innerText = `예금주: ${data.account_holder}`;
}

function generateOrderNumber() {
  const ymd = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rand = Math.floor(100000 + Math.random() * 900000);
  return `VC-${ymd}-${rand}`;
}

export function parseOrderItems(rawItems) {
  if (!rawItems) return [];
  if (Array.isArray(rawItems)) return rawItems;
  try {
    const parsed = JSON.parse(rawItems);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

export function renderItemsListHtml(rawItems) {
  const items = parseOrderItems(rawItems);
  if (items.length === 0) {
    return '<div style="margin-top:0.5rem; padding:0.6rem; background:#f4f1ea; border-radius:4px;"><strong>구매 상품:</strong> 상품 정보 없음</div>';
  }
  const listHtml = items
    .map(
      (item) =>
        `<li>${escapeHtml(item.name || "상품명 없음")} (${escapeHtml(item.size || "-")}) x ${Math.max(1, Number(item.qty || 1))} - ${Number(item.price || 0).toLocaleString()}원</li>`
    )
    .join("");
  return `<div style="margin-top:0.5rem; padding:0.6rem; background:#f4f1ea; border-radius:4px;"><strong>구매 상품 (${items.length}종):</strong><ul style="margin:0.3rem 0 0 1.2rem; font-size:0.95rem;">${listHtml}</ul></div>`;
}

export async function goToCheckout() {
  if (store.cart.length === 0) return alert("장바구니에 상품이 없습니다.");
  if (!store.currentUser) {
    alert("결제를 진행하려면 먼저 로그인해 주세요.");
    return window.showSection("login");
  }
  const soldOutItems = await findSoldOutCartItems();
  if (soldOutItems.length > 0) {
    return alert(
      `품절된 상품이 포함되어 결제를 진행할 수 없습니다:\n${soldOutItems.map((i) => `${i.name} (${i.size})`).join(", ")}`
    );
  }
  await loadUserProfileFromSupabase(store.currentUser);
  const eff = getEffectiveUserProfile(store.currentUser);
  const total = getTotalCartAmount();
  document.getElementById("orderSummary").innerHTML = `
    <p><strong>주문자:</strong> ${escapeHtml(eff.name || "-")} (${escapeHtml(eff.phone || "-")})</p>
    <p><strong>배송지:</strong> ${escapeHtml(eff.address || "-")}</p>
    <p><strong>환불계좌:</strong> ${escapeHtml(eff.refundAccount || "-")}</p>
    <p><strong>결제금액:</strong> ${total.toLocaleString()}원</p>
  `;
  document.getElementById("depositorName").value = eff.name || "";
  await loadShopBankInfo();
  await window.showSection("checkout");
}

let lastOrderActionTime = 0;

export async function completeOrder() {
  const now = Date.now();
  if (now - lastOrderActionTime < 800) return;
  lastOrderActionTime = now;

  if (typeof window.syncAuthState === "function") await window.syncAuthState();
  if (!store.currentUser) return alert("로그인이 필요합니다.");
  if (store.cart.length === 0) return alert("장바구니에 상품이 없습니다.");
  const depositor = document.getElementById("depositorName").value.trim();
  if (!depositor) return alert("입금자명을 입력해 주세요.");

  const soldOutItems = await findSoldOutCartItems();
  if (soldOutItems.length > 0) {
    return alert(
      `주문 중 품절 처리된 상품이 있습니다:\n${soldOutItems.map((i) => `${i.name} (${i.size})`).join(", ")}`
    );
  }

  await loadUserProfileFromSupabase(store.currentUser);
  const eff = getEffectiveUserProfile(store.currentUser);
  const orderNumber = generateOrderNumber();
  let authoritativeItems = store.cart;
  if (!store.usingFallbackProducts) {
    const productById = new Map(store.products.map((p) => [String(p.id), p]));
    authoritativeItems = store.cart.map((item) => {
      const dbProd = productById.get(String(item.id));
      return {
        ...item,
        name: dbProd?.name ?? item.name,
        price: dbProd ? Number(dbProd.price) : Number(item.price),
        size: dbProd?.size ?? item.size,
        qty: Math.max(1, Number(item.qty || 1))
      };
    });
  }
  const totalAmount = authoritativeItems.reduce(
    (sum, item) => sum + Math.max(0, Number(item.price || 0)) * Math.max(1, Number(item.qty || 1)),
    0
  );

  const customsIdVal = String(eff.customsId || "").trim().toUpperCase().slice(0, 30);
  const { error: rpcError } = await supabase.rpc("create_verified_order", {
    p_order_number: orderNumber,
    p_customer_name: String(eff.name || depositor).slice(0, 80),
    p_customer_phone: String(eff.phone || "").slice(0, 40),
    p_customer_address: String(eff.address || "").slice(0, 240),
    p_refund_account: String(eff.refundAccount || "").slice(0, 100),
    p_depositor_name: depositor.slice(0, 80),
    p_items: authoritativeItems,
    p_customs_id: customsIdVal
  });

  let error = null;
  if (rpcError) {
    if (!store.usingFallbackProducts) return alert(`주문 검증 처리에 실패했습니다: ${rpcError.message}`);
    const insRes = await supabase.from("orders").insert({
      order_number: orderNumber,
      user_id: store.currentUser.id,
      customer_name: String(eff.name || depositor).slice(0, 80),
      customer_phone: String(eff.phone || "").slice(0, 40),
      customer_address: String(eff.address || "").slice(0, 240),
      refund_account: String(eff.refundAccount || "").slice(0, 100),
      depositor_name: depositor.slice(0, 80),
      total_amount: totalAmount,
      items: authoritativeItems
    });
    error = insRes.error;
  }

  if (error) return alert(`주문 저장 실패: ${error.message}`);

  alert(`주문이 접수되었습니다!\n주문번호: ${orderNumber}\n안내된 계좌로 입금해 주세요.`);
  store.cart = [];
  localStorage.removeItem("vc_cart");
  renderCart();
  await window.showSection("myOrders");
}

export async function openMyOrders() {
  if (!store.currentUser) return window.showSection("login");
  await window.showSection("myOrders");
}

export async function openAccountSettings() {
  if (!store.currentUser) return window.showSection("login");
  await window.showSection("accountSettings");
}

export async function loadAccountSettings() {
  if (!store.currentUser) return;
  await loadUserProfileFromSupabase(store.currentUser);
  const eff = getEffectiveUserProfile(store.currentUser);
  document.getElementById("accEmail").value = eff.email || store.currentUser.email || "";
  document.getElementById("accName").value = eff.name || "";
  document.getElementById("accPhone").value = eff.phone || "";
  document.getElementById("accAddress").value = eff.address || "";
  document.getElementById("accRefundAccount").value = eff.refundAccount || "";
  document.getElementById("accCustomsId").value = eff.customsId || "";
  const statusEl = document.getElementById("accountSettingsStatusMsg");
  if (statusEl) {
    statusEl.innerText = eff.customsId
      ? `현재 등록된 통관고유번호: ${eff.customsId}`
      : "등록된 통관고유번호가 아직 없습니다. 입력 후 저장해 주세요.";
  }
}

export async function handleAccountSettingsSubmit(e) {
  e.preventDefault();
  if (typeof window.syncAuthState === "function") await window.syncAuthState();
  if (!store.currentUser) return window.showSection("login");
  const name = (document.getElementById("accName")?.value || "").trim();
  const phone = (document.getElementById("accPhone")?.value || "").trim();
  const address = (document.getElementById("accAddress")?.value || "").trim();
  const refundAccount = (document.getElementById("accRefundAccount")?.value || "").trim();
  const customsId = (document.getElementById("accCustomsId")?.value || "").trim().toUpperCase().slice(0, 30);
  if (!name || !phone || !address || !refundAccount || !customsId) {
    return alert("모든 필수 항목과 통관고유번호를 입력해 주세요.");
  }
  const statusEl = document.getElementById("accountSettingsStatusMsg");
  if (statusEl) statusEl.innerText = "저장 중입니다...";
  try {
    const { data: updAuth, error: authErr } = await supabase.auth.updateUser({
      data: { name, phone, address, refundAccount, customsId }
    });
    if (authErr) throw authErr;
    if (updAuth?.user) store.currentUser = updAuth.user;
    await syncProfileToSupabase(store.currentUser, { name, phone, address, refundAccount, customsId });
    await loadUserProfileFromSupabase(store.currentUser);
    window.updateUserUI?.();
    if (statusEl) statusEl.innerText = `저장 완료 (${customsId})`;
    alert("계정 설정이 저장되었습니다.");
  } catch (err) {
    if (statusEl) statusEl.innerText = `저장 실패: ${err.message}`;
    alert(`계정 설정 저장 실패: ${err.message}`);
  }
}

export async function loadMyOrders() {
  if (!store.currentUser) return;
  const { data, error } = await supabase
    .from("orders")
    .select("*")
    .eq("user_id", store.currentUser.id)
    .order("created_at", { ascending: false });

  const container = document.getElementById("myOrdersList");
  if (error) {
    container.innerHTML = `조회 오류: ${escapeHtml(error.message)}`;
    return;
  }
  if (!data || data.length === 0) {
    container.innerHTML = "주문 내역이 없습니다.";
    return;
  }

  const customsMap = await fetchCustomsIdMapByUserIds([store.currentUser.id]);
  const profileCustoms = customsMap.get(String(store.currentUser.id)) || "";

  container.innerHTML = data
    .map((o) => {
      const displayCustoms =
        o.customs_id || o.customsId || profileCustoms || store.currentUser?.user_metadata?.customsId || "-";
      return `
        <div class="order-card">
          <div class="order-num">주문번호: ${escapeHtml(o.order_number)}</div>
          <div>통관고유번호: <strong>${escapeHtml(displayCustoms)}</strong></div>
          ${renderItemsListHtml(o.items)}
          <div style="margin-top:0.5rem;">결제금액: ${Number(o.total_amount).toLocaleString()}원 / 상태: <strong>${escapeHtml(o.status)}</strong></div>
        </div>
      `;
    })
    .join("");
}
