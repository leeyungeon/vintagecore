import { supabase, store, safeConsoleError } from "./supabase-client.js";

export const DEFAULT_BRAND_ORDER = [
  "STONE ISLAND",
  "BAPE",
  "POLO RALPH LAUREN",
  "CHROME HEARTS",
  "C.P COMPANY",
  "SUPREME",
  "THOM BROWNE"
];

export const DEFAULT_SUBTYPE_LIST = [
  "ACCESSORIES",
  "HOODIES",
  "T-SHIRTS",
  "LONGSLEEVES",
  "SHORTS",
  "SOCKS"
];

export const DEFAULT_PROMO_BANNER_ITEM = {
  id: "banner-1",
  enabled: true,
  title: "VINTAGECORE 엄격한 검수",
  subtitle: "엄격한 가이드 바로 확인",
  titleColor: "#ffffff",
  subtitleColor: "#cccccc",
  bgColor: "#0b0b0b",
  titleSize: 26,
  subtitleSize: 15,
  img: "",
  link: "",
  position: "after-bestseller",
  textAlign: "left",
  imgPosition: "right center"
};

export let activeEditingBannerId = "banner-1";
export function setActiveEditingBannerId(id) {
  activeEditingBannerId = id;
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function sanitizeUrl(url) {
  const raw = String(url ?? "").trim();
  if (!raw) return "";
  if (/^\s*javascript:/i.test(raw)) return "";
  if (/^(https?:\/\/|\/|\.\/|\.\.\/)/i.test(raw)) return raw;
  if (/^[^:?#\s]+\/[^?#]*$/.test(raw)) return raw;
  return "";
}

export function parseImageList(raw) {
  if (Array.isArray(raw)) return raw.map((u) => String(u || "").trim()).filter(Boolean);
  const str = String(raw || "").trim();
  if (!str) return [];
  return str.split(/\s*[\n,|]+\s*/).map((u) => u.trim()).filter(Boolean);
}

export function loadCustomBrands() {
  try {
    const raw = JSON.parse(localStorage.getItem("vc_custom_brands") || "[]");
    return Array.isArray(raw) ? raw.map((b) => String(b || "").trim().toUpperCase()).filter(Boolean) : [];
  } catch (e) {
    return [];
  }
}

export function saveCustomBrands(list) {
  try {
    localStorage.setItem("vc_custom_brands", JSON.stringify(Array.from(new Set(list))));
  } catch (e) {}
}

export function loadCustomSubtypes() {
  try {
    const raw = JSON.parse(localStorage.getItem("vc_custom_subtypes") || "[]");
    return Array.isArray(raw) ? raw.map((s) => String(s || "").trim().toUpperCase()).filter(Boolean) : [];
  } catch (e) {
    return [];
  }
}

export function saveCustomSubtypes(list) {
  try {
    localStorage.setItem("vc_custom_subtypes", JSON.stringify(Array.from(new Set(list))));
  } catch (e) {}
}

export function loadDeletedBrands() {
  try {
    const raw = JSON.parse(localStorage.getItem("vc_deleted_brands") || "[]");
    return Array.isArray(raw) ? raw.map((b) => String(b || "").trim().toUpperCase()).filter(Boolean) : [];
  } catch (e) {
    return [];
  }
}

export function saveDeletedBrands(list) {
  try {
    localStorage.setItem("vc_deleted_brands", JSON.stringify(Array.from(new Set(list))));
  } catch (e) {}
}

export function loadDeletedSubtypes() {
  try {
    const raw = JSON.parse(localStorage.getItem("vc_deleted_subtypes") || "[]");
    return Array.isArray(raw) ? raw.map((s) => String(s || "").trim().toUpperCase()).filter(Boolean) : [];
  } catch (e) {
    return [];
  }
}

export function saveDeletedSubtypes(list) {
  try {
    localStorage.setItem("vc_deleted_subtypes", JSON.stringify(Array.from(new Set(list))));
  } catch (e) {}
}

export function loadPersistedCatalogSeed() {
  try {
    const seed = window.__VC_PERSISTED_CATALOG__;
    if (seed && typeof seed === "object") {
      if (Array.isArray(seed.brands) && seed.brands.length > 0) {
        saveCustomBrands(seed.brands.map((b) => String(b || "").trim().toUpperCase()).filter(Boolean));
      }
      if (Array.isArray(seed.subtypes) && seed.subtypes.length > 0) {
        saveCustomSubtypes(seed.subtypes.map((s) => String(s || "").trim().toUpperCase()).filter(Boolean));
      }
    }
  } catch (e) {}
}

export let BRAND_ORDER = [...DEFAULT_BRAND_ORDER, ...loadCustomBrands()].filter(
  (b) => !loadDeletedBrands().includes(b)
);
export let SUBTYPE_LIST = [...DEFAULT_SUBTYPE_LIST, ...loadCustomSubtypes()].filter(
  (s) => !loadDeletedSubtypes().includes(s)
);

export function resolveBrand(item) {
  if (item && typeof item === "object" && item.brand) return String(item.brand).trim().toUpperCase();
  const upper = String(typeof item === "string" ? item : item?.name || "").toUpperCase();
  if (upper.includes("STONE ISLAND")) return "STONE ISLAND";
  if (upper.includes("BAPE")) return "BAPE";
  if (upper.includes("POLO RALPH LAUREN") || upper.includes("RALPH LAUREN")) return "POLO RALPH LAUREN";
  if (upper.includes("CHROME HEARTS")) return "CHROME HEARTS";
  if (upper.includes("C.P COMPANY") || upper.includes("CP COMPANY")) return "C.P COMPANY";
  if (upper.includes("SUPREME")) return "SUPREME";
  if (upper.includes("THOM BROWNE")) return "THOM BROWNE";
  return "OTHER";
}

export function normalizeSubtype(raw) {
  const val = String(raw || "").trim().toUpperCase().replace(/\s+/g, "");
  if (!val || val === "ALL" || val === "전체") return "ALL";
  if (val.includes("LONGSLEEVE") || val.includes("LONG-SLEEVE") || val.includes("L/S") || val.includes("LS") || val.includes("롱슬리브") || val.includes("긴팔")) return "LONGSLEEVES";
  if (val.includes("SOCK") || val.includes("삭스") || val.includes("양말")) return "SOCKS";
  if (val.includes("ACCESSOR") || val.includes("ACC") || val.includes("CAP") || val.includes("HAT") || val.includes("BELT") || val.includes("RING") || val.includes("BRACELET") || val.includes("NECKLACE") || val.includes("BAG") || val.includes("WALLET") || val.includes("GLASS") || val.includes("악세")) return "ACCESSORIES";
  if (val.includes("HOODIE") || val.includes("HOOD") || val.includes("ZIP") || val.includes("SWEATSHIRT") || val.includes("후디")) return "HOODIES";
  if (val.includes("T-SHIRT") || val.includes("TSHIRT") || val.includes("TEE") || val.includes("반팔") || val.includes("티셔츠")) return "T-SHIRTS";
  if (val.includes("SHORT") || val.includes("반바지") || val.includes("쇼츠")) return "SHORTS";
  return SUBTYPE_LIST.includes(val) ? val : val;
}

export function resolveItemSubtype(item) {
  const explicit = item?.category || item?.type || item?.subtype;
  if (explicit && String(explicit).trim()) {
    const norm = normalizeSubtype(explicit);
    if (norm && norm !== "ALL") return norm;
  }
  const upperName = String(typeof item === "string" ? item : item?.name || "").toUpperCase();
  if (upperName.includes("LONG SLEEVE") || upperName.includes("LONGSLEEVE") || upperName.includes("LONG-SLEEVE") || upperName.includes("L/S") || upperName.includes("롱슬리브") || upperName.includes("긴팔")) return "LONGSLEEVES";
  if (upperName.includes("SOCK") || upperName.includes("삭스") || upperName.includes("양말")) return "SOCKS";
  if (upperName.includes("HOODIE") || upperName.includes("HOOD") || upperName.includes("ZIP") || upperName.includes("후디")) return "HOODIES";
  if (upperName.includes("TEE") || upperName.includes("T-SHIRT") || upperName.includes("TSHIRT") || upperName.includes("반팔") || upperName.includes("티셔츠")) return "T-SHIRTS";
  if (upperName.includes("SHORT") || upperName.includes("반바지") || upperName.includes("쇼츠")) return "SHORTS";
  if (upperName.includes("CAP") || upperName.includes("HAT") || upperName.includes("BELT") || upperName.includes("RING") || upperName.includes("BRACELET") || upperName.includes("NECKLACE") || upperName.includes("BAG") || upperName.includes("WALLET") || upperName.includes("ACC") || upperName.includes("악세")) return "ACCESSORIES";
  return "OTHER";
}

export function refreshBrandAndSubtypeLists(fromProductsList = []) {
  const deletedSet = new Set(loadDeletedBrands());
  const brandSet = new Set();
  const mergedBrands = [];
  [...DEFAULT_BRAND_ORDER, ...loadCustomBrands()].forEach((rawB) => {
    const b = String(rawB || "").trim().toUpperCase();
    if (b && b !== "OTHER" && !deletedSet.has(b) && !brandSet.has(b)) {
      brandSet.add(b);
      mergedBrands.push(b);
    }
  });
  (Array.isArray(fromProductsList) ? fromProductsList : []).forEach((p) => {
    const b = p?.brand ? String(p.brand).trim().toUpperCase() : "";
    if (b && b !== "OTHER" && !deletedSet.has(b) && !brandSet.has(b)) {
      brandSet.add(b);
      mergedBrands.push(b);
    }
  });
  BRAND_ORDER = mergedBrands;

  const deletedSubSet = new Set(loadDeletedSubtypes());
  const subSet = new Set();
  const mergedSubs = [];
  [...DEFAULT_SUBTYPE_LIST, ...loadCustomSubtypes()].forEach((rawS) => {
    const s = String(rawS || "").trim().toUpperCase();
    if (s && s !== "ALL" && !deletedSubSet.has(s) && !subSet.has(s)) {
      subSet.add(s);
      mergedSubs.push(s);
    }
  });
  (Array.isArray(fromProductsList) ? fromProductsList : []).forEach((p) => {
    const rawCat = p?.category || p?.subtype || p?.type || "";
    const c = String(rawCat).trim().toUpperCase();
    if (c && c !== "ALL" && !deletedSubSet.has(c) && !subSet.has(c)) {
      subSet.add(c);
      mergedSubs.push(c);
    }
  });
  SUBTYPE_LIST = mergedSubs;
}

export function renderBrandAndSubtypeControls() {
  BRAND_ORDER = Array.from(new Set(BRAND_ORDER.map((b) => String(b || "").trim().toUpperCase()).filter(Boolean)));
  SUBTYPE_LIST = Array.from(new Set(SUBTYPE_LIST.map((s) => String(s || "").trim().toUpperCase()).filter((s) => s && s !== "ALL")));

  const brandDrawerList = document.getElementById("drawerBrandList");
  if (brandDrawerList) {
    const allProds = Array.isArray(store.products) ? store.products : [];
    brandDrawerList.innerHTML = BRAND_ORDER.map((brand) => {
      const safeBrand = escapeHtml(brand);
      const brandProds = allProds.filter((p) => resolveBrand(p) === brand);
      const activeSubSet = new Set(
        brandProds.map((p) => resolveItemSubtype(p)).filter((s) => s && s !== "ALL" && s !== "OTHER")
      );
      const availableSubs = Array.from(new Set(SUBTYPE_LIST)).filter((st) => activeSubSet.has(st));
      const subItemsHtml = [
        `<li><button type="button" class="drawer-subtype-btn" data-brand="${safeBrand}" data-subtype="ALL">ALL</button></li>`,
        ...availableSubs.map(
          (st) => `<li><button type="button" class="drawer-subtype-btn" data-brand="${safeBrand}" data-subtype="${escapeHtml(st)}">${escapeHtml(st)}</button></li>`
        )
      ].join("");
      return `
        <li class="drawer-brand-item" data-brand-item="${safeBrand}">
          <div class="drawer-brand-row">
            <button type="button" class="drawer-cat-btn" data-brand="${safeBrand}">${safeBrand}</button>
            <button type="button" class="drawer-sub-toggle" data-toggle-brand="${safeBrand}" aria-label="${safeBrand} 세부 유형 열기">▾</button>
          </div>
          <ul class="drawer-subtypes">${subItemsHtml}</ul>
        </li>
      `;
    }).join("");
  }

  const adminBrandSelect = document.getElementById("adminProdBrand");
  if (adminBrandSelect) {
    const currentVal = adminBrandSelect.value || "BAPE";
    adminBrandSelect.innerHTML = BRAND_ORDER.map(
      (b) => `<option value="${escapeHtml(b)}" ${b === currentVal ? "selected" : ""}>${escapeHtml(b)}</option>`
    ).join("");
  }

  const adminCatSelect = document.getElementById("adminProdCategory");
  if (adminCatSelect) {
    const currentCat = adminCatSelect.value || "HOODIES";
    adminCatSelect.innerHTML = SUBTYPE_LIST.map(
      (st) => `<option value="${escapeHtml(st)}" ${st === currentCat ? "selected" : ""}>${escapeHtml(st)}</option>`
    ).join("");
  }

  const customBrandBadges = document.getElementById("adminBrandListBadges");
  if (customBrandBadges) {
    customBrandBadges.innerHTML = BRAND_ORDER.map((b) => {
      const safeB = escapeHtml(b);
      const safeAttr = safeB.replace(/"/g, "&quot;");
      return `<span style="display:inline-flex; align-items:center; gap:0.35rem; padding:0.2rem 0.5rem; border:1px solid #000000; font-size:0.72rem; font-weight:700; background:#ffffff;">${safeB}<button type="button" class="delete-brand-btn" data-brand-name="${safeAttr}" title="${safeAttr} 브랜드 삭제" style="background:transparent; border:none; color:#b91c1c; font-weight:900; cursor:pointer; padding:0 0.15rem; line-height:1;">×</button></span>`;
    }).join(" ");
  }

  const customSubtypeBadges = document.getElementById("adminSubtypeListBadges");
  if (customSubtypeBadges) {
    customSubtypeBadges.innerHTML = SUBTYPE_LIST.map((st) => {
      const safeS = escapeHtml(st);
      const safeAttr = safeS.replace(/"/g, "&quot;");
      return `<span style="display:inline-flex; align-items:center; gap:0.35rem; padding:0.2rem 0.5rem; border:1px solid #555555; font-size:0.72rem; font-weight:700; background:#f8f8f8;">${safeS}<button type="button" class="delete-subtype-btn" data-subtype-name="${safeAttr}" title="${safeAttr} 유형 삭제" style="background:transparent; border:none; color:#b91c1c; font-weight:900; cursor:pointer; padding:0 0.15rem; line-height:1;">×</button></span>`;
    }).join(" ");
  }
}

export function normalizeBannerItem(item, index = 0) {
  const base = { ...DEFAULT_PROMO_BANNER_ITEM, ...(item && typeof item === "object" ? item : {}) };
  base.id = String(base.id || `banner-${index + 1}`);
  base.enabled = base.enabled !== false;
  base.titleSize = Math.max(12, Math.min(64, Number(base.titleSize || 26)));
  base.subtitleSize = Math.max(10, Math.min(36, Number(base.subtitleSize || 15)));
  base.position = base.position || "after-bestseller";
  base.textAlign = base.textAlign || "left";
  base.imgPosition = base.imgPosition || "right center";
  return base;
}

function dbRowToBannerItem(row, index = 0) {
  return normalizeBannerItem(
    {
      id: row?.id || `banner-${index + 1}`,
      enabled: row?.enabled !== false,
      title: row?.title ?? "",
      subtitle: row?.subtitle ?? "",
      titleColor: row?.title_color ?? row?.titleColor ?? "#ffffff",
      subtitleColor: row?.subtitle_color ?? row?.subtitleColor ?? "#cccccc",
      bgColor: row?.bg_color ?? row?.bgColor ?? "#0b0b0b",
      titleSize: Number(row?.title_size ?? row?.titleSize ?? 26),
      subtitleSize: Number(row?.subtitle_size ?? row?.subtitleSize ?? 15),
      img: row?.img ?? "",
      link: row?.link ?? "",
      position: row?.position ?? "after-bestseller",
      textAlign: row?.text_align ?? row?.textAlign ?? "left",
      imgPosition: row?.img_position ?? row?.imgPosition ?? "right center"
    },
    index
  );
}

function bannerItemToDbRow(item, index = 0) {
  const b = normalizeBannerItem(item, index);
  return {
    id: String(b.id || `banner-${index + 1}`),
    sort_order: Number(index),
    enabled: Boolean(b.enabled !== false),
    title: String(b.title ?? ""),
    subtitle: String(b.subtitle ?? ""),
    title_color: String(b.titleColor || "#ffffff"),
    subtitle_color: String(b.subtitleColor || "#cccccc"),
    bg_color: String(b.bgColor || "#0b0b0b"),
    title_size: Number(b.titleSize || 26),
    subtitle_size: Number(b.subtitleSize || 15),
    img: String(b.img ?? ""),
    link: String(b.link ?? ""),
    position: String(b.position || "after-bestseller"),
    text_align: String(b.textAlign || "left"),
    img_position: String(b.imgPosition || "right center"),
    updated_at: new Date().toISOString()
  };
}

export function loadPromoBannersList() {
  try {
    const raw = localStorage.getItem("vc_promo_banners");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed.map((b, i) => normalizeBannerItem(b, i));
    }
    const singleRaw = localStorage.getItem("vc_promo_banner");
    if (singleRaw) {
      const singleParsed = JSON.parse(singleRaw);
      if (singleParsed && typeof singleParsed === "object") return [normalizeBannerItem(singleParsed, 0)];
    }
    const seed = window.__VC_PERSISTED_BANNER__;
    if (Array.isArray(seed) && seed.length > 0) return seed.map((b, i) => normalizeBannerItem(b, i));
    if (seed && typeof seed === "object") return [normalizeBannerItem(seed, 0)];
  } catch (e) {}
  return [normalizeBannerItem(DEFAULT_PROMO_BANNER_ITEM, 0)];
}

export async function fetchPromoBannersFromSupabase() {
  try {
    const { data, error } = await supabase
      .from("promo_banners")
      .select("*")
      .order("sort_order", { ascending: true });
    if (error) {
      safeConsoleError("PROMO_BANNERS_FETCH", error);
      return loadPromoBannersList();
    }
    if (Array.isArray(data) && data.length > 0) {
      const mapped = data.map((row, i) => dbRowToBannerItem(row, i));
      try {
        localStorage.setItem("vc_promo_banners", JSON.stringify(mapped));
        localStorage.setItem("vc_promo_banner", JSON.stringify(mapped[0]));
      } catch (e) {}
      return mapped;
    }
    return loadPromoBannersList();
  } catch (e) {
    safeConsoleError("PROMO_BANNERS_FETCH_ERR", e);
    return loadPromoBannersList();
  }
}

export async function savePromoBannersList(list, deletedIds = []) {
  const normalized = (Array.isArray(list) && list.length > 0 ? list : [DEFAULT_PROMO_BANNER_ITEM])
    .map((b, i) => normalizeBannerItem(b, i));
  try {
    localStorage.setItem("vc_promo_banners", JSON.stringify(normalized));
    localStorage.setItem("vc_promo_banner", JSON.stringify(normalized[0]));
  } catch (e) {}

  try {
    if (Array.isArray(deletedIds) && deletedIds.length > 0) {
      const { error: delErr } = await supabase.from("promo_banners").delete().in("id", deletedIds);
      if (delErr) {
        safeConsoleError("PROMO_BANNERS_DELETE", delErr);
        return { ok: false, list: normalized, error: delErr.message };
      }
    }
    const rows = normalized.map((item, idx) => bannerItemToDbRow(item, idx));
    const { data, error: upsErr } = await supabase
      .from("promo_banners")
      .upsert(rows, { onConflict: "id" })
      .select("*");
    if (upsErr) {
      safeConsoleError("PROMO_BANNERS_UPSERT", upsErr);
      return { ok: false, list: normalized, error: upsErr.message };
    }
    const savedList = Array.isArray(data) && data.length > 0
      ? data.map((row, idx) => dbRowToBannerItem(row, idx))
      : normalized;
    try {
      localStorage.setItem("vc_promo_banners", JSON.stringify(savedList));
      localStorage.setItem("vc_promo_banner", JSON.stringify(savedList[0]));
    } catch (e) {}
    return { ok: true, list: savedList, error: null };
  } catch (e) {
    safeConsoleError("PROMO_BANNERS_SAVE_ERR", e);
    return { ok: false, list: normalized, error: e?.message || "알 수 없는 DB 저장 오류" };
  }
}

export function loadPromoBannerConfig() {
  const list = loadPromoBannersList();
  return list.find((b) => b.id === activeEditingBannerId) || list[0];
}

export async function savePromoBannerConfig(cfg) {
  const list = loadPromoBannersList();
  const target = normalizeBannerItem(cfg, list.length);
  const idx = list.findIndex((b) => b.id === target.id);
  if (idx >= 0) list[idx] = target;
  else list.push(target);
  activeEditingBannerId = target.id;
  return await savePromoBannersList(list);
}

function hexToRgba(hex, alpha = 1) {
  const clean = String(hex || "#0b0b0b").replace("#", "").trim();
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16) || 0;
    const g = parseInt(clean.slice(2, 4), 16) || 0;
    const b = parseInt(clean.slice(4, 6), 16) || 0;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return `rgba(11, 11, 11, ${alpha})`;
}

function ensurePositionSectionContainer(posKey, afterEl) {
  const shopSec = document.getElementById("shop");
  if (!shopSec || !afterEl) return null;
  const secId = `promoBannerSec_${posKey.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  let sec = document.getElementById(secId);
  if (!sec) {
    sec = document.createElement("div");
    sec.id = secId;
    sec.className = "promo-banner-section";
  }
  if (afterEl.nextSibling !== sec) afterEl.after(sec);
  return sec;
}

export function renderPromoBanner() {
  const list = loadPromoBannersList().filter((b) => b.enabled !== false);
  const shopSec = document.getElementById("shop");
  const heroSlider = shopSec ? shopSec.querySelector(".hero-slider") : null;
  const bestsellerSec = document.getElementById("bestsellerSection");
  const productList = document.getElementById("productList");

  document.querySelectorAll(".promo-banner-section").forEach((el) => {
    el.innerHTML = "";
    el.style.display = "none";
  });

  const posMap = {
    "after-hero": ensurePositionSectionContainer("after-hero", heroSlider),
    "after-bestseller": ensurePositionSectionContainer("after-bestseller", bestsellerSec),
    "after-products": ensurePositionSectionContainer("after-products", productList)
  };

  list.forEach((cfg) => {
    const targetContainer = posMap[cfg.position] || posMap["after-bestseller"] || document.getElementById("promoBannersDynamicContainer");
    if (!targetContainer) return;
    targetContainer.style.display = "";

    const align = cfg.textAlign || "left";
    let justify = "flex-start";
    let contentStyle = "text-align:left; margin:0 auto 0 0;";
    if (align === "center") {
      justify = "center";
      contentStyle = "text-align:center; margin:0 auto;";
    } else if (align === "right") {
      justify = "flex-end";
      contentStyle = "text-align:right; margin:0 0 0 auto;";
    }

    const safeImg = sanitizeUrl(cfg.img) || (String(cfg.img || "").startsWith("data:image/") ? String(cfg.img) : "");
    const bgHex = cfg.bgColor || "#0b0b0b";
    let overlayBg = "none";
    if (safeImg) {
      if (align === "right") {
        overlayBg = `linear-gradient(270deg, ${hexToRgba(bgHex, 1)} 0%, ${hexToRgba(bgHex, 0.96)} 46%, ${hexToRgba(bgHex, 0.45)} 74%, ${hexToRgba(bgHex, 0.08)} 100%)`;
      } else if (align === "center") {
        overlayBg = hexToRgba(bgHex, 0.62);
      } else {
        overlayBg = `linear-gradient(90deg, ${hexToRgba(bgHex, 1)} 0%, ${hexToRgba(bgHex, 0.96)} 46%, ${hexToRgba(bgHex, 0.45)} 74%, ${hexToRgba(bgHex, 0.08)} 100%)`;
      }
    }

    const safeLink = sanitizeUrl(cfg.link);
    const linkAttrs = safeLink
      ? `href="${escapeHtml(safeLink)}"${/^https?:\/\//i.test(safeLink) ? ' target="_blank" rel="noopener noreferrer"' : ""}`
      : `href="javascript:void(0);"`;

    const cardHtml = `
      <a class="promo-banner-card ${safeLink ? "" : "no-link"}" ${linkAttrs} style="background-color:${escapeHtml(bgHex)}; justify-content:${justify}; margin-bottom:1rem;">
        ${safeImg ? `<img class="promo-banner-bg-img" src="${escapeHtml(safeImg)}" alt="${escapeHtml(cfg.title || "프로모 배너")}" style="object-position:${escapeHtml(cfg.imgPosition || "right center")};" decoding="async">` : ""}
        <div class="promo-banner-overlay" style="background:${escapeHtml(overlayBg)};"></div>
        <div class="promo-banner-content" style="${contentStyle}">
          <div class="promo-banner-title" style="color:${escapeHtml(cfg.titleColor || "#ffffff")}; font-size:${cfg.titleSize}px;">${escapeHtml(cfg.title || "")}</div>
          <div class="promo-banner-subtitle" style="color:${escapeHtml(cfg.subtitleColor || "#cccccc")}; font-size:${cfg.subtitleSize}px;">${escapeHtml(cfg.subtitle || "")}</div>
        </div>
      </a>
    `;
    targetContainer.insertAdjacentHTML("beforeend", cardHtml);
  });
}

export function loadBestSellerKeys() {
  try {
    const raw = JSON.parse(localStorage.getItem("vc_bestsellers") || "[]");
    return Array.isArray(raw) ? raw.map((k) => String(k || "").trim()).filter(Boolean) : [];
  } catch (e) {
    return [];
  }
}

export function saveBestSellerKeys(list) {
  try {
    localStorage.setItem("vc_bestsellers", JSON.stringify(Array.from(new Set(list))));
  } catch (e) {}
}

export function isGroupBestSeller(grp) {
  if (!grp) return false;
  if (grp.is_bestseller === true) return true;
  const saved = loadBestSellerKeys();
  return saved.includes(grp.groupKey) || saved.includes(String(grp.name || "").trim());
}

export function getAllBrandProductsInOrder() {
  const brandStore = window.VINTAGECORE_BRAND_PRODUCTS;
  const result = [];
  const seenKeys = new Set();

  if (brandStore && typeof brandStore === "object") {
    BRAND_ORDER.forEach((brand) => {
      const list = brandStore[brand];
      if (Array.isArray(list)) {
        list.forEach((item, idx) => {
          const normalizedBrand = resolveBrand({ ...item, brand });
          const key = `${normalizedBrand}__${item?.id ?? idx}`;
          if (seenKeys.has(key)) return;
          seenKeys.add(key);
          result.push({
            ...item,
            brand: normalizedBrand,
            id: item?.id ?? `brand_${normalizedBrand.replace(/\s+/g, "_")}_${idx + 1}`,
            is_sold_out: Boolean(item?.is_sold_out)
          });
        });
      }
    });
  }

  if (result.length === 0 && Array.isArray(window.VINTAGECORE_PRODUCTS)) {
    window.VINTAGECORE_PRODUCTS.forEach((item, idx) => {
      const b = resolveBrand(item);
      const key = `${b}__${item?.id ?? idx}`;
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      result.push({ ...item, brand: b, id: item?.id ?? `pjs_${idx + 1}`, is_sold_out: Boolean(item?.is_sold_out) });
    });
  }
  return result;
}

export function orderProductsByBrand(list) {
  const rankMap = new Map(BRAND_ORDER.map((b, i) => [b, i]));
  return [...(Array.isArray(list) ? list : [])].sort((a, b) => {
    const ra = rankMap.has(resolveBrand(a)) ? rankMap.get(resolveBrand(a)) : BRAND_ORDER.length;
    const rb = rankMap.has(resolveBrand(b)) ? rankMap.get(resolveBrand(b)) : BRAND_ORDER.length;
    return ra - rb;
  });
}

export function getProductsFingerprint(list) {
  return (Array.isArray(list) ? list : [])
    .map(
      (p) =>
        `${p.id ?? ""}:${p.name ?? ""}:${p.price ?? ""}:${p.size ?? ""}:${p.brand ?? ""}:${p.category ?? ""}:${p.img ?? ""}:${p.is_sold_out ? 1 : 0}:${p.is_bestseller ? 1 : 0}`
    )
    .join("|");
}

export function buildProductGroups(list) {
  const map = new Map();
  (Array.isArray(list) ? list : []).forEach((p, idx) => {
    const name = p?.name || `상품 ${idx + 1}`;
    const price = Number(p?.price || 0);
    const rawImg = p?.img || "";
    const images = parseImageList(rawImg);
    const img = images[0] || "";
    const brand = resolveBrand(p);
    const subtype = resolveItemSubtype(p);
    const key = `${brand}__${subtype}__${name}__${price}__${rawImg}`;
    if (!map.has(key)) {
      map.set(key, {
        groupKey: key || `grp_${idx}`,
        orderIndex: idx,
        name,
        brand,
        subtype,
        price,
        img,
        images,
        rawImg,
        is_bestseller: Boolean(p?.is_bestseller),
        variants: []
      });
    }
    if (p?.is_bestseller) map.get(key).is_bestseller = true;
    const rawSize = typeof p?.size === "string" ? p.size.trim() : (p?.size ? String(p.size) : "");
    map.get(key).variants.push({
      id: p?.id ?? `${idx + 1}`,
      name,
      price,
      size: rawSize || "FREE",
      img,
      is_sold_out: Boolean(p?.is_sold_out)
    });
  });
  return Array.from(map.values());
}

export function getSafeVariants(grp) {
  if (grp && Array.isArray(grp.variants) && grp.variants.length > 0) return grp.variants;
  return ["S", "M", "L", "XL", "2XL", "3XL"].map((sz, i) => ({
    id: `default_${i}`,
    name: grp?.name || "상품",
    price: Number(grp?.price || 0),
    size: sz,
    img: grp?.img || "",
    is_sold_out: false
  }));
}

export function getAvailableCount(grp) {
  return getSafeVariants(grp).filter((v) => !v.is_sold_out).length;
}

export function enrichProductWithLocalMeta(row) {
  const localMatches = getAllBrandProductsInOrder();
  const matched = localMatches.find(
    (m) =>
      (row?.id != null && String(m.id) === String(row.id)) ||
      (m.name && row?.name && String(m.name).trim() === String(row.name).trim())
  );
  return {
    ...row,
    brand: row?.brand ? resolveBrand(row) : (matched ? resolveBrand(matched) : resolveBrand(row)),
    category: row?.category ? normalizeSubtype(row.category) : (matched ? resolveItemSubtype(matched) : resolveItemSubtype(row)),
    img: row?.img || matched?.img || "",
    size: row?.size || matched?.size || "FREE",
    is_sold_out: Boolean(row?.is_sold_out)
  };
}

export async function loadProducts(options = {}, onAfterChange = null) {
  const { silent = false, forceGroupRebuild = false } = options;
  const { data, error } = await supabase.from("products").select("*").order("id", { ascending: true });

  let nextProducts = [];
  store.usingFallbackProducts = false;
  if (error) {
    safeConsoleError("PRODUCTS_FETCH", error);
    store.productsDbStatusNotice = `상품 조회 오류: ${error.message}`;
    nextProducts = [...store.products];
  } else {
    store.productsDbStatusNotice = "";
    nextProducts = orderProductsByBrand((Array.isArray(data) ? data : []).map(enrichProductWithLocalMeta));
  }

  refreshBrandAndSubtypeLists(nextProducts);
  renderBrandAndSubtypeControls();
  const nextFingerprint = getProductsFingerprint(nextProducts);
  const changed = forceGroupRebuild || nextFingerprint !== store.lastProductsFingerprint || store.groupedProducts.length === 0;
  store.products = nextProducts;
  store.lastProductsFingerprint = nextFingerprint;

  if (changed) {
    refreshBrandAndSubtypeLists(store.products);
    renderBrandAndSubtypeControls();
    store.groupedProducts = buildProductGroups(store.products);
    renderProducts();
    if (typeof onAfterChange === "function") onAfterChange({ silent });
  }
}

export function renderProducts() {
  if (!store.groupedProducts || store.groupedProducts.length === 0) {
    store.groupedProducts = buildProductGroups(store.products);
  }
  const list = document.getElementById("productList");
  const countLabel = document.getElementById("productCountLabel");
  if (!list) return;

  const rankMap = new Map(BRAND_ORDER.map((b, i) => [b, i]));
  const searchQuery = String(store.searchQuery || "").trim().toLowerCase();
  const searchTokens = searchQuery ? searchQuery.split(/\s+/).filter(Boolean) : [];

  let visibleGroups = store.groupedProducts.filter((g) => {
    const brandOk = store.currentBrandFilter === "ALL" || resolveBrand(g) === store.currentBrandFilter;
    const itemSub = resolveItemSubtype(g);
    const subOk = !store.currentSubtypeFilter || store.currentSubtypeFilter === "ALL" || itemSub === store.currentSubtypeFilter;
    if (!brandOk || !subOk) return false;
    if (searchTokens.length === 0) return true;
    const haystack = `${g.name || ""} ${resolveBrand(g)} ${itemSub} ${(g.variants || []).map((v) => v.name || "").join(" ")}`.toLowerCase();
    return searchTokens.every((token) => haystack.includes(token));
  });

  if (store.currentSortKey === "featured") {
    visibleGroups.sort(
      (a, b) =>
        (rankMap.get(resolveBrand(a)) ?? BRAND_ORDER.length) - (rankMap.get(resolveBrand(b)) ?? BRAND_ORDER.length) ||
        a.orderIndex - b.orderIndex
    );
  } else if (store.currentSortKey === "relevance" || store.currentSortKey === "date-asc") {
    visibleGroups.sort((a, b) => a.orderIndex - b.orderIndex);
  } else if (store.currentSortKey === "date-desc") {
    visibleGroups.sort((a, b) => b.orderIndex - a.orderIndex);
  } else if (store.currentSortKey === "bestseller") {
    visibleGroups.sort(
      (a, b) =>
        (isGroupBestSeller(b) ? 1 : 0) - (isGroupBestSeller(a) ? 1 : 0) ||
        getAvailableCount(b) - getAvailableCount(a) ||
        a.orderIndex - b.orderIndex
    );
  } else if (store.currentSortKey === "alpha-asc") {
    visibleGroups.sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  } else if (store.currentSortKey === "alpha-desc") {
    visibleGroups.sort((a, b) => b.name.localeCompare(a.name, "en", { sensitivity: "base" }));
  } else if (store.currentSortKey === "price-asc") {
    visibleGroups.sort((a, b) => Number(a.price) - Number(b.price) || a.orderIndex - b.orderIndex);
  } else if (store.currentSortKey === "price-desc") {
    visibleGroups.sort((a, b) => Number(b.price) - Number(a.price) || a.orderIndex - b.orderIndex);
  }

  if (countLabel) countLabel.innerText = `${visibleGroups.length} 제품`;

  if (visibleGroups.length === 0) {
    const filterLabel = searchQuery
      ? `검색어 "${store.searchQuery.trim()}"`
      : (store.currentBrandFilter === "ALL"
        ? (store.currentSubtypeFilter && store.currentSubtypeFilter !== "ALL" ? `전체 브랜드 · ${store.currentSubtypeFilter}` : "전체 상품")
        : (store.currentSubtypeFilter && store.currentSubtypeFilter !== "ALL" ? `${store.currentBrandFilter} · ${store.currentSubtypeFilter}` : store.currentBrandFilter));
    list.innerHTML = `
      <div style="grid-column:1 / -1; text-align:center; padding:3.5rem 1rem; color:#555; font-size:0.82rem;">
        <p style="font-weight:700; color:#000; margin-bottom:0.5rem;">[${escapeHtml(filterLabel)}]에 해당하는 상품이 없습니다.</p>
        <div style="display:inline-flex; gap:0.5rem; flex-wrap:wrap; justify-content:center; margin-top:0.75rem;">
          <button type="button" class="btn btn-sm" id="resetToAllProductsBtn">전체 상품 보기</button>
        </div>
      </div>
    `;
    document.getElementById("resetToAllProductsBtn")?.addEventListener("click", () => {
      window.resetProductSearch?.();
      window.selectBrandCategory("ALL", "ALL");
    });
  } else {
    list.innerHTML = visibleGroups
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

  const bestsellerListEl = document.getElementById("bestsellerList");
  if (bestsellerListEl) {
    const manualBestSellers = store.groupedProducts.filter((g) => isGroupBestSeller(g));
    const bestSellers =
      manualBestSellers.length > 0
        ? manualBestSellers
        : [...store.groupedProducts]
            .sort((a, b) => getAvailableCount(b) - getAvailableCount(a) || a.orderIndex - b.orderIndex)
            .slice(0, 4);

    bestsellerListEl.innerHTML = bestSellers
      .map((grp, rank) => {
        const idx = store.groupedProducts.indexOf(grp);
        const allSoldOut = getSafeVariants(grp).every((v) => v.is_sold_out);
        const safeImg = sanitizeUrl(grp.img);
        const safeName = escapeHtml(grp.name);
        return `
          <div class="product-card" role="button" tabindex="0" data-group-idx="${idx}">
            <div class="product-img">${safeImg ? `<img src="${escapeHtml(safeImg)}" alt="${safeName}" loading="lazy" decoding="async">` : "VINTAGECORE"}</div>
            <span class="bestseller-badge">BEST 0${rank + 1}</span>
            <h3>${safeName}</h3>
            <p class="product-price">₩${Number(grp.price).toLocaleString()}</p>
            ${allSoldOut ? '<p class="product-soldout-label">매진</p>' : ""}
          </div>
        `;
      })
      .join("");
  }
}
