import {
  supabase,
  store,
  safeConsoleError,
  withTimeout,
  checkAdmin,
  getEffectiveUserProfile,
  loadUserProfileFromSupabase,
  syncProfileToSupabase
} from "./supabase-client.js";
import {
  BRAND_ORDER,
  escapeHtml,
  loadPersistedCatalogSeed,
  refreshBrandAndSubtypeLists,
  renderBrandAndSubtypeControls,
  fetchPromoBannersFromSupabase,
  renderPromoBanner,
  resolveBrand,
  normalizeSubtype,
  loadProducts,
  renderProducts
} from "./catalog.js";
import {
  loadSafeCart,
  syncOpenSizeModal,
  stepPdpGallery,
  setPdpGalleryIndex,
  stepPdpQty,
  openSizeModal,
  closeProductDetail,
  selectSizeOption,
  confirmAddSelectedSize,
  closeSizeModal,
  handleSizeOverlayClick,
  updateCartQty,
  removeFromCart,
  openCartDrawer,
  closeCartDrawer,
  renderCart,
  openFullCartPage,
  checkoutFromDrawer,
  goToCheckout,
  completeOrder,
  openMyOrders,
  openAccountSettings,
  loadAccountSettings,
  handleAccountSettingsSubmit,
  loadMyOrders
} from "./cart-order.js";
import {
  clearSessionGhToken,
  populateAdminBannerForm,
  renderAdminStockList,
  loadAdminOrders,
  ensureAdminGate,
  teardownAdminPanel,
  mountAdminPanelMarkup,
  openAdminPanel
} from "./admin-github.js";

const POLICY_CONTENTS = {
  privacy: {
    title: "개인정보 처리방침",
    body: `
      <p>• <strong>수집 항목:</strong> 이메일, 이름, 전화번호, 배송지 주소, 환불계좌 정보</p>
      <p>• <strong>이용 목적:</strong> 회원가입, 주문 접수 및 무통장입금 확인, 상품 배송, 환불 처리</p>
      <p>• <strong>문의:</strong> 카카오톡 ID <strong>vintage_core</strong></p>
    `
  },
  refund: {
    title: "교환 및 환불 안내",
    body: `
      <p>• 빈티지/아카이브 상품 특성상 미세한 사용감, 올 풀림, 연식 흔적은 불량 사유가 되지 않습니다.</p>
      <p>• 상품 수령 후 7일 이내 미사용·원형 유지 상태에 한해 문의 접수가 가능하며, 단순 변심 반품 비용은 구매자 부담입니다.</p>
      <p>• <strong>문의:</strong> 카카오톡 ID <strong>vintage_core</strong></p>
    `
  },
  shipping: {
    title: "배송 안내",
    body: `
      <p>• 무통장입금 확인 후 영업일 기준 1~3일 이내 출고됩니다.</p>
      <p>• 택배사 사정 및 연휴 기간에는 배송이 다소 지연될 수 있습니다.</p>
      <p>• <strong>문의:</strong> 카카오톡 ID <strong>vintage_core</strong></p>
    `
  }
};

window.openPolicyModal = function (key) {
  const data = POLICY_CONTENTS[key];
  const overlay = document.getElementById("policyModalOverlay");
  const titleEl = document.getElementById("policyModalTitle");
  const bodyEl = document.getElementById("policyModalBody");
  if (!data || !overlay || !titleEl || !bodyEl) return;
  titleEl.textContent = data.title;
  bodyEl.innerHTML = data.body;
  overlay.classList.remove("hidden");
  document.body.classList.add("modal-open");
};

window.selectPolicyTab = function (key) {
  const tabs = document.querySelectorAll(".policy-tab[data-policy-tab]");
  if (!tabs.length) return;
  const tab = Array.from(tabs).find((el) => el.dataset.policyTab === key);
  if (!tab) return;
  tabs.forEach((el) => {
    const active = el === tab;
    el.classList.toggle("active", active);
    el.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll(".policy-panel[data-policy-panel]").forEach((panel) => {
    const active = panel.dataset.policyPanel === key;
    panel.classList.toggle("active", active);
    panel.hidden = !active;
  });
};

window.openFooterPolicy = function (key) {
  const map = { privacy: "privacy", refund: "shipping", shipping: "shipping", terms: "legal" };
  const tabKey = map[key];
  if (!tabKey) return;
  window.selectPolicyTab(tabKey);
  document.getElementById("policies")?.scrollIntoView({ behavior: "smooth", block: "start" });
};

window.closePolicyModal = function () {
  document.getElementById("policyModalOverlay")?.classList.add("hidden");
  const noticeHidden = document.getElementById("noticeOverlay")?.classList.contains("hidden");
  const sizeHidden = document.getElementById("sizeModalOverlay")?.classList.contains("hidden");
  if (noticeHidden && sizeHidden) document.body.classList.remove("modal-open");
};

window.toggleSortDropdown = function (event) {
  event?.stopPropagation?.();
  const dropdown = document.getElementById("sortDropdown");
  const trigger = document.getElementById("sortTriggerBtn");
  if (!dropdown || !trigger) return;
  const isOpen = dropdown.classList.toggle("open");
  trigger.setAttribute("aria-expanded", String(isOpen));
};

window.selectSortOption = function (sortKey, labelText) {
  store.currentSortKey = sortKey || "featured";
  const triggerLabel = document.getElementById("sortTriggerLabel");
  const triggerBtn = document.getElementById("sortTriggerBtn");
  const dropdown = document.getElementById("sortDropdown");
  if (triggerLabel && labelText) triggerLabel.textContent = labelText;
  document.querySelectorAll("#sortMenuList .sort-option-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.sortValue === store.currentSortKey);
  });
  if (dropdown) dropdown.classList.remove("open");
  if (triggerBtn) triggerBtn.setAttribute("aria-expanded", "false");
  renderProducts();
};

(function initCategoryDrawer() {
  const triggerBtn = document.getElementById("catTriggerBtn");
  const drawer = document.getElementById("categoryDrawer");
  const backdrop = document.getElementById("drawerBackdrop");
  let closeTimer = null;

  function openDrawer() {
    if (closeTimer) clearTimeout(closeTimer);
    if (!drawer || !backdrop) return;
    drawer.classList.add("open");
    backdrop.classList.add("open");
    drawer.setAttribute("aria-hidden", "false");
    backdrop.setAttribute("aria-hidden", "false");
    triggerBtn?.setAttribute("aria-expanded", "true");
    document.body.classList.add("drawer-open");
  }

  function scheduleClose(delayMs = 260) {
    if (closeTimer) clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      if (!drawer || !backdrop) return;
      drawer.classList.remove("open");
      backdrop.classList.remove("open");
      drawer.setAttribute("aria-hidden", "true");
      backdrop.setAttribute("aria-hidden", "true");
      triggerBtn?.setAttribute("aria-expanded", "false");
      document.body.classList.remove("drawer-open");
    }, delayMs);
  }

  triggerBtn?.addEventListener("mouseenter", openDrawer);
  triggerBtn?.addEventListener("mouseleave", () => scheduleClose(280));
  triggerBtn?.addEventListener("click", (e) => {
    e.preventDefault();
    if (drawer?.classList.contains("open")) scheduleClose(0);
    else openDrawer();
  });
  drawer?.addEventListener("mouseenter", () => {
    if (closeTimer) clearTimeout(closeTimer);
  });
  drawer?.addEventListener("mouseleave", () => scheduleClose(220));
  backdrop?.addEventListener("click", () => scheduleClose(0));
  document.addEventListener("pointermove", (e) => {
    if (!drawer || !drawer.classList.contains("open")) return;
    const target = e.target;
    const inTrigger = triggerBtn && triggerBtn.contains(target);
    const inDrawer = drawer && drawer.contains(target);
    if (!inTrigger && !inDrawer) scheduleClose(180);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") scheduleClose(0);
  });
  window.closeCategoryDrawer = () => scheduleClose(0);
})();

(function initProductSearch() {
  const form = document.getElementById("productSearchForm");
  const input = document.getElementById("productSearchInput");
  const clearBtn = document.getElementById("productSearchClearBtn");
  if (!form || !input) return;

  function syncClearBtn() {
    if (clearBtn) clearBtn.hidden = !input.value.trim();
  }

  window.resetProductSearch = function () {
    store.searchQuery = "";
    if (input) input.value = "";
    syncClearBtn();
  };

  input.addEventListener("input", () => {
    store.searchQuery = input.value;
    syncClearBtn();
    renderProducts();
  });

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    store.searchQuery = input.value.trim();
    input.value = store.searchQuery;
    syncClearBtn();
    renderProducts();
    const header = document.querySelector(".collection-header");
    if (header) {
      const y = header.getBoundingClientRect().top + window.scrollY - 64;
      window.scrollTo({ top: Math.max(0, y), behavior: "smooth" });
    }
  });

  clearBtn?.addEventListener("click", () => {
    window.resetProductSearch();
    renderProducts();
    input.focus();
  });

  syncClearBtn();
})();

function hideNonTargetSections(activeId) {
  document.querySelectorAll("section").forEach((sec) => {
    if (sec.id === activeId) {
      sec.hidden = false;
      sec.style.display = "";
      sec.classList.add("active");
    } else {
      sec.classList.remove("active", "open");
      sec.hidden = true;
      sec.style.display = "none";
    }
  });
}

let goHomeGeneration = 0;

window.goHome = async function () {
  const myGen = ++goHomeGeneration;

  store.currentBrandFilter = "ALL";
  store.currentSubtypeFilter = "ALL";
  store.currentSortKey = "featured";
  window.resetProductSearch?.();

  const sortLabelEl = document.getElementById("sortTriggerLabel");
  if (sortLabelEl) sortLabelEl.textContent = "추천순";
  document.querySelectorAll("#sortMenuList .sort-option-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.sortValue === "featured");
  });

  window.closePolicyModal?.();
  window.closeSizeModal?.();
  window.closeCartDrawer?.();
  window.closeCategoryDrawer?.();
  try {
    closeProductDetail?.();
  } catch (_) {}
  teardownAdminPanel();

  const shopSec = document.getElementById("shop");
  const heading = document.getElementById("shopSectionHeading");
  shopSec?.classList.remove("brand-view");
  if (heading) heading.textContent = "전체 상품";

  hideNonTargetSections("shop");
  await window.showSection("shop", { forceBrandView: false, skipLoad: true, skipBannerFetch: true });
  if (myGen !== goHomeGeneration) return;
  hideNonTargetSections("shop");

  window.resetHeroSlider?.();
  window.scrollTo(0, 0);

  fetchPromoBannersFromSupabase()
    .then(() => {
      if (myGen !== goHomeGeneration) return;
      if (document.getElementById("shop")?.classList.contains("active")) {
        renderPromoBanner();
      }
    })
    .catch((err) => safeConsoleError("PROMO_BANNER_REFRESH", err));
};

window.selectBrandCategory = function (brand, subtype = "ALL") {
  const normalizedBrand = brand === "ALL" ? "ALL" : String(brand || "ALL").trim().toUpperCase();
  const normalizedSub = !subtype || subtype === "ALL" ? "ALL" : normalizeSubtype(subtype);
  store.currentBrandFilter = normalizedBrand;
  store.currentSubtypeFilter = normalizedSub;
  store.currentSortKey = "featured";
  window.resetProductSearch?.();
  const shopSec = document.getElementById("shop");
  const heading = document.getElementById("shopSectionHeading");
  const isFiltered = normalizedBrand !== "ALL" || normalizedSub !== "ALL";
  shopSec?.classList.toggle("brand-view", isFiltered);
  if (heading) {
    if (!isFiltered) heading.textContent = "전체 상품";
    else if (normalizedBrand !== "ALL" && normalizedSub !== "ALL") heading.textContent = `${normalizedBrand} · ${normalizedSub}`;
    else if (normalizedBrand !== "ALL") heading.textContent = normalizedBrand;
    else heading.textContent = `전체 브랜드 · ${normalizedSub}`;
  }
  window.closeCategoryDrawer?.();
  window.showSection("shop", { forceBrandView: isFiltered, skipLoad: true, skipBannerFetch: true });
  renderProducts();
  const targetHeading = document.querySelector(".collection-header");
  if (targetHeading) {
    const y = targetHeading.getBoundingClientRect().top + window.scrollY - 64;
    window.scrollTo({ top: Math.max(0, y), behavior: "smooth" });
  }
};

export async function syncAuthState() {
  if (store.isSyncingAuth) return;
  store.isSyncingAuth = true;
  try {
    const { data: { session }, error } = await withTimeout(supabase.auth.getSession(), 6000);
    if (error) safeConsoleError("AUTH_SESSION", error);
    const nextUser = session?.user ?? null;
    const userChanged = String(nextUser?.id || "") !== String(store.currentUser?.id || "");
    store.currentUser = nextUser;

    if (!store.currentUser) {
      store.currentUserProfile = null;
      store.adminProfile = null;
      clearSessionGhToken();
      teardownAdminPanel();
    } else {
      if (userChanged || !store.currentUserProfile) {
        await loadUserProfileFromSupabase(store.currentUser);
      }
      store.adminProfile = await checkAdmin(store.currentUser.id);
      if (store.adminProfile) {
        mountAdminPanelMarkup();
      } else {
        clearSessionGhToken();
        teardownAdminPanel();
      }
    }
    updateUserUI();
  } finally {
    store.isSyncingAuth = false;
  }
}

export function updateUserUI() {
  const status = document.getElementById("userStatus");
  const authBtn = document.getElementById("authBtn");
  const loginOpenBtn = document.getElementById("loginOpenBtn");
  const myOrdersNavBtn = document.getElementById("myOrdersNavBtn");
  const accountNavBtn = document.getElementById("accountNavBtn");
  const adminNavBtn = document.getElementById("adminNavBtn");
  const logoutBtn = document.getElementById("logoutBtn");

  if (!status || !authBtn || !loginOpenBtn || !myOrdersNavBtn || !accountNavBtn || !adminNavBtn || !logoutBtn) return;

  if (store.currentUser) {
    const eff = getEffectiveUserProfile(store.currentUser);
    const baseName = eff.name || store.currentUser.user_metadata?.name || store.currentUser.email;
    status.innerText = store.adminProfile ? `${baseName} (관리자)` : `${baseName}님`;
    authBtn.style.display = "none";
    loginOpenBtn.style.display = "none";
    myOrdersNavBtn.style.display = "inline-block";
    accountNavBtn.style.display = "inline-block";
    logoutBtn.style.display = "inline-block";
    if (store.adminProfile) {
      adminNavBtn.style.display = "inline-block";
      mountAdminPanelMarkup();
    } else {
      adminNavBtn.style.display = "none";
      teardownAdminPanel();
    }
  } else {
    status.innerText = "";
    authBtn.style.display = "inline-block";
    loginOpenBtn.style.display = "inline-block";
    myOrdersNavBtn.style.display = "none";
    accountNavBtn.style.display = "none";
    adminNavBtn.style.display = "none";
    logoutBtn.style.display = "none";
    teardownAdminPanel();
  }
}

window.showSection = async function (id, options = {}) {
  const { forceBrandView = false, skipLoad = false, skipBannerFetch = false } = options;
  window.closeCategoryDrawer?.();
  window.closeSizeModal?.();
  window.closeCartDrawer?.();
  if (id !== "productDetail") {
    try {
      closeProductDetail?.();
    } catch (_) {}
  }

  if (id === "admin") {
    if (!store.currentUser || !store.adminProfile) {
      teardownAdminPanel();
      return window.goHome?.();
    }
    if (!mountAdminPanelMarkup()) {
      return window.goHome?.();
    }
  } else {
    teardownAdminPanel();
  }

  const targetSec = document.getElementById(id);
  if (!targetSec) return;
  hideNonTargetSections(id);

  if (id === "shop") {
    const shopSec = document.getElementById("shop");
    const heading = document.getElementById("shopSectionHeading");
    const isFiltered = forceBrandView || store.currentBrandFilter !== "ALL" || store.currentSubtypeFilter !== "ALL";
    shopSec?.classList.toggle("brand-view", isFiltered);
    if (!isFiltered && heading) heading.textContent = "전체 상품";
    if (!skipBannerFetch) {
      await fetchPromoBannersFromSupabase();
    }
    renderPromoBanner();
    if (!skipLoad) {
      await loadProducts({ silent: true }, () => {
        syncOpenSizeModal();
        if (ensureAdminGate() && document.getElementById("admin")?.classList.contains("active")) {
          renderAdminStockList();
        }
      });
    }
    renderProducts();
  }
  if (id === "cart") renderCart();
  if (id === "myOrders") await loadMyOrders();
  if (id === "accountSettings") await loadAccountSettings();
  if (id === "admin") {
    if (!ensureAdminGate()) return window.goHome?.();
    await fetchPromoBannersFromSupabase();
    populateAdminBannerForm();
    await loadProducts({ silent: true }, () => {
      syncOpenSizeModal();
    });
    renderAdminStockList();
    await loadAdminOrders();
  }
};

window.signup = async function () {
  const email = document.getElementById("signupEmail").value.trim();
  const password = document.getElementById("signupPassword").value;
  const rawCustoms = (document.getElementById("userCustomsId")?.value || "").trim().toUpperCase();
  const meta = {
    name: document.getElementById("userName").value.trim(),
    phone: document.getElementById("userPhone").value.trim(),
    address: document.getElementById("userAddress").value.trim(),
    refundAccount: document.getElementById("refundAccount").value.trim(),
    customsId: rawCustoms
  };
  if (!email || !password || !meta.name || !meta.phone || !meta.address || !meta.refundAccount || !rawCustoms) {
    return alert("모든 필수 항목과 통관고유번호를 입력해 주세요.");
  }
  const { data: signUpData, error } = await supabase.auth.signUp({ email, password, options: { data: meta } });
  if (error) return alert(`회원가입 실패: ${error.message}`);
  if (signUpData?.user && signUpData?.session) {
    await syncProfileToSupabase(signUpData.user, meta);
  }
  alert("회원가입이 완료되었습니다! 로그인해 주세요.");
  await window.showSection("login");
};

window.login = async function () {
  const email = document.getElementById("loginEmail").value.trim();
  const password = document.getElementById("loginPassword").value;
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return alert(`로그인 실패: ${error.message}`);
  await syncAuthState();
  alert("로그인되었습니다!");
  await window.goHome();
};

window.logout = async function () {
  clearSessionGhToken();
  teardownAdminPanel();
  const { error } = await supabase.auth.signOut();
  if (error) safeConsoleError("AUTH_SIGNOUT", error);
  store.currentUser = null;
  store.currentUserProfile = null;
  store.adminProfile = null;
  updateUserUI();
  await window.goHome();
};

window.openSizeModal = openSizeModal;
window.closeProductDetail = closeProductDetail;
window.selectSizeOption = selectSizeOption;
window.confirmAddSelectedSize = confirmAddSelectedSize;
window.closeSizeModal = closeSizeModal;
window.handleSizeOverlayClick = handleSizeOverlayClick;
window.updateCartQty = updateCartQty;
window.removeFromCart = removeFromCart;
window.openCartDrawer = openCartDrawer;
window.closeCartDrawer = closeCartDrawer;
window.renderCart = renderCart;
window.openFullCartPage = openFullCartPage;
window.checkoutFromDrawer = checkoutFromDrawer;
window.goToCheckout = goToCheckout;
window.completeOrder = completeOrder;
window.openMyOrders = openMyOrders;
window.openAccountSettings = openAccountSettings;
window.handleAccountSettingsSubmit = handleAccountSettingsSubmit;
window.openAdminPanel = openAdminPanel;
window.renderAdminStockList = renderAdminStockList;
window.syncAuthState = syncAuthState;
window.updateUserUI = updateUserUI;
window.stepPdpGallery = stepPdpGallery;
window.stepPdpQty = stepPdpQty;

(function initHeroSlider() {
  const track = document.getElementById("heroTrack");
  const prevBtn = document.getElementById("heroPrevBtn");
  const nextBtn = document.getElementById("heroNextBtn");
  if (!track || !prevBtn || !nextBtn) return;

  const originalSlides = Array.from(track.children);
  const slideCount = originalSlides.length;
  if (slideCount <= 1) return;

  const firstClone = originalSlides[0].cloneNode(true);
  const lastClone = originalSlides[slideCount - 1].cloneNode(true);
  firstClone.dataset.clone = "true";
  lastClone.dataset.clone = "true";
  track.appendChild(firstClone);
  track.insertBefore(lastClone, originalSlides[0]);

  let currentIndex = 1;
  let isTransitioning = false;
  let autoSlideTimer = null;

  function setTranslate(index, animate = true) {
    if (animate) track.classList.remove("no-transition");
    else track.classList.add("no-transition");
    track.style.transform = `translate3d(-${index * 100}%, 0, 0)`;
    if (!animate) {
      void track.offsetWidth;
      track.classList.remove("no-transition");
    }
  }

  setTranslate(currentIndex, false);

  function goToSlide(targetIndex) {
    if (isTransitioning) return;
    isTransitioning = true;
    currentIndex = targetIndex;
    setTranslate(currentIndex, true);
  }

  function nextSlide() {
    goToSlide(currentIndex + 1);
  }

  function prevSlide() {
    goToSlide(currentIndex - 1);
  }

  function startAutoSlide() {
    stopAutoSlide();
    autoSlideTimer = setInterval(nextSlide, 4200);
  }

  function stopAutoSlide() {
    if (autoSlideTimer) {
      clearInterval(autoSlideTimer);
      autoSlideTimer = null;
    }
  }

  track.addEventListener("transitionend", () => {
    if (currentIndex === slideCount + 1) {
      currentIndex = 1;
      setTranslate(currentIndex, false);
    } else if (currentIndex === 0) {
      currentIndex = slideCount;
      setTranslate(currentIndex, false);
    }
    isTransitioning = false;
  });

  nextBtn.addEventListener("click", () => {
    nextSlide();
    startAutoSlide();
  });
  prevBtn.addEventListener("click", () => {
    prevSlide();
    startAutoSlide();
  });

  const sliderEl = track.closest(".hero-slider");
  sliderEl?.addEventListener("mouseenter", stopAutoSlide);
  sliderEl?.addEventListener("mouseleave", startAutoSlide);
  startAutoSlide();

  window.resetHeroSlider = function () {
    stopAutoSlide();
    isTransitioning = false;
    currentIndex = 1;
    track.classList.add("no-transition");
    track.style.transform = "translate3d(-100%, 0, 0)";
    void track.offsetWidth;
    requestAnimationFrame(() => {
      track.classList.remove("no-transition");
    });
    startAutoSlide();
  };
})();

document.addEventListener("click", (e) => {
  const dropdown = document.getElementById("sortDropdown");
  if (dropdown && !dropdown.contains(e.target)) {
    dropdown.classList.remove("open");
    document.getElementById("sortTriggerBtn")?.setAttribute("aria-expanded", "false");
  }
  const sortOptionBtn = e.target.closest("#sortMenuList .sort-option-btn");
  if (sortOptionBtn) {
    window.selectSortOption(sortOptionBtn.dataset.sortValue, sortOptionBtn.dataset.sortLabel || sortOptionBtn.textContent.trim());
    return;
  }
  const subBtn = e.target.closest(".drawer-subtype-btn");
  if (subBtn) {
    window.selectBrandCategory(subBtn.dataset.brand || "ALL", subBtn.dataset.subtype || "ALL");
    return;
  }
  const toggleBtn = e.target.closest(".drawer-sub-toggle");
  if (toggleBtn) {
    e.preventDefault();
    e.stopPropagation();
    const brandItem = toggleBtn.closest(".drawer-brand-item");
    const wasOpen = brandItem?.classList.contains("open");
    document.querySelectorAll(".drawer-brand-item.open").forEach((el) => el.classList.remove("open"));
    if (!wasOpen && brandItem) brandItem.classList.add("open");
    return;
  }
  const catBtn = e.target.closest(".drawer-cat-btn");
  if (catBtn) {
    window.selectBrandCategory(catBtn.dataset.brand || "ALL", "ALL");
    return;
  }
  const homeTrigger = e.target.closest("#brandHomeBtn, #homeLogoLink, #brandWordmarkBtn, .brand-wordmark, .logo");
  if (
    homeTrigger ||
    (e.target.tagName === "A" && e.target.textContent.trim().toUpperCase() === "VINTAGECORE") ||
    (e.target.tagName === "BUTTON" && e.target.textContent.trim().toUpperCase() === "VINTAGECORE")
  ) {
    e.preventDefault();
    if (typeof window.goHome === "function") {
      window.goHome();
    }
    return;
  }
  if (e.target.closest("#heroBestBtn")) {
    e.preventDefault();
    window.selectSortOption("bestseller", "베스트셀러");
    const heading = document.querySelector(".collection-header");
    if (heading) {
      const y = heading.getBoundingClientRect().top + window.scrollY - 64;
      window.scrollTo({ top: Math.max(0, y), behavior: "smooth" });
    }
    return;
  }
  if (e.target.closest("#heroAllBtn")) {
    e.preventDefault();
    window.selectBrandCategory("ALL", "ALL");
    return;
  }
  if (e.target.closest("#authBtn, #loginOpenBtn")) return window.showSection("login");
  if (e.target.closest("#myOrdersNavBtn")) return window.openMyOrders();
  if (e.target.closest("#accountNavBtn")) return window.openAccountSettings();
  if (e.target.closest("#adminNavBtn")) return window.openAdminPanel();
  if (e.target.closest("#logoutBtn")) return window.logout();
  if (e.target.closest("#cartNavBtn")) return window.openCartDrawer();
  if (e.target.closest("#cartDrawerBackdrop, #closeCartDrawerBtn")) return window.closeCartDrawer();
  if (e.target.closest("#openFullCartBtn")) return window.openFullCartPage();
  if (e.target.closest("#drawerCheckoutBtn")) return window.checkoutFromDrawer();
  if (e.target.closest("#cartCheckoutBtn")) return window.goToCheckout();
  if (e.target.closest("#cartContinueBtn")) return window.goHome();
  if (e.target.closest("#signupSubmitBtn")) return window.signup();
  if (e.target.closest("#showLoginLink")) {
    e.preventDefault();
    return window.showSection("login");
  }
  if (e.target.closest("#loginSubmitBtn")) return window.login();
  if (e.target.closest("#showSignupLink")) {
    e.preventDefault();
    return window.showSection("signup");
  }
  if (e.target.closest("#completeOrderBtn")) return window.completeOrder();
  if (e.target.closest("#policyModalCloseBtn")) return window.closePolicyModal();
  if (e.target.id === "policyModalOverlay") return window.closePolicyModal();
  const policyTab = e.target.closest(".policy-tab[data-policy-tab]");
  if (policyTab) return window.selectPolicyTab(policyTab.dataset.policyTab);
  const footerPolicyBtn = e.target.closest(".footer-policy-btn[data-policy]");
  if (footerPolicyBtn) return window.openFooterPolicy(footerPolicyBtn.dataset.policy);
  if (e.target.closest("#pdpBackBtn")) return closeProductDetail();
  if (e.target.closest("#pdpPrevImgBtn, #pdpPrevBtn")) return stepPdpGallery(-1);
  if (e.target.closest("#pdpNextImgBtn, #pdpNextBtn")) return stepPdpGallery(1);
  const pdpThumb = e.target.closest(".pdp-thumb-btn");
  if (pdpThumb) return setPdpGalleryIndex(Number(pdpThumb.dataset.pdpImgIdx || 0));
  if (e.target.closest("#pdpQtyMinusBtn")) return stepPdpQty(-1);
  if (e.target.closest("#pdpQtyPlusBtn")) return stepPdpQty(1);
  if (e.target.closest("#pdpAddToCartBtn")) return confirmAddSelectedSize(false);
  if (e.target.closest("#pdpBuyNowBtn")) return confirmAddSelectedSize(true);
  if (e.target.closest("#closeSizeModalBtn")) return closeSizeModal();
  if (e.target.closest("#confirmSizeAddBtn")) return confirmAddSelectedSize(false);
  if (e.target.id === "sizeModalOverlay") return handleSizeOverlayClick(e);
  const sizeBtn = e.target.closest(".size-btn");
  if (sizeBtn) return selectSizeOption(Number(sizeBtn.dataset.vidx));
  const pdpSizeBtn = e.target.closest(".pdp-size-btn");
  if (pdpSizeBtn) return selectSizeOption(Number(pdpSizeBtn.dataset.vidx));
  const card = e.target.closest(".product-card[data-group-idx]");
  if (card) return window.openSizeModal(Number(card.dataset.groupIdx));
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeProductDetail();
    window.closePolicyModal?.();
  }
  if (e.key === "Enter" || e.key === " ") {
    const card = e.target.closest(".product-card[data-group-idx]");
    if (card) {
      e.preventDefault();
      window.openSizeModal(Number(card.dataset.groupIdx));
    }
  }
});

document.addEventListener("submit", (e) => {
  if (e.target.id === "accountSettingsForm") {
    handleAccountSettingsSubmit(e);
  }
});

supabase.auth.onAuthStateChange(async (_event, session) => {
  const nextUser = session?.user ?? null;
  const userChanged = String(nextUser?.id || "") !== String(store.currentUser?.id || "");
  store.currentUser = nextUser;
  if (!store.currentUser) {
    store.currentUserProfile = null;
    store.adminProfile = null;
    clearSessionGhToken();
    teardownAdminPanel();
  } else if (userChanged) {
    await loadUserProfileFromSupabase(store.currentUser);
    store.adminProfile = await checkAdmin(store.currentUser.id);
    if (!store.adminProfile) clearSessionGhToken();
  }
  updateUserUI();
});

window.addEventListener("DOMContentLoaded", async () => {
  store.cart = loadSafeCart();
  loadPersistedCatalogSeed();
  refreshBrandAndSubtypeLists([]);
  renderBrandAndSubtypeControls();
  renderCart();

  const bannersTask = fetchPromoBannersFromSupabase()
    .then(() => renderPromoBanner())
    .catch((err) => safeConsoleError("PROMO_BANNER_FETCH", err));

  const authTask = syncAuthState().catch((err) => safeConsoleError("AUTH_SYNC", err));

  const productsTask = loadProducts({}, () => {
    syncOpenSizeModal();
    if (ensureAdminGate() && document.getElementById("admin")?.classList.contains("active")) {
      renderAdminStockList();
    }
  }).catch((err) => safeConsoleError("PRODUCTS_INIT", err));

  await Promise.allSettled([bannersTask, authTask, productsTask]);
});
