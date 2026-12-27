import { supabase, store, safeConsoleError, fetchCustomsIdMapByUserIds } from "./supabase-client.js";
import {
  DEFAULT_PROMO_BANNER_ITEM,
  BRAND_ORDER,
  SUBTYPE_LIST,
  activeEditingBannerId,
  setActiveEditingBannerId,
  escapeHtml,
  sanitizeUrl,
  parseImageList,
  loadCustomBrands,
  saveCustomBrands,
  loadCustomSubtypes,
  saveCustomSubtypes,
  loadDeletedBrands,
  saveDeletedBrands,
  loadDeletedSubtypes,
  saveDeletedSubtypes,
  refreshBrandAndSubtypeLists,
  renderBrandAndSubtypeControls,
  normalizeBannerItem,
  loadPromoBannersList,
  savePromoBannersList,
  loadPromoBannerConfig,
  savePromoBannerConfig,
  renderPromoBanner,
  loadBestSellerKeys,
  saveBestSellerKeys,
  isGroupBestSeller,
  resolveBrand,
  normalizeSubtype,
  resolveItemSubtype,
  getSafeVariants,
  loadProducts,
  renderProducts
} from "./catalog.js";
import { syncOpenSizeModal, renderItemsListHtml } from "./cart-order.js";

const GH_ENC_STORAGE_KEY = "vc_gh_config_enc";
const GH_LEGACY_STORAGE_KEY = "vc_gh_config";
let sessionDecryptedGhToken = "";

function bytesToBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveAesGcmKey(passphrase, saltBytes) {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(String(passphrase)),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations: 250000,
      hash: "SHA-256"
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

async function encryptTokenWithPassphrase(plainToken, passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesGcmKey(passphrase, salt);
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(String(plainToken))
  );
  return {
    v: 1,
    alg: "PBKDF2-SHA256-AES-GCM-256",
    iter: 250000,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(cipherBuffer))
  };
}

async function decryptTokenWithPassphrase(encPayload, passphrase) {
  if (!encPayload || !encPayload.salt || !encPayload.iv || !encPayload.ct) {
    throw new Error("암호화된 토큰 데이터가 없습니다.");
  }
  const salt = base64ToBytes(encPayload.salt);
  const iv = base64ToBytes(encPayload.iv);
  const ct = base64ToBytes(encPayload.ct);
  const key = await deriveAesGcmKey(passphrase, salt);
  const plainBuffer = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
  return new TextDecoder().decode(plainBuffer);
}

function clearLegacyPlainGhConfig() {
  try {
    if (localStorage.getItem(GH_LEGACY_STORAGE_KEY)) {
      localStorage.removeItem(GH_LEGACY_STORAGE_KEY);
    }
  } catch (_) {}
}

export function clearSessionGhToken() {
  sessionDecryptedGhToken = "";
  const tokenInput = document.getElementById("ghToken");
  const passInput = document.getElementById("ghTokenPassphrase");
  if (tokenInput) tokenInput.value = "";
  if (passInput) passInput.value = "";
}

export async function loadGhConfig() {
  clearLegacyPlainGhConfig();
  try {
    const raw = localStorage.getItem(GH_ENC_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (document.getElementById("ghOwner") && parsed.owner) document.getElementById("ghOwner").value = parsed.owner;
    if (document.getElementById("ghRepo") && parsed.repo) document.getElementById("ghRepo").value = parsed.repo;
    if (document.getElementById("ghBranch") && parsed.branch) document.getElementById("ghBranch").value = parsed.branch;
    const statusEl = document.getElementById("ghStatusMsg");
    if (statusEl && parsed.enc) {
      statusEl.innerText = "AES-GCM 암호화 토큰 보관 중 (작업 시 암호 입력 또는 잠금 해제)";
    }
  } catch (e) {
    safeConsoleError("GH_CONFIG_LOAD", e);
  }
}

async function saveEncryptedGhConfig({ owner, repo, branch, token, passphrase }) {
  const cleanToken = String(token || "").replace(/[^ -~]/g, "").trim();
  const cleanPass = String(passphrase || "");
  if (cleanToken && cleanPass.length < 4) {
    throw new Error("토큰 암호화용 잠금 암호를 4자 이상 입력해 주세요.");
  }

  let encObj = null;
  if (cleanToken) {
    encObj = await encryptTokenWithPassphrase(cleanToken, cleanPass);
    sessionDecryptedGhToken = cleanToken;
  } else {
    try {
      const prev = JSON.parse(localStorage.getItem(GH_ENC_STORAGE_KEY) || "{}");
      if (prev.enc) encObj = prev.enc;
    } catch (_) {}
  }

  const record = {
    owner: String(owner || "").trim(),
    repo: String(repo || "").trim(),
    branch: String(branch || "main").trim() || "main",
    enc: encObj,
    updatedAt: new Date().toISOString()
  };
  localStorage.setItem(GH_ENC_STORAGE_KEY, JSON.stringify(record));
}

async function resolveGhTokenForAction(passphraseOverride = "") {
  const typedToken = String(document.getElementById("ghToken")?.value || "").replace(/[^ -~]/g, "").trim();
  const typedPass = String(passphraseOverride || document.getElementById("ghTokenPassphrase")?.value || "");

  if (typedToken) {
    sessionDecryptedGhToken = typedToken;
    return typedToken;
  }
  if (sessionDecryptedGhToken) {
    return sessionDecryptedGhToken;
  }

  const raw = localStorage.getItem(GH_ENC_STORAGE_KEY);
  if (!raw) return "";
  const parsed = JSON.parse(raw);
  if (!parsed || !parsed.enc) return "";

  const pass = typedPass || prompt("저장된 GitHub 토큰을 복호화할 암호를 입력하세요:");
  if (!pass) {
    throw new Error("암호 입력이 취소되었습니다.");
  }
  const plain = await decryptTokenWithPassphrase(parsed.enc, pass);
  sessionDecryptedGhToken = plain;
  return plain;
}

async function getGhConfig() {
  const owner = (document.getElementById("ghOwner")?.value || "").trim();
  const repo = (document.getElementById("ghRepo")?.value || "").trim();
  const branch = (document.getElementById("ghBranch")?.value || "main").trim() || "main";
  const typedToken = String(document.getElementById("ghToken")?.value || "").replace(/[^ -~]/g, "").trim();
  const passphrase = String(document.getElementById("ghTokenPassphrase")?.value || "");

  if (typedToken && passphrase) {
    await saveEncryptedGhConfig({ owner, repo, branch, token: typedToken, passphrase });
  } else {
    const existing = (() => {
      try {
        return JSON.parse(localStorage.getItem(GH_ENC_STORAGE_KEY) || "{}");
      } catch (_) {
        return {};
      }
    })();
    localStorage.setItem(
      GH_ENC_STORAGE_KEY,
      JSON.stringify({
        owner,
        repo,
        branch,
        enc: existing.enc || null,
        updatedAt: new Date().toISOString()
      })
    );
  }

  const token = await resolveGhTokenForAction(passphrase);
  return { owner, repo, branch, token };
}

function renderAdminBannerList() {
  const listEl = document.getElementById("adminBannerList");
  if (!listEl) return;
  const banners = loadPromoBannersList();
  if (!banners.some((b) => b.id === activeEditingBannerId)) {
    setActiveEditingBannerId(banners[0]?.id || "banner-1");
  }
  const posLabelMap = {
    "after-hero": "히어로 아래",
    "after-bestseller": "베스트셀러 아래",
    "after-products": "전체상품 아래"
  };
  listEl.innerHTML = banners
    .map((b, idx) => {
      const isActive = b.id === activeEditingBannerId;
      return `
        <div class="admin-banner-list-item ${isActive ? "active" : ""}" data-banner-select-id="${escapeHtml(b.id)}">
          <div class="admin-banner-list-meta">
            <span class="admin-banner-list-title">#${idx + 1} ${escapeHtml(b.title || "(제목 없음)")} ${b.enabled === false ? "[숨김]" : "[노출]"}</span>
            <span class="admin-banner-list-sub">${escapeHtml(posLabelMap[b.position] || b.position)} · ${escapeHtml(b.textAlign || "left")} · ${escapeHtml(b.subtitle || "")}</span>
          </div>
          <div class="admin-action-row">
            <button type="button" class="btn btn-outline btn-sm move-banner-btn" data-banner-id="${escapeHtml(b.id)}" data-dir="-1" ${idx === 0 ? "disabled" : ""}>↑</button>
            <button type="button" class="btn btn-outline btn-sm move-banner-btn" data-banner-id="${escapeHtml(b.id)}" data-dir="1" ${idx === banners.length - 1 ? "disabled" : ""}>↓</button>
            <button type="button" class="btn btn-danger btn-sm delete-banner-btn" data-banner-id="${escapeHtml(b.id)}" ${banners.length <= 1 ? "disabled" : ""}>삭제</button>
          </div>
        </div>
      `;
    })
    .join("");
}

export function populateAdminBannerForm() {
  renderAdminBannerList();
  const cfg = loadPromoBannerConfig();
  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val;
  };
  const enabledEl = document.getElementById("adminBannerEnabled");
  if (enabledEl) enabledEl.checked = cfg.enabled !== false;
  setVal("adminBannerTitle", cfg.title || "");
  setVal("adminBannerSubtitle", cfg.subtitle || "");
  setVal("adminBannerTitleColor", cfg.titleColor || "#ffffff");
  setVal("adminBannerSubtitleColor", cfg.subtitleColor || "#cccccc");
  setVal("adminBannerBgColor", cfg.bgColor || "#0b0b0b");
  setVal("adminBannerTitleSize", cfg.titleSize || 26);
  setVal("adminBannerSubtitleSize", cfg.subtitleSize || 15);
  setVal("adminBannerImgPath", cfg.img || "");
  setVal("adminBannerLink", cfg.link || "");
  setVal("adminBannerPosition", cfg.position || "after-bestseller");
  setVal("adminBannerTextAlign", cfg.textAlign || "left");
  setVal("adminBannerImgPos", cfg.imgPosition || "right center");

  const preview = document.getElementById("adminBannerImgPreview");
  if (preview) {
    const sUrl = sanitizeUrl(cfg.img) || (String(cfg.img || "").startsWith("data:image/") ? String(cfg.img) : "");
    preview.innerHTML = sUrl
      ? `<img src="${escapeHtml(sUrl)}" alt="배너 미리보기" style="width:100%; height:100%; object-fit:cover;">`
      : "미리보기";
  }
}

async function addNewAdminBanner() {
  if (!ensureAdminGate()) return alert("권한이 없습니다.");
  const list = loadPromoBannersList();
  const newId = `banner-${Date.now()}`;
  list.push(
    normalizeBannerItem(
      {
        ...DEFAULT_PROMO_BANNER_ITEM,
        id: newId,
        title: `새 프로모 배너 ${list.length + 1}`,
        subtitle: "추가 배너 안내 문구를 입력하세요",
        position: "after-bestseller"
      },
      list.length
    )
  );
  const res = await savePromoBannersList(list);
  setActiveEditingBannerId(newId);
  populateAdminBannerForm();
  renderPromoBanner();
  if (!res?.ok) alert(`Supabase 저장 실패: ${res?.error || "오류"}`);
}

async function deleteAdminBanner(bannerId) {
  if (!ensureAdminGate()) return alert("권한이 없습니다.");
  let list = loadPromoBannersList();
  if (list.length <= 1) return alert("최소 1개의 배너는 유지되어야 합니다.");
  if (!confirm("선택한 배너를 삭제하시겠습니까?")) return;
  list = list.filter((b) => b.id !== bannerId);
  const res = await savePromoBannersList(list, [bannerId]);
  if (activeEditingBannerId === bannerId) setActiveEditingBannerId(list[0]?.id || "banner-1");
  populateAdminBannerForm();
  renderPromoBanner();
  if (!res?.ok) alert(`Supabase 삭제 실패: ${res?.error || "오류"}`);
}

async function moveAdminBanner(bannerId, dir) {
  if (!ensureAdminGate()) return alert("권한이 없습니다.");
  const list = loadPromoBannersList();
  const idx = list.findIndex((b) => b.id === bannerId);
  const targetIdx = idx + Number(dir || 0);
  if (idx < 0 || targetIdx < 0 || targetIdx >= list.length) return;
  const tmp = list[idx];
  list[idx] = list[targetIdx];
  list[targetIdx] = tmp;
  const res = await savePromoBannersList(list);
  populateAdminBannerForm();
  renderPromoBanner();
  if (!res?.ok) alert(`Supabase 순서 저장 실패: ${res?.error || "오류"}`);
}

async function saveAdminBannerFromForm() {
  if (!ensureAdminGate()) return alert("권한이 없습니다.");
  const res = await savePromoBannerConfig({
    id: activeEditingBannerId || "banner-1",
    enabled: Boolean(document.getElementById("adminBannerEnabled")?.checked),
    title: (document.getElementById("adminBannerTitle")?.value || "").trim(),
    subtitle: (document.getElementById("adminBannerSubtitle")?.value || "").trim(),
    titleColor: document.getElementById("adminBannerTitleColor")?.value || "#ffffff",
    subtitleColor: document.getElementById("adminBannerSubtitleColor")?.value || "#cccccc",
    bgColor: document.getElementById("adminBannerBgColor")?.value || "#0b0b0b",
    titleSize: Number(document.getElementById("adminBannerTitleSize")?.value || 26),
    subtitleSize: Number(document.getElementById("adminBannerSubtitleSize")?.value || 15),
    img: (document.getElementById("adminBannerImgPath")?.value || "").trim(),
    link: (document.getElementById("adminBannerLink")?.value || "").trim(),
    position: document.getElementById("adminBannerPosition")?.value || "after-bestseller",
    textAlign: document.getElementById("adminBannerTextAlign")?.value || "left",
    imgPosition: document.getElementById("adminBannerImgPos")?.value || "right center"
  });
  renderAdminBannerList();
  renderPromoBanner();
  if (res?.ok) alert("배너 설정이 Supabase에 저장되었습니다.");
  else alert(`Supabase 저장 실패: ${res?.error || "오류"}`);
}

async function resetAdminBannerToDefault() {
  if (!ensureAdminGate()) return alert("권한이 없습니다.");
  if (!confirm("현재 선택된 배너를 기본값으로 초기화하시겠습니까?")) return;
  const res = await savePromoBannerConfig({ ...DEFAULT_PROMO_BANNER_ITEM, id: activeEditingBannerId || "banner-1" });
  populateAdminBannerForm();
  renderPromoBanner();
  if (!res?.ok) alert(`Supabase 초기화 저장 실패: ${res?.error || "오류"}`);
}

function handleAdminBannerFileChange(event) {
  const file = event.target?.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    const dataUrl = String(e.target?.result || "");
    const pathInput = document.getElementById("adminBannerImgPath");
    if (pathInput) pathInput.value = dataUrl;
    const preview = document.getElementById("adminBannerImgPreview");
    if (preview) {
      preview.innerHTML = `<img src="${escapeHtml(dataUrl)}" alt="배너 미리보기" style="width:100%; height:100%; object-fit:cover;">`;
    }
  };
  reader.readAsDataURL(file);
  event.target.value = "";
}

function brandToFolderSlug(brandName) {
  return String(brandName || "other")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function formatBrandProductsJs(brandName, items) {
  const upperBrand = String(brandName || "BAPE").trim().toUpperCase();
  return `// brands/${brandToFolderSlug(upperBrand)}/products.js\nwindow.VINTAGECORE_BRAND_PRODUCTS = window.VINTAGECORE_BRAND_PRODUCTS || {};\nwindow.VINTAGECORE_BRAND_PRODUCTS[${JSON.stringify(upperBrand)}] = ${JSON.stringify(items, null, 2)};\n`;
}

function syncBrandJsPreview(brandName) {
  const targetBrand = brandName || document.getElementById("adminProdBrand")?.value || "BAPE";
  const textarea = document.getElementById("adminBrandJsOutput");
  if (!textarea) return;
  const items = store.products
    .filter((p) => resolveBrand(p) === targetBrand)
    .map((p, i) => ({
      id: Number.isFinite(Number(p.id)) ? Number(p.id) : 300 + i,
      category: resolveItemSubtype(p),
      name: String(p.name || ""),
      price: Number(p.price || 0),
      size: String(p.size || "FREE"),
      img: String(p.img || ""),
      is_sold_out: Boolean(p.is_sold_out)
    }));
  textarea.value = formatBrandProductsJs(targetBrand, items);
}

function renderAddImageOrderUI() {
  const previewEl = document.getElementById("adminImgPreview");
  const pathInput = document.getElementById("adminProdImagePath");
  if (pathInput) pathInput.value = store.addImageOrderList.map((item) => item.path).join(", ");
  if (!previewEl) return;
  if (store.addImageOrderList.length === 0) {
    previewEl.innerHTML = "미리보기";
    return;
  }
  previewEl.className = "admin-img-order-list";
  previewEl.innerHTML = store.addImageOrderList
    .map((item, idx) => {
      const rawPreview = String(item.previewUrl || "");
      const sUrl = sanitizeUrl(rawPreview) || (isImageDataUrl(rawPreview) ? rawPreview : "") || sanitizeUrl(item.path);
      return `
        <div class="admin-img-order-item ${idx === 0 ? "is-primary" : ""}">
          <div class="admin-img-order-badge ${idx === 0 ? "" : "sub"}">${idx === 0 ? "대표 (1)" : idx + 1}</div>
          <div class="admin-img-order-thumb">${sUrl ? `<img src="${escapeHtml(sUrl)}" alt="${escapeHtml(item.path)}">` : "IMG"}</div>
          <div class="admin-img-order-actions">
            <button type="button" class="admin-img-order-btn move-add-img-btn" data-idx="${idx}" data-dir="-1" ${idx === 0 ? "disabled" : ""}>←</button>
            <button type="button" class="admin-img-order-btn move-add-img-btn" data-idx="${idx}" data-dir="1" ${idx === store.addImageOrderList.length - 1 ? "disabled" : ""}>→</button>
            <button type="button" class="admin-img-order-btn del remove-add-img-btn" data-idx="${idx}">×</button>
          </div>
        </div>
      `;
    })
    .join("");
}

function renderEditImageOrderUI(groupIndex) {
  const box = document.querySelector(`[data-group-edit-box="${groupIndex}"]`);
  if (!box) return;
  const listEl = box.querySelector(".edit-img-order-list");
  const pathInput = box.querySelector(".edit-grp-img");
  if (pathInput) pathInput.value = store.editImageOrderList.map((item) => item.path).join(", ");
  if (!listEl) return;
  if (store.editImageOrderList.length === 0) {
    listEl.innerHTML = '<span style="font-size:0.72rem; color:#777;">등록된 이미지가 없습니다.</span>';
    return;
  }
  listEl.innerHTML = store.editImageOrderList
    .map((item, idx) => {
      const rawPreview = String(item.previewUrl || "");
      const sUrl = sanitizeUrl(rawPreview) || (isImageDataUrl(rawPreview) ? rawPreview : "") || sanitizeUrl(item.path);
      return `
        <div class="admin-img-order-item ${idx === 0 ? "is-primary" : ""}">
          <div class="admin-img-order-badge ${idx === 0 ? "" : "sub"}">${idx === 0 ? "대표 (1)" : idx + 1}</div>
          <div class="admin-img-order-thumb">${sUrl ? `<img src="${escapeHtml(sUrl)}" alt="${escapeHtml(item.path)}">` : "IMG"}</div>
          <div class="admin-img-order-actions">
            <button type="button" class="admin-img-order-btn move-edit-img-btn" data-group-idx="${groupIndex}" data-idx="${idx}" data-dir="-1" ${idx === 0 ? "disabled" : ""}>←</button>
            <button type="button" class="admin-img-order-btn move-edit-img-btn" data-group-idx="${groupIndex}" data-idx="${idx}" data-dir="1" ${idx === store.editImageOrderList.length - 1 ? "disabled" : ""}>→</button>
            <button type="button" class="admin-img-order-btn del remove-edit-img-btn" data-group-idx="${groupIndex}" data-idx="${idx}">×</button>
          </div>
        </div>
      `;
    })
    .join("");
}

function isImageDataUrl(value) {
  return typeof value === "string" && value.startsWith("data:image/");
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(String(e.target?.result || ""));
    reader.onerror = () => reject(new Error(`${file.name || "파일"}을(를) 읽지 못했습니다.`));
    reader.readAsDataURL(file);
  });
}

function compressImageDataUrl(dataUrl, maxSide = 1600, quality = 0.85) {
  return new Promise((resolve) => {
    if (typeof document === "undefined") return resolve("");
    const img = new Image();
    img.onload = () => {
      try {
        const srcW = img.naturalWidth || img.width || 1;
        const srcH = img.naturalHeight || img.height || 1;
        const scale = Math.min(1, maxSide / Math.max(srcW, srcH));
        const w = Math.max(1, Math.round(srcW * scale));
        const h = Math.max(1, Math.round(srcH * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve("");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      } catch (_) {
        resolve("");
      }
    };
    img.onerror = () => resolve("");
    img.src = dataUrl;
  });
}

async function prepareProductImageFile(file) {
  const rawDataUrl = await readFileAsDataUrl(file);
  const compressed = await compressImageDataUrl(rawDataUrl);
  const fallbackAllowed = /^data:image\/(jpeg|jpg|png|webp|gif);/i.test(rawDataUrl);
  if (!compressed && !fallbackAllowed) {
    throw new Error("이 사진 형식은 브라우저에서 변환할 수 없습니다. JPG 또는 PNG로 올려 주세요.");
  }
  const dataUrl = compressed || rawDataUrl;
  const safeName = (file.name || "product.jpg").replace(/[^a-zA-Z0-9._-]/g, "-");
  const rawExt = (safeName.includes(".") ? safeName.split(".").pop().toLowerCase() : "jpg").replace(/[^a-z0-9]/g, "");
  const ext = compressed ? "jpg" : (rawExt || "jpg");
  const unique = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  return { dataUrl, fileName: `img-${unique}.${ext}` };
}

async function buildProductImageEntry(file, brand) {
  if (file.type && !file.type.startsWith("image/")) {
    throw new Error(`${file.name || "선택한 파일"}은(는) 이미지가 아닙니다.`);
  }
  const { dataUrl, fileName } = await prepareProductImageFile(file);
  const autoPath = `brands/${brandToFolderSlug(brand)}/${fileName}`;
  return { path: autoPath, previewUrl: dataUrl, isNew: true };
}

async function handleAdminImageFileChange(event) {
  const files = Array.from(event.target?.files || []);
  const brand = document.getElementById("adminProdBrand")?.value || "BAPE";
  const previewEl = document.getElementById("adminImgPreview");
  event.target.value = "";
  if (files.length === 0) return;
  if (previewEl) previewEl.innerText = "이미지 준비 중...";
  for (const file of files) {
    try {
      const entry = await buildProductImageEntry(file, brand);
      store.addImageOrderList.push(entry);
      store.pendingUploadedImages.push({ filePath: entry.path, dataUrl: entry.previewUrl });
      renderAddImageOrderUI();
    } catch (err) {
      alert(`이미지 준비 실패: ${err.message}`);
    }
  }
  renderAddImageOrderUI();
}

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function buildGhHeaders(token) {
  const cleanToken = String(token || "").replace(/\s+/g, "").trim();
  const scheme = cleanToken.startsWith("github_pat_") ? "Bearer" : "token";
  return {
    Authorization: `${scheme} ${cleanToken}`,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json"
  };
}

function collectPendingImageItems() {
  const items = [
    ...(store.addImageOrderList || []),
    ...(store.editImageOrderList || []),
    ...(store.pendingUploadedImages || []).map((u) => ({ path: u.filePath, previewUrl: u.dataUrl }))
  ];
  return items.filter((item) => isImageDataUrl(item.previewUrl || item.dataUrl));
}

async function uploadPendingImagesToGithub({ owner, repo, branch, token, brand, rawImgPath, statusEl, items, mapByIndex = false }) {
  const pathList = parseImageList(rawImgPath || "");
  const source = Array.isArray(items) ? items : collectPendingImageItems();
  const fallbackDir = `brands/${brandToFolderSlug(brand)}`;
  const uploads = [];
  const seenPaths = new Set();
  source.forEach((item, idx) => {
    const dataUrl = String(item.dataUrl || item.previewUrl || "");
    if (!isImageDataUrl(dataUrl) || !dataUrl.includes(",")) return;
    const declared = String(item.filePath || item.path || "").trim();
    let targetPath = declared && !declared.startsWith("data:") ? declared : "";
    if (mapByIndex && pathList.length > 0) {
      if (targetPath && pathList.includes(targetPath)) {
        // keep declared path
      } else if (pathList[idx] && !isImageDataUrl(pathList[idx])) {
        targetPath = pathList[idx];
      }
    }
    if (!targetPath) targetPath = `${fallbackDir}/${Date.now().toString(36)}-${idx + 1}.jpg`;
    if (seenPaths.has(targetPath)) return;
    seenPaths.add(targetPath);
    uploads.push({ filePath: targetPath, base64: dataUrl.slice(dataUrl.indexOf(",") + 1) });
  });
  if (uploads.length === 0) return { uploaded: [], skippedReason: "업로드할 이미지 파일 데이터가 없습니다." };
  const uploadedNames = [];
  for (const up of uploads) {
    if (statusEl) statusEl.innerText = `${up.filePath} 이미지 업로드 중...`;
    await upsertGithubFile({
      owner,
      repo,
      branch,
      token,
      filePath: up.filePath,
      base64Content: up.base64,
      commitMessage: `Add product image ${up.filePath}`
    });
    uploadedNames.push(up.filePath);
  }
  return { uploaded: uploadedNames, skippedReason: "" };
}

async function upsertGithubFile({ owner, repo, branch, token, filePath, base64Content, commitMessage }) {
  const cleanOwner = String(owner || "").trim();
  const cleanRepo = String(repo || "").trim();
  const cleanBranch = String(branch || "main").trim() || "main";
  const cleanToken = String(token || "").replace(/[^ -~]/g, "").trim();
  const cleanPath = String(filePath || "").replace(/^\/+/, "");
  if (!cleanToken) throw new Error("유효한 토큰을 입력하거나 암호를 해제해 주세요.");
  if (!cleanPath) throw new Error("업로드할 파일 경로가 비어 있습니다.");

  const apiBase = `https://api.github.com/repos/${encodeURIComponent(cleanOwner)}/${encodeURIComponent(cleanRepo)}/contents/${cleanPath.split("/").map(encodeURIComponent).join("/")}`;
  const headers = buildGhHeaders(cleanToken);

  let sha;
  const getRes = await fetch(`${apiBase}?ref=${encodeURIComponent(cleanBranch)}`, { headers });
  if (getRes.ok) {
    const existing = await getRes.json();
    if (existing && existing.sha) sha = existing.sha;
  }

  const body = { message: commitMessage, content: base64Content, branch: cleanBranch };
  if (sha) body.sha = sha;

  const putRes = await fetch(apiBase, { method: "PUT", headers, body: JSON.stringify(body) });
  const resJson = await putRes.json().catch(() => ({}));
  if (!putRes.ok) throw new Error(resJson.message || `API 오류 (${putRes.status})`);
  return resJson;
}

async function addAdminProductEntries() {
  if (typeof window.syncAuthState === "function") await window.syncAuthState();
  if (!store.currentUser || !store.adminProfile) return alert("권한이 없습니다.");

  const brand = document.getElementById("adminProdBrand")?.value || "BAPE";
  const name = (document.getElementById("adminProdName")?.value || "").trim();
  const price = Math.max(0, Number(document.getElementById("adminProdPrice")?.value || 0));
  const rawSizes = (document.getElementById("adminProdSizes")?.value || "FREE")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const sizes = rawSizes.length > 0 ? rawSizes : ["FREE"];
  const pathInput = document.getElementById("adminProdImagePath");
  let imgPath = (pathInput?.value || "").trim();
  const pendingItems = (store.addImageOrderList || []).filter((item) => isImageDataUrl(item.previewUrl));
  if (!imgPath && pendingItems.length > 0) {
    imgPath = pendingItems.map((item) => item.path).join(", ");
    if (pathInput) pathInput.value = imgPath;
  }
  if (!name) return alert("상품명을 입력해 주세요.");

  const statusEl = document.getElementById("ghStatusMsg");
  let ghCfg = { owner: "", repo: "", branch: "main", token: "" };
  let ghConfigError = "";
  try {
    ghCfg = await getGhConfig();
  } catch (ghErr) {
    ghConfigError = ghErr.message;
  }
  let ghSummary = "저장소 연동 생략(암호/토큰 미입력)";

  if (pendingItems.length > 0) {
    if (!ghCfg.owner || !ghCfg.repo || !ghCfg.token) {
      return alert(
        `상품 사진을 올리려면 저장소 동기화 설정이 필요합니다. Owner, Repository, 토큰과 암호를 확인해 주세요.${ghConfigError ? ` (${ghConfigError})` : ""}`
      );
    }
    try {
      if (statusEl) statusEl.innerText = "상품 사진 업로드 준비 중...";
      const imgRes = await uploadPendingImagesToGithub({
        owner: ghCfg.owner,
        repo: ghCfg.repo,
        branch: ghCfg.branch,
        token: ghCfg.token,
        brand,
        rawImgPath: imgPath,
        statusEl,
        items: pendingItems,
        mapByIndex: true
      });
      ghSummary = `이미지 ${imgRes.uploaded.length}장 업로드`;
      if (!imgPath) {
        imgPath = imgRes.uploaded.join(", ");
        if (pathInput) pathInput.value = imgPath;
      }
    } catch (ghErr) {
      if (statusEl) statusEl.innerText = `이미지 업로드 실패: ${ghErr.message}`;
      return alert(`이미지 업로드에 실패하여 상품을 등록하지 않았습니다: ${ghErr.message}`);
    }
  }

  const category = normalizeSubtype(document.getElementById("adminProdCategory")?.value || "HOODIES");
  let insRes = await supabase
    .from("products")
    .insert(sizes.map((sz) => ({ brand, category, name, price, size: sz, img: imgPath, is_sold_out: false })))
    .select("*");

  if (insRes.error && /column|schema cache|brand|category/i.test(insRes.error.message || "")) {
    insRes = await supabase
      .from("products")
      .insert(sizes.map((sz) => ({ name, price, size: sz, img: imgPath, is_sold_out: false })))
      .select("*");
  }

  if (insRes.error || !Array.isArray(insRes.data) || insRes.data.length === 0) {
    return alert(`상품 등록 실패: ${insRes.error?.message || "저장된 행이 없습니다."}`);
  }

  await loadProducts({ forceGroupRebuild: true }, () => {
    syncOpenSizeModal();
    renderAdminStockList();
  });
  syncBrandJsPreview(brand);
  document.getElementById("adminProdName").value = "";
  store.addImageOrderList = [];
  store.pendingUploadedImages = [];
  store.pendingUploadedImageDataUrl = "";
  store.pendingUploadedFileName = "";
  renderAddImageOrderUI();

  if (ghCfg.owner && ghCfg.repo && ghCfg.token) {
    try {
      const jsPath = `brands/${brandToFolderSlug(brand)}/products.js`;
      const jsCode = document.getElementById("adminBrandJsOutput")?.value || "";
      if (statusEl) statusEl.innerText = `${jsPath} 커밋 중...`;
      await upsertGithubFile({
        owner: ghCfg.owner,
        repo: ghCfg.repo,
        branch: ghCfg.branch,
        token: ghCfg.token,
        filePath: jsPath,
        base64Content: utf8ToBase64(jsCode),
        commitMessage: `Update ${jsPath} from VintageCore`
      });
      const parts = [];
      if (!ghSummary.startsWith("저장소 연동 생략")) parts.push(ghSummary);
      parts.push(`${jsPath} 반영`);
      ghSummary = parts.join(" / ");
      if (statusEl) statusEl.innerText = `완료: ${ghSummary}`;
    } catch (ghErr) {
      ghSummary = `저장소 반영 오류: ${ghErr.message}`;
      if (statusEl) statusEl.innerText = ghSummary;
    }
  }

  alert(`${name} (${sizes.join(", ")}) 등록 완료 (${insRes.data.length}건)\n- ${ghSummary}`);
}

async function copyBrandJsCode() {
  const textarea = document.getElementById("adminBrandJsOutput");
  if (!textarea || !textarea.value) return;
  try {
    await navigator.clipboard.writeText(textarea.value);
  } catch (e) {
    textarea.select();
    document.execCommand("copy");
  }
  alert("products.js 코드가 복사되었습니다.");
}

function downloadBrandJsCode() {
  const brand = document.getElementById("adminProdBrand")?.value || "BAPE";
  syncBrandJsPreview(brand);
  const textarea = document.getElementById("adminBrandJsOutput");
  if (!textarea) return;
  const blob = new Blob([textarea.value], { type: "application/javascript;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "products.js";
  a.click();
  URL.revokeObjectURL(url);
}

async function pushBrandJsToGithub() {
  if (typeof window.syncAuthState === "function") await window.syncAuthState();
  if (!store.currentUser || !store.adminProfile) return alert("권한이 없습니다.");
  const statusEl = document.getElementById("ghStatusMsg");
  try {
    const { owner, repo, branch, token } = await getGhConfig();
    if (!owner || !repo || !token) return alert("Owner, Repository, Token(또는 암호)을 확인해 주세요.");
    const brand = document.getElementById("adminProdBrand")?.value || "BAPE";
    syncBrandJsPreview(brand);
    const code = document.getElementById("adminBrandJsOutput")?.value || "";
    const filePath = `brands/${brandToFolderSlug(brand)}/products.js`;
    if (statusEl) statusEl.innerText = `${filePath} 커밋 중...`;
    await upsertGithubFile({
      owner,
      repo,
      branch,
      token,
      filePath,
      base64Content: utf8ToBase64(code),
      commitMessage: `Update ${filePath}`
    });
    if (statusEl) statusEl.innerText = `완료: ${filePath} 반영됨`;
    alert(`${filePath}가 반영되었습니다.`);
  } catch (err) {
    if (statusEl) statusEl.innerText = `실패: ${err.message}`;
    alert(`반영 실패: ${err.message}`);
  }
}

async function pushSelectedImageToGithub() {
  if (typeof window.syncAuthState === "function") await window.syncAuthState();
  if (!store.currentUser || !store.adminProfile) return alert("권한이 없습니다.");
  const statusEl = document.getElementById("ghStatusMsg");
  try {
    const { owner, repo, branch, token } = await getGhConfig();
    if (!owner || !repo || !token) return alert("Owner, Repository, Token(또는 암호)을 확인해 주세요.");
    const brand = document.getElementById("adminProdBrand")?.value || "BAPE";
    const result = await uploadPendingImagesToGithub({
      owner,
      repo,
      branch,
      token,
      brand,
      rawImgPath: document.getElementById("adminProdImagePath")?.value || "",
      statusEl,
      items: collectPendingImageItems(),
      mapByIndex: true
    });
    if (result.uploaded.length === 0) return alert(result.skippedReason);
    if (statusEl) statusEl.innerText = `완료 (${result.uploaded.length}장): ${result.uploaded.join(", ")}`;
    alert(`총 ${result.uploaded.length}장의 이미지가 업로드되었습니다.`);
  } catch (err) {
    if (statusEl) statusEl.innerText = `실패: ${err.message}`;
    alert(`업로드 실패: ${err.message}`);
  }
}

function buildUpdatedIndexHtmlSnapshot() {
  const clone = document.documentElement.cloneNode(true);
  const adminClone = clone.querySelector("#admin");
  if (adminClone) {
    adminClone.innerHTML = "";
    adminClone.classList.remove("active");
    adminClone.removeAttribute("data-mounted");
    adminClone.setAttribute("aria-hidden", "true");
  }
  clone.classList.remove("modal-open");
  if (clone.querySelector("body")) clone.querySelector("body").classList.remove("modal-open", "drawer-open");
  clone.querySelector("#noticeOverlay")?.classList.add("hidden");
  clone.querySelector("#sizeModalOverlay")?.classList.add("hidden");

  const docOwner = clone.ownerDocument || document;
  const seedScript = clone.querySelector("#vcPersistedCatalogSeed") || docOwner.createElement("script");
  seedScript.id = "vcPersistedCatalogSeed";
  seedScript.textContent = `window.__VC_PERSISTED_CATALOG__ = ${JSON.stringify({
    brands: BRAND_ORDER,
    subtypes: SUBTYPE_LIST,
    deletedBrands: loadDeletedBrands()
  })};`;
  clone.querySelector("head")?.appendChild(seedScript);
  return "<!DOCTYPE html>\n" + clone.outerHTML;
}

const VERCEL_SECURITY_CONFIG_JSON =
  JSON.stringify(
    {
      headers: [
        {
          source: "/(.*)",
          headers: [
            { key: "X-Content-Type-Options", value: "nosniff" },
            { key: "X-Frame-Options", value: "DENY" },
            { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
            { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
            { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
            {
              key: "Content-Security-Policy",
              value:
                "default-src 'self' https://esm.sh https://*.supabase.co; script-src 'self' https://esm.sh; style-src 'self' 'unsafe-inline'; img-src 'self' data: https: blob:; connect-src 'self' https://esm.sh https://*.supabase.co wss://*.supabase.co https://api.github.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none';"
            }
          ]
        },
        {
          source: "/banner1.webp",
          headers: [{ key: "Cache-Control", value: "public, max-age=2592000" }]
        },
        {
          source: "/banner2.webp",
          headers: [{ key: "Cache-Control", value: "public, max-age=2592000" }]
        },
        {
          source: "/banner3.webp",
          headers: [{ key: "Cache-Control", value: "public, max-age=2592000" }]
        }
      ],
      redirects: [
        { source: "/README.md", destination: "/", permanent: false },
        { source: "/supabase_promo_banners.sql", destination: "/", permanent: false }
      ]
    },
    null,
    2
  ) + "\n";

function downloadVercelJsonFile() {
  const blob = new Blob([VERCEL_SECURITY_CONFIG_JSON], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "vercel.json";
  a.click();
  URL.revokeObjectURL(url);
}

async function pushVercelJsonToGithub() {
  if (typeof window.syncAuthState === "function") await window.syncAuthState();
  if (!store.currentUser || !store.adminProfile) return alert("권한이 없습니다.");
  const statusEl = document.getElementById("vercelJsonStatusMsg");
  try {
    const { owner, repo, branch, token } = await getGhConfig();
    if (!owner || !repo || !token) return alert("Owner, Repository, Token(또는 암호)을 확인해 주세요.");
    if (statusEl) statusEl.innerText = "vercel.json 커밋 중...";
    await upsertGithubFile({
      owner,
      repo,
      branch,
      token,
      filePath: "vercel.json",
      base64Content: utf8ToBase64(VERCEL_SECURITY_CONFIG_JSON),
      commitMessage: "Add security headers in vercel.json"
    });
    if (statusEl) statusEl.innerText = "완료: vercel.json 반영됨";
    alert("vercel.json이 반영되었습니다.");
  } catch (err) {
    if (statusEl) statusEl.innerText = `실패: ${err.message}`;
    alert(`반영 실패: ${err.message}`);
  }
}

function downloadUpdatedIndexHtml() {
  const blob = new Blob([buildUpdatedIndexHtmlSnapshot()], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "index.html";
  a.click();
  URL.revokeObjectURL(url);
}

async function addBrandAndSyncIndex() {
  if (typeof window.syncAuthState === "function") await window.syncAuthState();
  if (!store.currentUser || !store.adminProfile) return alert("권한이 없습니다.");
  const rawBrand = (document.getElementById("adminNewBrandInput")?.value || "").trim().toUpperCase();
  const rawCat = (document.getElementById("adminNewCategoryInput")?.value || "").trim().toUpperCase();
  if (!rawBrand && !rawCat) return alert("추가할 브랜드 또는 상품 유형을 입력해 주세요.");

  if (rawBrand) saveCustomBrands([...loadCustomBrands(), rawBrand]);
  if (rawCat && rawCat !== "ALL") saveCustomSubtypes([...loadCustomSubtypes(), rawCat]);

  refreshBrandAndSubtypeLists(store.products);
  renderBrandAndSubtypeControls();
  if (rawBrand) {
    const brandSel = document.getElementById("adminProdBrand");
    if (brandSel) brandSel.value = rawBrand;
    syncBrandJsPreview(rawBrand);
  }
  if (rawCat && rawCat !== "ALL") {
    const catSel = document.getElementById("adminProdCategory");
    if (catSel) catSel.value = rawCat;
  }

  const statusEl = document.getElementById("indexSyncStatusMsg");
  try {
    const ghCfg = await getGhConfig();
    if (ghCfg.owner && ghCfg.repo && ghCfg.token) {
      if (statusEl) statusEl.innerText = "index.html 커밋 중...";
      await upsertGithubFile({
        owner: ghCfg.owner,
        repo: ghCfg.repo,
        branch: ghCfg.branch,
        token: ghCfg.token,
        filePath: "index.html",
        base64Content: utf8ToBase64(buildUpdatedIndexHtmlSnapshot()),
        commitMessage: `Update index.html (${rawBrand || rawCat})`
      });
      if (statusEl) statusEl.innerText = "index.html 커밋 완료";
    }
  } catch (e) {
    if (statusEl) statusEl.innerText = `로컬 반영 완료 (저장소 커밋 생략/오류: ${e.message})`;
  }

  if (document.getElementById("adminNewBrandInput")) document.getElementById("adminNewBrandInput").value = "";
  if (document.getElementById("adminNewCategoryInput")) document.getElementById("adminNewCategoryInput").value = "";
  alert("반영되었습니다.");
}

async function deleteBrandAndSyncIndex(brandName) {
  if (typeof window.syncAuthState === "function") await window.syncAuthState();
  if (!store.currentUser || !store.adminProfile) return alert("권한이 없습니다.");
  const targetBrand = String(brandName || "").trim().toUpperCase();
  if (!targetBrand || !confirm(`'${targetBrand}' 브랜드를 삭제하시겠습니까?`)) return;
  saveCustomBrands(loadCustomBrands().filter((b) => b !== targetBrand));
  saveDeletedBrands([...loadDeletedBrands(), targetBrand]);
  if (store.currentBrandFilter === targetBrand) {
    store.currentBrandFilter = "ALL";
    store.currentSubtypeFilter = "ALL";
    document.getElementById("shop")?.classList.remove("brand-view");
  }
  refreshBrandAndSubtypeLists(store.products);
  renderBrandAndSubtypeControls();
  renderProducts();
}

async function deleteSubtypeAndSyncIndex(subtypeName) {
  if (typeof window.syncAuthState === "function") await window.syncAuthState();
  if (!store.currentUser || !store.adminProfile) return alert("권한이 없습니다.");
  const targetSub = String(subtypeName || "").trim().toUpperCase();
  if (!targetSub || !confirm(`'${targetSub}' 유형을 삭제하시겠습니까?`)) return;
  saveCustomSubtypes(loadCustomSubtypes().filter((s) => s !== targetSub));
  saveDeletedSubtypes([...loadDeletedSubtypes(), targetSub]);
  if (store.currentSubtypeFilter === targetSub) store.currentSubtypeFilter = "ALL";
  refreshBrandAndSubtypeLists(store.products);
  renderBrandAndSubtypeControls();
  renderProducts();
}

function brandOptionsHtml(selectedBrand) {
  return BRAND_ORDER.map(
    (b) => `<option value="${escapeHtml(b)}" ${resolveBrand({ brand: selectedBrand }) === b ? "selected" : ""}>${escapeHtml(b)}</option>`
  ).join("");
}

function subtypeOptionsHtml(selectedSub) {
  const norm = normalizeSubtype(selectedSub);
  return SUBTYPE_LIST.map(
    (st) => `<option value="${escapeHtml(st)}" ${norm === st ? "selected" : ""}>${escapeHtml(st)}</option>`
  ).join("");
}

let adminStockBrandFilter = "ALL";
let adminStockSubtypeFilter = "ALL";

function getAdminGroupThumbHtml(grp) {
  const candidates = [
    ...parseImageList(grp.rawImg || grp.img || ""),
    grp.img || "",
    grp.image || "",
    Array.isArray(grp.images) ? grp.images[0] || "" : ""
  ]
    .map((s) => String(s || "").trim())
    .filter(Boolean);

  let chosenUrl = "";
  for (const cand of candidates) {
    if (cand.startsWith("data:image/")) {
      chosenUrl = cand;
      break;
    }
    const sanitized = sanitizeUrl(cand);
    if (sanitized) {
      chosenUrl = sanitized;
      break;
    }
  }

  const label = escapeHtml(String(grp.brand || "VC").slice(0, 12));
  if (!chosenUrl) {
    return `<div style="width:60px; height:60px; flex:0 0 60px; display:flex; align-items:center; justify-content:center; border:1px solid #e5e5e5; border-radius:4px; background:#f5f5f5; color:#888; font-size:0.65rem; font-weight:700; text-align:center;">${label}</div>`;
  }

  return `
    <div style="width:60px; height:60px; flex:0 0 60px; position:relative; border:1px solid #e5e5e5; border-radius:4px; background:#f7f7f7; overflow:hidden; display:flex; align-items:center; justify-content:center;">
      <img
        class="admin-group-thumb-img"
        src="${escapeHtml(chosenUrl)}"
        alt="${escapeHtml(grp.name || "")}"
        loading="lazy"
        style="width:100%; height:100%; object-fit:cover; display:block;"
      >
      <span style="display:none; width:100%; height:100%; align-items:center; justify-content:center; color:#888; font-size:0.65rem; font-weight:700; text-align:center; padding:2px;">${label}</span>
    </div>
  `;
}

function renderAdminGroupCardHtml(grp, gIdx) {
  const isEditingGroup = store.editingGroupKey === grp.groupKey;
  const variants = getSafeVariants(grp);
  const thumbHtml = getAdminGroupThumbHtml(grp);

  const groupEditFormHtml = isEditingGroup
    ? `
      <div class="admin-edit-box" data-group-edit-box="${gIdx}">
        <div style="font-weight:800; font-size:0.8rem; margin-bottom:0.65rem;">상품 정보 수정</div>
        <div class="admin-edit-grid">
          <div><label>상품명</label><input type="text" class="edit-grp-name" value="${escapeHtml(grp.name)}"></div>
          <div><label>가격 (원)</label><input type="number" class="edit-grp-price" min="0" step="1000" value="${Number(grp.price || 0)}"></div>
          <div><label>브랜드</label><select class="edit-grp-brand">${brandOptionsHtml(grp.brand)}</select></div>
          <div><label>유형</label><select class="edit-grp-subtype">${subtypeOptionsHtml(grp.subtype)}</select></div>
        </div>
        <div style="margin-top:0.6rem;">
          <label>이미지 경로</label>
          <input type="text" class="edit-grp-img" value="${escapeHtml(grp.rawImg || grp.img || "")}">
        </div>
        <div style="margin-top:0.55rem;">
          <label>이미지 추가 선택</label>
          <input type="file" class="edit-grp-img-file" data-group-idx="${gIdx}" accept="image/*" multiple>
          <div class="admin-img-order-list edit-img-order-list"></div>
        </div>
        <div class="admin-action-row" style="margin-top:0.75rem;">
          <button type="button" class="btn btn-sm save-group-edit-btn" data-group-idx="${gIdx}">저장</button>
          <button type="button" class="btn btn-outline btn-sm cancel-edit-btn">닫기</button>
        </div>
      </div>
    `
    : "";

  const variantRowsHtml = variants
    .map((v) => {
      const safeVid = escapeHtml(String(v.id)).replace(/'/g, "&#39;");
      const isEditingVariant = String(store.editingVariantId) === String(v.id);
      const variantEditHtml = isEditingVariant
        ? `
          <div class="admin-edit-box" style="width:100%; margin:0.5rem 0 0.25rem;" data-variant-edit-box="${safeVid}">
            <div class="admin-edit-grid">
              <div><label>상품명</label><input type="text" class="edit-var-name" value="${escapeHtml(v.name || grp.name || "")}"></div>
              <div><label>가격 (원)</label><input type="number" class="edit-var-price" min="0" step="1000" value="${Number(v.price ?? grp.price ?? 0)}"></div>
              <div><label>사이즈</label><input type="text" class="edit-var-size" value="${escapeHtml(v.size)}"></div>
              <div>
                <label>상태</label>
                <select class="edit-var-soldout">
                  <option value="false" ${!v.is_sold_out ? "selected" : ""}>판매중</option>
                  <option value="true" ${v.is_sold_out ? "selected" : ""}>품절</option>
                </select>
              </div>
            </div>
            <div class="admin-action-row" style="margin-top:0.6rem;">
              <button type="button" class="btn btn-sm save-variant-edit-btn" data-product-id="${safeVid}">저장</button>
              <button type="button" class="btn btn-outline btn-sm cancel-edit-btn">닫기</button>
            </div>
          </div>
        `
        : "";

      return `
        <div class="stock-size-row" style="flex-wrap:wrap;">
          <div>
            <strong>${escapeHtml(v.size)}</strong>
            <span style="font-size:0.75rem; color:#555; margin-left:0.4rem;">${Number(v.price ?? grp.price ?? 0).toLocaleString()}원</span>
            <span class="status-badge ${v.is_sold_out ? "status-out" : "status-in"}" style="margin-left:0.4rem;">${v.is_sold_out ? "품절" : "판매중"}</span>
          </div>
          <div class="admin-action-row">
            <button type="button" class="btn btn-sm ${v.is_sold_out ? "btn-outline" : "btn-danger"} toggle-soldout-btn" data-product-id="${safeVid}" data-next-soldout="${!v.is_sold_out}">${v.is_sold_out ? "판매중 변경" : "품절 처리"}</button>
            <button type="button" class="btn btn-outline btn-sm edit-variant-btn" data-product-id="${safeVid}">수정</button>
            <button type="button" class="btn btn-danger btn-sm delete-variant-btn" data-product-id="${safeVid}" data-product-name="${escapeHtml(grp.name)}" data-product-size="${escapeHtml(v.size)}">삭제</button>
          </div>
          ${variantEditHtml}
        </div>
      `;
    })
    .join("");

  const isBest = isGroupBestSeller(grp);
  return `
    <div class="stock-group-card">
      <div class="admin-group-header" style="align-items:center; gap:0.85rem;">
        <div style="display:flex; align-items:center; gap:0.8rem; min-width:0; flex:1;">
          ${thumbHtml}
          <div style="min-width:0;">
            <div style="font-weight:bold;">[${escapeHtml(grp.brand)} · ${escapeHtml(grp.subtype)}] ${escapeHtml(grp.name)} (${Number(grp.price).toLocaleString()}원)${isBest ? '<span class="bestseller-admin-badge">BEST</span>' : ""}</div>
            ${grp.img ? `<div style="font-size:0.72rem; color:#666; margin-top:0.15rem; word-break:break-all;">이미지: ${escapeHtml(grp.img)}</div>` : ""}
          </div>
        </div>
        <div class="admin-action-row">
          <button type="button" class="btn btn-sm ${isBest ? "" : "btn-outline"} toggle-bestseller-btn" data-group-idx="${gIdx}">${isBest ? "추천 해제" : "추천 지정"}</button>
          <button type="button" class="btn btn-outline btn-sm edit-group-btn" data-group-idx="${gIdx}">제품 수정</button>
          <button type="button" class="btn btn-danger btn-sm delete-group-btn" data-group-idx="${gIdx}">상품 삭제</button>
        </div>
      </div>
      ${groupEditFormHtml}
      ${variantRowsHtml}
    </div>
  `;
}

export function renderAdminStockList() {
  const container = document.getElementById("adminStockList");
  if (!store.adminProfile || !container) return;

  const noticeHtml = store.productsDbStatusNotice
    ? `<p style="margin-bottom:0.8rem; color:#8c3b2b; font-size:0.85rem;">${escapeHtml(store.productsDbStatusNotice)}</p>`
    : `<p style="margin-bottom:0.8rem; color:#222222; font-size:0.82rem;">총 ${store.products.length}개 항목</p>`;

  syncBrandJsPreview(document.getElementById("adminProdBrand")?.value);

  const allGroups = Array.isArray(store.groupedProducts) ? store.groupedProducts : [];
  if (allGroups.length === 0) {
    container.innerHTML = noticeHtml + '<p style="color:#666; font-size:0.85rem;">등록된 상품이 없습니다.</p>';
    return;
  }

  const indexedGroups = allGroups.map((grp, gIdx) => ({
    grp,
    gIdx,
    brand: String(resolveBrand(grp) || "OTHER").trim().toUpperCase(),
    subtype: String(normalizeSubtype(resolveItemSubtype(grp)) || "ETC").trim().toUpperCase()
  }));

  const brandCounts = new Map();
  indexedGroups.forEach(({ brand }) => {
    brandCounts.set(brand, (brandCounts.get(brand) || 0) + 1);
  });

  const orderedBrands = [
    ...BRAND_ORDER.map((b) => String(b).toUpperCase()).filter((b) => brandCounts.has(b)),
    ...Array.from(brandCounts.keys()).filter((b) => !BRAND_ORDER.map((x) => String(x).toUpperCase()).includes(b))
  ];

  if (adminStockBrandFilter !== "ALL" && !brandCounts.has(adminStockBrandFilter)) {
    adminStockBrandFilter = "ALL";
  }

  const brandFiltered = adminStockBrandFilter === "ALL"
    ? indexedGroups
    : indexedGroups.filter((item) => item.brand === adminStockBrandFilter);

  const subtypeCounts = new Map();
  brandFiltered.forEach(({ subtype }) => {
    subtypeCounts.set(subtype, (subtypeCounts.get(subtype) || 0) + 1);
  });

  if (adminStockSubtypeFilter !== "ALL" && !subtypeCounts.has(adminStockSubtypeFilter)) {
    adminStockSubtypeFilter = "ALL";
  }

  const finalFiltered = adminStockSubtypeFilter === "ALL"
    ? brandFiltered
    : brandFiltered.filter((item) => item.subtype === adminStockSubtypeFilter);

  const brandTabsHtml = `
    <div class="admin-stock-brand-tabs" style="display:flex; flex-wrap:wrap; gap:0.4rem; margin-bottom:0.65rem;">
      <button type="button" class="btn btn-sm ${adminStockBrandFilter === "ALL" ? "" : "btn-outline"} admin-stock-brand-btn" data-stock-brand="ALL">전체 (${indexedGroups.length})</button>
      ${orderedBrands
        .map((b) => {
          const active = adminStockBrandFilter === b;
          return `<button type="button" class="btn btn-sm ${active ? "" : "btn-outline"} admin-stock-brand-btn" data-stock-brand="${escapeHtml(b)}">${escapeHtml(b)} (${brandCounts.get(b) || 0})</button>`;
        })
        .join("")}
    </div>
  `;

  const subtypeTabsHtml = `
    <div class="admin-stock-subtype-tabs" style="display:flex; flex-wrap:wrap; gap:0.35rem; margin-bottom:1rem; padding-bottom:0.65rem; border-bottom:1px solid #e5e5e5;">
      <button type="button" class="btn btn-sm ${adminStockSubtypeFilter === "ALL" ? "" : "btn-outline"} admin-stock-subtype-btn" data-stock-subtype="ALL">카테고리 전체 (${brandFiltered.length})</button>
      ${Array.from(subtypeCounts.entries())
        .map(([st, cnt]) => {
          const active = adminStockSubtypeFilter === st;
          return `<button type="button" class="btn btn-sm ${active ? "" : "btn-outline"} admin-stock-subtype-btn" data-stock-subtype="${escapeHtml(st)}">${escapeHtml(st)} (${cnt})</button>`;
        })
        .join("")}
    </div>
  `;

  let bodyHtml = "";
  if (finalFiltered.length === 0) {
    bodyHtml = '<p style="color:#666; font-size:0.85rem;">선택한 브랜드/카테고리에 해당하는 상품이 없습니다.</p>';
  } else if (adminStockBrandFilter === "ALL") {
    const groupsByBrand = new Map();
    finalFiltered.forEach((entry) => {
      if (!groupsByBrand.has(entry.brand)) groupsByBrand.set(entry.brand, []);
      groupsByBrand.get(entry.brand).push(entry);
    });
    const sectionBrands = [
      ...BRAND_ORDER.map((b) => String(b).toUpperCase()).filter((b) => groupsByBrand.has(b)),
      ...Array.from(groupsByBrand.keys()).filter((b) => !BRAND_ORDER.map((x) => String(x).toUpperCase()).includes(b))
    ];
    bodyHtml = sectionBrands
      .map((b) => {
        const list = groupsByBrand.get(b) || [];
        return `
          <div class="admin-stock-brand-section" style="margin-bottom:1.6rem;">
            <div style="display:flex; justify-content:space-between; align-items:center; padding-bottom:0.4rem; margin-bottom:0.75rem; border-bottom:2px solid #111;">
              <h4 style="margin:0; font-size:0.92rem; font-weight:800; letter-spacing:0.04em;">${escapeHtml(b)}</h4>
              <span style="font-size:0.76rem; color:#666; font-weight:600;">${list.length}개 상품</span>
            </div>
            ${list.map(({ grp, gIdx }) => renderAdminGroupCardHtml(grp, gIdx)).join("")}
          </div>
        `;
      })
      .join("");
  } else {
    bodyHtml = finalFiltered.map(({ grp, gIdx }) => renderAdminGroupCardHtml(grp, gIdx)).join("");
  }

  container.innerHTML = noticeHtml + brandTabsHtml + subtypeTabsHtml + bodyHtml;
}

function startGroupEdit(groupIndex) {
  const grp = store.groupedProducts[groupIndex];
  if (!grp) return;
  store.editingVariantId = null;
  const isClosing = store.editingGroupKey === grp.groupKey;
  store.editingGroupKey = isClosing ? null : grp.groupKey;
  store.editPendingImages = [];
  store.editImageOrderList = isClosing
    ? []
    : parseImageList(grp.rawImg || grp.img || "").map((p) => ({ path: p, previewUrl: p, isNew: false }));
  renderAdminStockList();
  if (!isClosing) renderEditImageOrderUI(groupIndex);
}

function startVariantEdit(productId) {
  store.editingGroupKey = null;
  store.editingVariantId = String(store.editingVariantId) === String(productId) ? null : String(productId);
  renderAdminStockList();
}

function cancelAdminEdit() {
  store.editingGroupKey = null;
  store.editingVariantId = null;
  renderAdminStockList();
}

async function saveGroupEdit(groupIndex) {
  if (typeof window.syncAuthState === "function") await window.syncAuthState();
  if (!store.currentUser || !store.adminProfile) return alert("권한이 없습니다.");
  const grp = store.groupedProducts[groupIndex];
  const box = document.querySelector(`[data-group-edit-box="${groupIndex}"]`);
  if (!grp || !box) return;

  const nextBrand = (box.querySelector(".edit-grp-brand")?.value || grp.brand || "BAPE").trim().toUpperCase();
  const nextSubtype = normalizeSubtype(box.querySelector(".edit-grp-subtype")?.value || grp.subtype || "HOODIES");
  const nextName = (box.querySelector(".edit-grp-name")?.value || "").trim();
  const nextPrice = Math.max(0, Number(box.querySelector(".edit-grp-price")?.value ?? grp.price ?? 0));
  const nextImg =
    store.editImageOrderList.length > 0
      ? store.editImageOrderList.map((item) => item.path).join(", ")
      : (box.querySelector(".edit-grp-img")?.value || "").trim();
  if (!nextName) return alert("상품명을 입력해 주세요.");

  const pendingEditItems = (store.editImageOrderList || []).filter((item) => isImageDataUrl(item.previewUrl));
  if (pendingEditItems.length > 0) {
    let ghCfg;
    try {
      ghCfg = await getGhConfig();
    } catch (ghErr) {
      return alert(`GitHub 설정 오류: ${ghErr.message}`);
    }
    if (!ghCfg.owner || !ghCfg.repo || !ghCfg.token) {
      return alert("상품 사진을 올리려면 저장소 동기화 설정이 필요합니다. Owner, Repository, 토큰과 암호를 확인해 주세요.");
    }
    try {
      await uploadPendingImagesToGithub({
        owner: ghCfg.owner,
        repo: ghCfg.repo,
        branch: ghCfg.branch,
        token: ghCfg.token,
        brand: nextBrand,
        rawImgPath: nextImg,
        statusEl: document.getElementById("ghStatusMsg"),
        items: pendingEditItems
      });
    } catch (ghErr) {
      return alert(`이미지 업로드에 실패하여 수정하지 않았습니다: ${ghErr.message}`);
    }
  }

  const numericIds = getSafeVariants(grp)
    .map((v) => Number(v.id))
    .filter((n) => Number.isFinite(n));
  if (numericIds.length > 0) {
    let updRes = await supabase
      .from("products")
      .update({ brand: nextBrand, category: nextSubtype, name: nextName, price: nextPrice, img: nextImg })
      .in("id", numericIds);
    if (updRes.error && /column|schema cache|brand|category/i.test(updRes.error.message || "")) {
      updRes = await supabase.from("products").update({ name: nextName, price: nextPrice, img: nextImg }).in("id", numericIds);
    }
    if (updRes.error) return alert(`수정 실패: ${updRes.error.message}`);
  }

  store.editingGroupKey = null;
  await loadProducts({ forceGroupRebuild: true }, () => {
    syncOpenSizeModal();
  });

  store.editPendingImages = [];
  store.editImageOrderList = [];
  renderAdminStockList();
  syncBrandJsPreview(nextBrand);
  alert("수정되었습니다.");
}

async function saveVariantEdit(productId) {
  if (typeof window.syncAuthState === "function") await window.syncAuthState();
  if (!store.currentUser || !store.adminProfile) return alert("권한이 없습니다.");
  const safeSelectorId = String(productId).replace(/"/g, '\"');
  const box = document.querySelector(`[data-variant-edit-box="${safeSelectorId}"]`);
  if (!box) return;
  const targetCurrent = store.products.find((p) => String(p.id) === String(productId));
  const nextName = (box.querySelector(".edit-var-name")?.value || targetCurrent?.name || "").trim();
  const nextSize = (box.querySelector(".edit-var-size")?.value || "").trim() || "FREE";
  const nextPrice = Math.max(0, Number(box.querySelector(".edit-var-price")?.value ?? 0));
  const nextSoldOut = box.querySelector(".edit-var-soldout")?.value === "true";
  if (!nextName) return alert("상품명을 입력해 주세요.");

  const { error } = await supabase
    .from("products")
    .update({ name: nextName, size: nextSize, price: nextPrice, is_sold_out: nextSoldOut })
    .eq("id", productId);
  if (error) return alert(`수정 실패: ${error.message}`);

  store.editingVariantId = null;
  await loadProducts({ forceGroupRebuild: true }, () => {
    syncOpenSizeModal();
  });
  renderAdminStockList();
  alert("수정되었습니다.");
}

async function deleteVariantProduct(productId, productName = "", sizeLabel = "") {
  if (typeof window.syncAuthState === "function") await window.syncAuthState();
  if (!store.currentUser || !store.adminProfile) return alert("권한이 없습니다.");
  const label = `${productName ? productName + " " : ""}${sizeLabel ? "(" + sizeLabel + ")" : ""}`.trim() || `ID ${productId}`;
  if (!confirm(`${label} 항목을 삭제하시겠습니까?`)) return;
  const { error } = await supabase.from("products").delete().eq("id", productId);
  if (error) return alert(`삭제 실패: ${error.message}`);
  if (String(store.editingVariantId) === String(productId)) store.editingVariantId = null;
  await loadProducts({ forceGroupRebuild: true }, () => {
    syncOpenSizeModal();
  });
  renderAdminStockList();
  alert(`${label} 삭제되었습니다.`);
}

async function deleteGroupProduct(groupIndex) {
  if (typeof window.syncAuthState === "function") await window.syncAuthState();
  if (!store.currentUser || !store.adminProfile) return alert("권한이 없습니다.");
  const grp = store.groupedProducts[groupIndex];
  if (!grp) return;
  const variants = getSafeVariants(grp);
  if (!confirm(`[${grp.brand}] ${grp.name} (${variants.length}개 항목)을 삭제하시겠습니까?`)) return;
  const numericIds = variants.map((v) => Number(v.id)).filter((n) => Number.isFinite(n));
  if (numericIds.length > 0) {
    const { error } = await supabase.from("products").delete().in("id", numericIds);
    if (error) return alert(`삭제 실패: ${error.message}`);
  }
  if (store.editingGroupKey === grp.groupKey) store.editingGroupKey = null;
  await loadProducts({ forceGroupRebuild: true }, () => {
    syncOpenSizeModal();
  });
  renderAdminStockList();
  syncBrandJsPreview(grp.brand);
  alert(`${grp.name} 삭제되었습니다.`);
}

async function toggleBestSellerGroup(groupIndex) {
  if (typeof window.syncAuthState === "function") await window.syncAuthState();
  if (!store.currentUser || !store.adminProfile) return alert("권한이 없습니다.");
  const grp = store.groupedProducts[groupIndex];
  if (!grp) return;
  const nextBest = !isGroupBestSeller(grp);
  const savedKeys = loadBestSellerKeys();
  const nextKeys = nextBest
    ? Array.from(new Set([...savedKeys, grp.groupKey, String(grp.name || "").trim()]))
    : savedKeys.filter((k) => k !== grp.groupKey && k !== String(grp.name || "").trim());
  saveBestSellerKeys(nextKeys);

  const numericIds = getSafeVariants(grp)
    .map((v) => Number(v.id))
    .filter((n) => Number.isFinite(n));
  if (!store.usingFallbackProducts && numericIds.length > 0) {
    await supabase.from("products").update({ is_bestseller: nextBest }).in("id", numericIds);
  }
  grp.is_bestseller = nextBest;
  renderProducts();
  renderAdminStockList();
}

async function toggleSizeSoldOut(productId, nextSoldOut) {
  if (typeof window.syncAuthState === "function") await window.syncAuthState();
  if (!store.currentUser || !store.adminProfile) return alert("권한이 없습니다.");
  const { data, error } = await supabase
    .from("products")
    .update({ is_sold_out: Boolean(nextSoldOut) })
    .eq("id", productId)
    .select("id, is_sold_out");
  if (error || !data || data.length === 0) return alert("상태 저장에 실패했습니다.");
  await loadProducts({ forceGroupRebuild: true }, () => {
    syncOpenSizeModal();
    renderAdminStockList();
  });
}

export async function loadAdminOrders() {
  if (!store.adminProfile) return;
  const infoEl = document.getElementById("adminInfo");
  if (infoEl) infoEl.innerText = `담당자: ${store.adminProfile.admin_name}`;

  const { data, error } = await supabase.from("orders").select("*").order("created_at", { ascending: false });
  const container = document.getElementById("adminOrdersList");
  if (!container) return;
  if (error) {
    container.innerHTML = `조회 오류: ${escapeHtml(error.message)}`;
    return;
  }
  if (!data || data.length === 0) {
    container.innerHTML = "접수된 주문이 없습니다.";
    return;
  }

  const customsMap = await fetchCustomsIdMapByUserIds(data.map((o) => o.user_id));
  const allowedStatuses = ["입금대기", "입금확인", "배송중", "완료", "취소"];
  container.innerHTML = data
    .map((o) => {
      const safeOrderId = escapeHtml(String(o.id)).replace(/'/g, "&#39;");
      const safeOrderNumber = escapeHtml(String(o.order_number || "")).replace(/'/g, "&#39;");
      const safeStatus = allowedStatuses.includes(o.status) ? o.status : "입금대기";
      const profileCustoms = o.user_id ? customsMap.get(String(o.user_id)) || "" : "";
      const displayCustoms = o.customs_id || o.customsId || profileCustoms || "-";
      return `
        <div class="order-card">
          <div class="order-num">주문번호: ${escapeHtml(o.order_number)}</div>
          <div>주문자: ${escapeHtml(o.customer_name)} / 연락처: ${escapeHtml(o.customer_phone)} / 입금자: ${escapeHtml(o.depositor_name)}</div>
          <div>주소: ${escapeHtml(o.customer_address)}</div>
          <div>통관고유번호: <strong>${escapeHtml(displayCustoms)}</strong></div>
          ${renderItemsListHtml(o.items)}
          <div style="margin-top:0.5rem;">결제금액: ${Number(o.total_amount).toLocaleString()}원 / 상태: <strong>${escapeHtml(safeStatus)}</strong></div>
          <div style="margin-top:0.5rem; display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
            <select class="admin-order-status-select" data-order-id="${safeOrderId}">
              ${allowedStatuses.map((st) => `<option value="${escapeHtml(st)}" ${safeStatus === st ? "selected" : ""}>${escapeHtml(st)}</option>`).join("")}
            </select>
            <button type="button" class="btn btn-danger btn-sm admin-order-delete-btn" data-order-id="${safeOrderId}" data-order-number="${safeOrderNumber}">주문 삭제</button>
          </div>
        </div>
      `;
    })
    .join("");
}

const ADMIN_SALES_PERIODS = {
  day: { limit: 30, unitLabel: "일" },
  week: { limit: 12, unitLabel: "주" },
  month: { limit: 12, unitLabel: "개월" }
};
let adminSalesPeriod = "day";
let adminSalesRequestSeq = 0;

function formatSalesKrw(value) {
  return `₩${Math.max(0, Math.round(Number(value || 0))).toLocaleString("ko-KR")}`;
}

function parseSalesBucketDate(startStr) {
  const parts = String(startStr || "").split("-").map((n) => parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  return { y: parts[0], m: parts[1], d: parts[2] };
}

function formatSalesBucketFullLabel(period, startStr) {
  const p = parseSalesBucketDate(startStr);
  if (!p) return String(startStr || "");
  const mm = String(p.m).padStart(2, "0");
  const dd = String(p.d).padStart(2, "0");
  if (period === "month") return `${p.y}.${mm}`;
  if (period === "week") {
    const start = new Date(Date.UTC(p.y, p.m - 1, p.d));
    const end = new Date(Date.UTC(p.y, p.m - 1, p.d + 6));
    return `${start.getUTCMonth() + 1}/${start.getUTCDate()} ~ ${end.getUTCMonth() + 1}/${end.getUTCDate()}`;
  }
  return `${p.y}.${mm}.${dd}`;
}

function formatSalesBucketShortLabel(period, startStr) {
  const p = parseSalesBucketDate(startStr);
  if (!p) return "";
  const mm = String(p.m).padStart(2, "0");
  if (period === "month") return `${String(p.y).slice(-2)}.${mm}`;
  return `${p.m}/${p.d}`;
}

const SALES_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function formatSalesDateDots(dateStr) {
  const p = parseSalesBucketDate(dateStr);
  if (!p) return String(dateStr || "");
  return `${p.y}.${String(p.m).padStart(2, "0")}.${String(p.d).padStart(2, "0")}`;
}

export async function loadAdminSalesStats(period = adminSalesPeriod) {
  adminSalesPeriod = ADMIN_SALES_PERIODS[period] ? period : "day";
  if (!ensureAdminGate()) return;
  const cfg = ADMIN_SALES_PERIODS[adminSalesPeriod];
  const listEl = document.getElementById("adminSalesList");
  const chartEl = document.getElementById("adminSalesChart");
  const totalEl = document.getElementById("adminSalesTotal");
  const countEl = document.getElementById("adminSalesOrderCount");
  const rangeEl = document.getElementById("adminSalesRange");
  const startInput = document.getElementById("adminSalesStartDate");
  const endInput = document.getElementById("adminSalesEndDate");
  const startVal = String(startInput?.value || "").trim();
  const endVal = String(endInput?.value || "").trim();
  const hasStart = SALES_DATE_PATTERN.test(startVal);
  const hasEnd = SALES_DATE_PATTERN.test(endVal);
  if (hasStart !== hasEnd) return alert("시작일과 종료일을 모두 선택해 주세요.");
  if (hasStart && startVal > endVal) return alert("시작일은 종료일보다 늦을 수 없습니다.");
  const useRange = hasStart && hasEnd;
  if (!listEl || !chartEl) return;
  const reqSeq = ++adminSalesRequestSeq;

  const rangeNote = useRange
    ? `${formatSalesDateDots(startVal)} ~ ${formatSalesDateDots(endVal)}`
    : `최근 ${cfg.limit}${cfg.unitLabel}`;
  if (rangeEl) rangeEl.innerText = `${rangeNote} · 입금확인·배송중·완료 주문 기준 · 한국 시간(Asia/Seoul) 기준`;
  listEl.innerHTML = "불러오는 중...";
  chartEl.innerHTML = "";
  if (totalEl) totalEl.innerText = "...";
  if (countEl) countEl.innerText = "...";

  const rpcParams = { p_period: adminSalesPeriod, p_limit: cfg.limit };
  if (useRange) {
    rpcParams.p_start_date = startVal;
    rpcParams.p_end_date = endVal;
  }
  const { data, error } = await supabase.rpc("get_sales_stats", rpcParams);
  if (reqSeq !== adminSalesRequestSeq) return;

  if (error) {
    const missingFn = error.code === "PGRST202" || /get_sales_stats/i.test(String(error.message || ""));
    if (totalEl) totalEl.innerText = "-";
    if (countEl) countEl.innerText = "-";
    listEl.innerHTML = missingFn
      ? "매출 통계 함수를 찾을 수 없습니다. Supabase에서 <code>supabase_sales_stats.sql</code>을 먼저 실행해 주세요."
      : `조회 오류: ${escapeHtml(error.message || "알 수 없는 오류")}`;
    return;
  }

  const rows = Array.isArray(data) ? data : [];
  const totalSales = rows.reduce((sum, r) => sum + Number(r.total_amount || 0), 0);
  const totalOrders = rows.reduce((sum, r) => sum + Number(r.order_count || 0), 0);
  if (totalEl) totalEl.innerText = formatSalesKrw(totalSales);
  if (countEl) countEl.innerText = `${totalOrders.toLocaleString("ko-KR")}건`;

  if (rows.length === 0) {
    chartEl.innerHTML = "";
    listEl.innerHTML = "표시할 매출 데이터가 없습니다.";
    return;
  }

  const maxAmount = Math.max(...rows.map((r) => Number(r.total_amount || 0)), 0);
  chartEl.innerHTML = rows
    .map((r) => {
      const amount = Number(r.total_amount || 0);
      const count = Number(r.order_count || 0);
      const pct = maxAmount > 0 ? Math.max(amount > 0 ? 4 : 0, (amount / maxAmount) * 100) : 0;
      const fullLabel = formatSalesBucketFullLabel(adminSalesPeriod, r.bucket_start);
      const shortLabel = formatSalesBucketShortLabel(adminSalesPeriod, r.bucket_start);
      const title = `${fullLabel} · ${formatSalesKrw(amount)} · ${count}건`;
      return `
        <div class="admin-sales-bar-col" title="${escapeHtml(title)}">
          <div class="admin-sales-bar-track">
            <div class="admin-sales-bar ${amount > 0 ? "" : "is-zero"}" style="height:${pct.toFixed(1)}%;"></div>
          </div>
          <span class="admin-sales-bar-label">${escapeHtml(shortLabel)}</span>
        </div>
      `;
    })
    .join("");

  listEl.innerHTML = `
    <table class="admin-sales-table">
      <thead>
        <tr>
          <th>기간</th>
          <th class="num">주문 건수</th>
          <th class="num">매출 합계</th>
        </tr>
      </thead>
      <tbody>
        ${rows
          .slice()
          .reverse()
          .map((r) => {
            const fullLabel = formatSalesBucketFullLabel(adminSalesPeriod, r.bucket_start);
            return `
              <tr>
                <td>${escapeHtml(fullLabel)}</td>
                <td class="num">${Number(r.order_count || 0).toLocaleString("ko-KR")}건</td>
                <td class="num">${formatSalesKrw(r.total_amount)}</td>
              </tr>
            `;
          })
          .join("")}
      </tbody>
    </table>
  `;
}

const ADMIN_MEMBER_PERIODS = {
  day: { limit: 30, unitLabel: "일" },
  week: { limit: 12, unitLabel: "주" },
  month: { limit: 12, unitLabel: "개월" }
};
let adminMemberPeriod = "day";
let adminMemberRequestSeq = 0;
const ADMIN_MEMBER_LIST_LIMIT = 100;
const ADMIN_MEMBER_LIST_NOTE = "가입일 최신순 · 한국 시간(Asia/Seoul) 기준";

function formatMemberJoinedAt(value) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  const parts = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);
  const pick = (type) => parts.find((p) => p.type === type)?.value || "";
  return `${pick("year")}.${pick("month")}.${pick("day")} ${pick("hour")}:${pick("minute")}`;
}

export async function loadAdminMemberStats(period = adminMemberPeriod) {
  adminMemberPeriod = ADMIN_MEMBER_PERIODS[period] ? period : "day";
  if (!ensureAdminGate()) return;
  const cfg = ADMIN_MEMBER_PERIODS[adminMemberPeriod];
  const listEl = document.getElementById("adminMembersList");
  const chartEl = document.getElementById("adminMembersChart");
  const totalEl = document.getElementById("adminMembersTotal");
  const peakEl = document.getElementById("adminMembersPeak");
  const rangeEl = document.getElementById("adminMembersRange");
  const usersEl = document.getElementById("adminMembersUsers");
  const usersNoteEl = document.getElementById("adminMembersUsersNote");
  const startInput = document.getElementById("adminMembersStartDate");
  const endInput = document.getElementById("adminMembersEndDate");
  const startVal = String(startInput?.value || "").trim();
  const endVal = String(endInput?.value || "").trim();
  const hasStart = SALES_DATE_PATTERN.test(startVal);
  const hasEnd = SALES_DATE_PATTERN.test(endVal);
  if (hasStart !== hasEnd) return alert("시작일과 종료일을 모두 선택해 주세요.");
  if (hasStart && startVal > endVal) return alert("시작일은 종료일보다 늦을 수 없습니다.");
  const useRange = hasStart && hasEnd;
  if (!listEl || !chartEl) return;
  const reqSeq = ++adminMemberRequestSeq;

  const rangeNote = useRange
    ? `${formatSalesDateDots(startVal)} ~ ${formatSalesDateDots(endVal)}`
    : `최근 ${cfg.limit}${cfg.unitLabel}`;
  if (rangeEl) rangeEl.innerText = `${rangeNote} · 관리자 계정 제외 · 한국 시간(Asia/Seoul) 기준`;
  listEl.innerHTML = "불러오는 중...";
  chartEl.innerHTML = "";
  if (totalEl) totalEl.innerText = "...";
  if (peakEl) peakEl.innerText = "...";
  if (usersEl) usersEl.innerHTML = "불러오는 중...";
  if (usersNoteEl) usersNoteEl.innerText = ADMIN_MEMBER_LIST_NOTE;

  const rpcParams = { p_period: adminMemberPeriod, p_limit: cfg.limit };
  if (useRange) {
    rpcParams.p_start_date = startVal;
    rpcParams.p_end_date = endVal;
  }
  const listParams = { ...rpcParams, p_list_limit: ADMIN_MEMBER_LIST_LIMIT };
  const [statsRes, membersRes] = await Promise.all([
    supabase.rpc("get_member_stats", rpcParams),
    supabase.rpc("get_new_members", listParams)
  ]);
  if (reqSeq !== adminMemberRequestSeq) return;
  const { data, error } = statsRes;
  const membersData = membersRes?.data;
  const membersError = membersRes?.error;

  if (error) {
    const missingFn = error.code === "PGRST202" || /get_member_stats/i.test(String(error.message || ""));
    if (totalEl) totalEl.innerText = "-";
    if (peakEl) peakEl.innerText = "-";
    listEl.innerHTML = missingFn
      ? "회원 통계 함수를 찾을 수 없습니다. Supabase에서 <code>supabase_member_stats.sql</code>을 먼저 실행해 주세요."
      : `조회 오류: ${escapeHtml(error.message || "알 수 없는 오류")}`;
    if (usersEl) {
      usersEl.innerHTML = missingFn
        ? "회원 통계 함수를 찾을 수 없습니다. Supabase에서 <code>supabase_member_stats.sql</code>을 먼저 실행해 주세요."
        : `조회 오류: ${escapeHtml(error.message || "알 수 없는 오류")}`;
    }
    return;
  }

  const rows = Array.isArray(data) ? data : [];
  const totalMembers = rows.reduce((sum, r) => sum + Number(r.member_count || 0), 0);
  if (totalEl) totalEl.innerText = `${totalMembers.toLocaleString("ko-KR")}명`;

  let peakRow = null;
  rows.forEach((r) => {
    if (!peakRow || Number(r.member_count || 0) > Number(peakRow.member_count || 0)) peakRow = r;
  });
  const peakCount = Number(peakRow?.member_count || 0);
  if (peakEl) {
    peakEl.innerText =
      peakCount > 0
        ? `${formatSalesBucketFullLabel(adminMemberPeriod, peakRow.bucket_start)} · ${peakCount.toLocaleString("ko-KR")}명`
        : "-";
  }

  const memberRows = Array.isArray(membersData) ? membersData : [];
  if (membersError) {
    const missingListFn = membersError.code === "PGRST202" || /get_new_members/i.test(String(membersError.message || ""));
    if (usersEl) {
      usersEl.innerHTML = missingListFn
        ? "회원 목록 함수를 찾을 수 없습니다. Supabase에서 <code>supabase_member_stats.sql</code>을 다시 실행해 주세요."
        : `조회 오류: ${escapeHtml(membersError.message || "알 수 없는 오류")}`;
    }
  } else if (usersEl) {
    if (usersNoteEl) {
      usersNoteEl.innerText = `신규 가입 회원 ${memberRows.length.toLocaleString("ko-KR")}명${
        memberRows.length >= ADMIN_MEMBER_LIST_LIMIT ? ` (최근 ${ADMIN_MEMBER_LIST_LIMIT}명까지 표시)` : ""
      } · ${ADMIN_MEMBER_LIST_NOTE}`;
    }
    usersEl.innerHTML =
      memberRows.length === 0
        ? "기간 내 신규 가입 회원이 없습니다."
        : `
    <table class="admin-sales-table">
      <thead>
        <tr>
          <th>가입일 (한국 시간)</th>
          <th>이름</th>
          <th>이메일</th>
        </tr>
      </thead>
      <tbody>
        ${memberRows
          .map((m) => {
            const joinedLabel = formatMemberJoinedAt(m.joined_at);
            const memberName = String(m.name || "").trim() || "-";
            const memberEmail = String(m.email || "").trim() || "-";
            return `
              <tr>
                <td class="admin-member-date">${escapeHtml(joinedLabel)}</td>
                <td>${escapeHtml(memberName)}</td>
                <td class="admin-member-email">${escapeHtml(memberEmail)}</td>
              </tr>
            `;
          })
          .join("")}
      </tbody>
    </table>
  `;
  }

  if (rows.length === 0) {
    chartEl.innerHTML = "";
    listEl.innerHTML = "표시할 회원 데이터가 없습니다.";
    return;
  }

  const maxCount = Math.max(...rows.map((r) => Number(r.member_count || 0)), 0);
  chartEl.innerHTML = rows
    .map((r) => {
      const count = Number(r.member_count || 0);
      const pct = maxCount > 0 ? Math.max(count > 0 ? 4 : 0, (count / maxCount) * 100) : 0;
      const fullLabel = formatSalesBucketFullLabel(adminMemberPeriod, r.bucket_start);
      const shortLabel = formatSalesBucketShortLabel(adminMemberPeriod, r.bucket_start);
      const title = `${fullLabel} · 신규 가입 ${count.toLocaleString("ko-KR")}명`;
      return `
        <div class="admin-sales-bar-col" title="${escapeHtml(title)}">
          <div class="admin-sales-bar-track">
            <div class="admin-sales-bar ${count > 0 ? "" : "is-zero"}" style="height:${pct.toFixed(1)}%;"></div>
          </div>
          <span class="admin-sales-bar-label">${escapeHtml(shortLabel)}</span>
        </div>
      `;
    })
    .join("");

  listEl.innerHTML = `
    <table class="admin-sales-table">
      <thead>
        <tr>
          <th>기간</th>
          <th class="num">신규 가입자 수</th>
        </tr>
      </thead>
      <tbody>
        ${rows
          .slice()
          .reverse()
          .map((r) => {
            const fullLabel = formatSalesBucketFullLabel(adminMemberPeriod, r.bucket_start);
            return `
              <tr>
                <td>${escapeHtml(fullLabel)}</td>
                <td class="num">${Number(r.member_count || 0).toLocaleString("ko-KR")}명</td>
              </tr>
            `;
          })
          .join("")}
      </tbody>
    </table>
  `;
}

async function updateOrderStatus(orderId, status) {
  if (typeof window.syncAuthState === "function") await window.syncAuthState();
  if (!store.currentUser || !store.adminProfile) return alert("권한이 없습니다.");
  const allowedStatuses = ["입금대기", "입금확인", "배송중", "완료", "취소"];
  if (!allowedStatuses.includes(status)) return alert("허용되지 않은 상태입니다.");
  const { error } = await supabase.from("orders").update({ status }).eq("id", orderId);
  if (error) {
    await loadAdminOrders();
    return alert(`상태 변경 실패: ${error.message}`);
  }
  await loadAdminOrders();
  alert(`상태가 '${status}'(으)로 변경되었습니다.`);
}

async function deleteOrder(orderId, orderNumber = "") {
  if (typeof window.syncAuthState === "function") await window.syncAuthState();
  if (!store.currentUser || !store.adminProfile) return alert("권한이 없습니다.");
  const label = orderNumber ? `주문번호 ${orderNumber}` : `주문 ID ${orderId}`;
  if (!confirm(`${label} 주문을 삭제하시겠습니까?\n삭제한 주문은 되돌릴 수 없습니다.`)) return;
  const { data, error } = await supabase.from("orders").delete().eq("id", orderId).select("id");
  if (error) {
    await loadAdminOrders();
    return alert(`삭제 실패: ${error.message}`);
  }
  await loadAdminOrders();
  if (!data || data.length === 0) return alert("삭제 권한이 없거나 이미 삭제된 주문입니다.");
  alert(`${label} 주문이 삭제되었습니다.`);
}

export async function refreshAdminAll() {
  await fetchPromoBannersFromSupabase();
  populateAdminBannerForm();
  renderPromoBanner();
  await loadProducts({ forceGroupRebuild: true }, () => {
    syncOpenSizeModal();
  });
  renderAdminStockList();
  await loadAdminOrders();
  await loadAdminSalesStats();
  await loadAdminMemberStats();
}

function buildManagementMarkup() {
  return `
    <h2>관리 콘솔</h2>
    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:1rem;">
      <p id="adminInfo" style="color:#555; font-size:0.82rem; margin:0;"></p>
      <button id="refreshAdminBtn" type="button" class="btn btn-outline btn-sm">전체 새로고침</button>
    </div>

    <div class="admin-tabs-bar" role="tablist">
      <button type="button" class="admin-tab-btn active" data-admin-tab="banner" role="tab">배너 관리</button>
      <button type="button" class="admin-tab-btn" data-admin-tab="catalog" role="tab">브랜드 / 카테고리</button>
      <button type="button" class="admin-tab-btn" data-admin-tab="productAdd" role="tab">상품 등록 / 저장소</button>
      <button type="button" class="admin-tab-btn" data-admin-tab="stock" role="tab">재고 / 품절</button>
      <button type="button" class="admin-tab-btn" data-admin-tab="orders" role="tab">주문 내역</button>
      <button type="button" class="admin-tab-btn" data-admin-tab="sales" role="tab">매출 통계</button>
      <button type="button" class="admin-tab-btn" data-admin-tab="members" role="tab">회원 통계</button>
    </div>

    <div class="admin-tab-pane active" data-admin-pane="banner">
      <div class="admin-panel-box">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; margin-bottom:0.75rem;">
          <h3 class="sub-heading" style="margin:0; border:none; padding:0;">프로모 배너 관리</h3>
          <button type="button" id="addAdminBannerBtn" class="btn btn-sm">+ 새 배너 추가</button>
        </div>
        <div id="adminBannerList" style="margin-bottom:1rem;"></div>
        <div class="form-group" style="margin-bottom:0.85rem;">
          <label style="display:flex; align-items:center; gap:0.5rem; text-transform:none; cursor:pointer;">
            <input type="checkbox" id="adminBannerEnabled" checked style="width:auto; accent-color:#000000;">
            <span>메인 화면에 배너 표시</span>
          </label>
        </div>
        <div class="admin-grid-2">
          <div class="form-group"><label for="adminBannerTitle">메인 글씨</label><input type="text" id="adminBannerTitle"></div>
          <div class="form-group"><label for="adminBannerSubtitle">서브 글씨</label><input type="text" id="adminBannerSubtitle"></div>
        </div>
        <div class="admin-grid-2">
          <div class="form-group"><label for="adminBannerTitleSize">제목 크기 (px)</label><input type="number" id="adminBannerTitleSize" min="12" max="64" value="26"></div>
          <div class="form-group"><label for="adminBannerSubtitleSize">부제목 크기 (px)</label><input type="number" id="adminBannerSubtitleSize" min="10" max="36" value="15"></div>
        </div>
        <div class="admin-grid-2">
          <div class="form-group"><label for="adminBannerTitleColor">제목 색상</label><input type="color" id="adminBannerTitleColor" value="#ffffff" style="height:40px; padding:0.2rem;"></div>
          <div class="form-group"><label for="adminBannerSubtitleColor">부제목 색상</label><input type="color" id="adminBannerSubtitleColor" value="#cccccc" style="height:40px; padding:0.2rem;"></div>
        </div>
        <div class="admin-grid-2">
          <div class="form-group"><label for="adminBannerBgColor">배경 색상</label><input type="color" id="adminBannerBgColor" value="#0b0b0b" style="height:40px; padding:0.2rem;"></div>
          <div class="form-group"><label for="adminBannerLink">이동 링크 (선택)</label><input type="text" id="adminBannerLink"></div>
        </div>
        <div class="admin-grid-2">
          <div class="form-group">
            <label for="adminBannerPosition">노출 위치</label>
            <select id="adminBannerPosition">
              <option value="after-hero">히어로 슬라이더 아래</option>
              <option value="after-bestseller" selected>베스트셀러 아래</option>
              <option value="after-products">전체상품 아래</option>
            </select>
          </div>
          <div class="form-group">
            <label for="adminBannerTextAlign">글씨 정렬</label>
            <select id="adminBannerTextAlign">
              <option value="left" selected>왼쪽 정렬</option>
              <option value="center">가운데 정렬</option>
              <option value="right">오른쪽 정렬</option>
            </select>
          </div>
        </div>
        <div class="admin-grid-2">
          <div class="form-group"><label for="adminBannerImgPath">배경 이미지 경로/URL</label><input type="text" id="adminBannerImgPath"></div>
          <div class="form-group">
            <label for="adminBannerImgPos">이미지 위치</label>
            <select id="adminBannerImgPos">
              <option value="right center" selected>오른쪽 중앙</option>
              <option value="center center">가운데</option>
              <option value="left center">왼쪽 중앙</option>
            </select>
          </div>
        </div>
        <div class="form-group">
          <label for="adminBannerImgFile">배경 이미지 파일 선택</label>
          <input type="file" id="adminBannerImgFile" accept="image/*">
          <div id="adminBannerImgPreview" class="admin-img-preview" style="width:120px; height:64px;">미리보기</div>
        </div>
        <div class="admin-action-row">
          <button type="button" id="saveAdminBannerBtn" class="btn btn-sm">배너 설정 저장</button>
          <button type="button" id="resetAdminBannerBtn" class="btn btn-outline btn-sm">기본값 초기화</button>
        </div>
      </div>
    </div>

    <div class="admin-tab-pane" data-admin-pane="catalog">
      <div class="admin-panel-box">
        <h3 class="sub-heading" style="margin-top:0;">브랜드 / 상품 유형 관리</h3>
        <div style="margin-bottom:0.8rem;">
          <div style="font-size:0.72rem; font-weight:700; margin-bottom:0.35rem;">브랜드 목록</div>
          <div id="adminBrandListBadges" style="display:flex; flex-wrap:wrap; gap:0.35rem;"></div>
        </div>
        <div style="margin-bottom:0.8rem;">
          <div style="font-size:0.72rem; font-weight:700; margin-bottom:0.35rem;">세부 유형 목록</div>
          <div id="adminSubtypeListBadges" style="display:flex; flex-wrap:wrap; gap:0.35rem;"></div>
        </div>
        <div class="admin-grid-2">
          <div class="form-group"><label for="adminNewBrandInput">새 브랜드 이름</label><input type="text" id="adminNewBrandInput"></div>
          <div class="form-group"><label for="adminNewCategoryInput">새 상품 유형 이름</label><input type="text" id="adminNewCategoryInput"></div>
        </div>
        <div class="admin-action-row">
          <button type="button" id="addBrandSyncIndexBtn" class="btn btn-sm">추가 및 index.html 반영</button>
          <button type="button" id="downloadIndexHtmlBtn" class="btn btn-outline btn-sm">index.html 다운로드</button>
          <button type="button" id="downloadVercelJsonBtn" class="btn btn-outline btn-sm">vercel.json 다운로드</button>
          <button type="button" id="pushVercelJsonBtn" class="btn btn-outline btn-sm">vercel.json 커밋</button>
        </div>
        <p id="indexSyncStatusMsg" style="font-size:0.74rem; color:#444; margin-top:0.5rem;"></p>
        <p id="vercelJsonStatusMsg" style="font-size:0.74rem; color:#444; margin-top:0.2rem;"></p>
      </div>
    </div>

    <div class="admin-tab-pane" data-admin-pane="productAdd">
      <div class="admin-panel-box">
        <h3 class="sub-heading" style="margin-top:0;">새 상품 등록</h3>
        <div class="admin-grid-2">
          <div class="form-group"><label for="adminProdBrand">브랜드</label><select id="adminProdBrand"></select></div>
          <div class="form-group"><label for="adminProdCategory">유형</label><select id="adminProdCategory"></select></div>
        </div>
        <div class="admin-grid-2">
          <div class="form-group"><label for="adminProdName">상품명</label><input type="text" id="adminProdName"></div>
          <div class="form-group"><label for="adminProdPrice">가격 (원)</label><input type="number" id="adminProdPrice" min="0" step="1000" value="99000"></div>
        </div>
        <div class="admin-grid-2">
          <div class="form-group"><label for="adminProdSizes">사이즈 (쉼표 구분)</label><input type="text" id="adminProdSizes" value="S, M, L, XL"></div>
          <div class="form-group"><label for="adminProdImagePath">이미지 경로 (쉼표 구분)</label><input type="text" id="adminProdImagePath"></div>
        </div>
        <div class="form-group">
          <label for="adminProdImageFile">이미지 파일 선택 (여러 장 가능)</label>
          <input type="file" id="adminProdImageFile" accept="image/*" multiple>
          <div id="adminImgPreview" class="admin-img-preview">미리보기</div>
        </div>
        <button type="button" id="addAdminProductBtn" class="btn">DB에 상품 등록 및 반영</button>
      </div>

      <div class="admin-panel-box">
        <h3 class="sub-heading" style="margin-top:0;">저장소 동기화 (AES-GCM 암호화 보관)</h3>
        <div class="admin-grid-2">
          <div class="form-group"><label for="ghOwner">Owner</label><input type="text" id="ghOwner"></div>
          <div class="form-group"><label for="ghRepo">Repository</label><input type="text" id="ghRepo"></div>
        </div>
        <div class="admin-grid-2">
          <div class="form-group"><label for="ghBranch">Branch</label><input type="text" id="ghBranch" value="main"></div>
          <div class="form-group"><label for="ghTokenPassphrase">토큰 잠금 암호 (4자 이상)</label><input type="password" id="ghTokenPassphrase" autocomplete="new-password" placeholder="암호화/복호화 암호"></div>
        </div>
        <div class="form-group">
          <label for="ghToken">Personal Access Token (평문 저장 안 됨)</label>
          <input type="password" id="ghToken" autocomplete="off" placeholder="새 토큰 입력 시 위 암호로 암호화 저장">
        </div>
        <div class="admin-action-row" style="margin-bottom:0.75rem;">
          <button type="button" id="pushBrandJsBtn" class="btn btn-sm">products.js 커밋</button>
          <button type="button" id="pushSelectedImageBtn" class="btn btn-outline btn-sm">선택 이미지 업로드</button>
          <button type="button" id="copyBrandJsBtn" class="btn btn-outline btn-sm">코드 복사</button>
          <button type="button" id="downloadBrandJsBtn" class="btn btn-outline btn-sm">products.js 다운로드</button>
        </div>
        <p id="ghStatusMsg" style="font-size:0.74rem; color:#444;"></p>
        <textarea id="adminBrandJsOutput" class="admin-code-box" readonly></textarea>
      </div>
    </div>

    <div class="admin-tab-pane" data-admin-pane="stock">
      <div id="adminStockList">불러오는 중...</div>
    </div>

    <div class="admin-tab-pane" data-admin-pane="orders">
      <div id="adminOrdersList">불러오는 중...</div>
    </div>

    <div class="admin-tab-pane" data-admin-pane="sales">
      <div class="admin-panel-box">
        <div class="admin-sales-head">
          <h3 class="sub-heading" style="margin:0; border:none; padding:0;">매출 통계</h3>
          <div class="admin-action-row" role="group" aria-label="조회 기간">
            <button type="button" class="btn btn-sm admin-sales-period-btn active" data-sales-period="day">일별</button>
            <button type="button" class="btn btn-outline btn-sm admin-sales-period-btn" data-sales-period="week">주별</button>
            <button type="button" class="btn btn-outline btn-sm admin-sales-period-btn" data-sales-period="month">월별</button>
          </div>
        </div>
        <div class="admin-sales-filter">
          <div class="form-group">
            <label for="adminSalesStartDate">시작일</label>
            <input type="date" id="adminSalesStartDate">
          </div>
          <div class="form-group">
            <label for="adminSalesEndDate">종료일</label>
            <input type="date" id="adminSalesEndDate">
          </div>
          <div class="admin-action-row">
            <button type="button" id="loadAdminSalesBtn" class="btn btn-sm">조회</button>
            <button type="button" id="resetAdminSalesRangeBtn" class="btn btn-outline btn-sm">초기화</button>
          </div>
        </div>
        <div class="admin-sales-summary">
          <div class="admin-sales-card">
            <div class="admin-sales-card-label">기간 내 매출 합계</div>
            <div class="admin-sales-card-value" id="adminSalesTotal">-</div>
          </div>
          <div class="admin-sales-card">
            <div class="admin-sales-card-label">주문 건수</div>
            <div class="admin-sales-card-value" id="adminSalesOrderCount">-</div>
          </div>
        </div>
        <p id="adminSalesRange" class="admin-sales-note">최근 30일 · 입금확인·배송중·완료 주문 기준 · 한국 시간(Asia/Seoul) 기준</p>
        <div id="adminSalesChart" class="admin-sales-chart"></div>
        <div id="adminSalesList" class="admin-sales-table-wrap">불러오는 중...</div>
      </div>
    </div>

    <div class="admin-tab-pane" data-admin-pane="members">
      <div class="admin-panel-box">
        <div class="admin-sales-head">
          <h3 class="sub-heading" style="margin:0; border:none; padding:0;">신규 가입 회원 통계</h3>
          <div class="admin-action-row" role="group" aria-label="조회 기간">
            <button type="button" class="btn btn-sm admin-members-period-btn active" data-members-period="day">일별</button>
            <button type="button" class="btn btn-outline btn-sm admin-members-period-btn" data-members-period="week">주별</button>
            <button type="button" class="btn btn-outline btn-sm admin-members-period-btn" data-members-period="month">월별</button>
          </div>
        </div>
        <div class="admin-sales-filter">
          <div class="form-group">
            <label for="adminMembersStartDate">시작일</label>
            <input type="date" id="adminMembersStartDate">
          </div>
          <div class="form-group">
            <label for="adminMembersEndDate">종료일</label>
            <input type="date" id="adminMembersEndDate">
          </div>
          <div class="admin-action-row">
            <button type="button" id="loadAdminMembersBtn" class="btn btn-sm">조회</button>
            <button type="button" id="resetAdminMembersRangeBtn" class="btn btn-outline btn-sm">초기화</button>
          </div>
        </div>
        <div class="admin-sales-summary">
          <div class="admin-sales-card">
            <div class="admin-sales-card-label">기간 내 신규 가입</div>
            <div class="admin-sales-card-value" id="adminMembersTotal">-</div>
          </div>
          <div class="admin-sales-card">
            <div class="admin-sales-card-label">가장 많은 기간</div>
            <div class="admin-sales-card-value" id="adminMembersPeak">-</div>
          </div>
        </div>
        <p id="adminMembersRange" class="admin-sales-note">최근 30일 · 관리자 계정 제외 · 한국 시간(Asia/Seoul) 기준</p>
        <div id="adminMembersChart" class="admin-sales-chart"></div>
        <div id="adminMembersList" class="admin-sales-table-wrap">불러오는 중...</div>
        <h4 class="admin-members-subtitle">신규 가입 회원 목록</h4>
        <p id="adminMembersUsersNote" class="admin-sales-note">가입일 최신순 · 한국 시간(Asia/Seoul) 기준</p>
        <div id="adminMembersUsers" class="admin-sales-table-wrap">불러오는 중...</div>
      </div>
    </div>
  `;
}

export function ensureAdminGate() {
  return Boolean(store.currentUser && store.adminProfile);
}

export function teardownAdminPanel() {
  const adminSec = document.getElementById("admin");
  if (!adminSec) return;
  adminSec.classList.remove("active");
  adminSec.setAttribute("aria-hidden", "true");
  adminSec.innerHTML = "";
  adminSec.removeAttribute("data-mounted");
}

function bindManagementEvents(adminSec) {
  if (!adminSec || adminSec.dataset.eventsBound === "true") return;
  adminSec.dataset.eventsBound = "true";

  adminSec.addEventListener(
    "error",
    (e) => {
      const img = e.target;
      if (!img || img.tagName !== "IMG" || !img.classList.contains("admin-group-thumb-img")) return;
      img.style.display = "none";
      if (img.nextElementSibling) img.nextElementSibling.style.display = "flex";
    },
    true
  );

  adminSec.addEventListener("click", (e) => {
    if (!ensureAdminGate()) return;

    const tabBtn = e.target.closest(".admin-tab-btn");
    if (tabBtn) {
      const targetTab = tabBtn.dataset.adminTab;
      adminSec.querySelectorAll(".admin-tab-btn").forEach((b) => b.classList.toggle("active", b === tabBtn));
      adminSec.querySelectorAll(".admin-tab-pane").forEach((p) => p.classList.toggle("active", p.dataset.adminPane === targetTab));
      if (targetTab === "sales") loadAdminSalesStats();
      if (targetTab === "members") loadAdminMemberStats();
      return;
    }

    const salesPeriodBtn = e.target.closest(".admin-sales-period-btn");
    if (salesPeriodBtn) {
      const nextPeriod = salesPeriodBtn.dataset.salesPeriod || "day";
      adminSec.querySelectorAll(".admin-sales-period-btn").forEach((btn) => {
        const isActive = btn === salesPeriodBtn;
        btn.classList.toggle("active", isActive);
        btn.classList.toggle("btn-outline", !isActive);
      });
      return loadAdminSalesStats(nextPeriod);
    }

    if (e.target.closest("#loadAdminSalesBtn")) return loadAdminSalesStats();
    if (e.target.closest("#resetAdminSalesRangeBtn")) {
      const startInput = document.getElementById("adminSalesStartDate");
      const endInput = document.getElementById("adminSalesEndDate");
      if (startInput) startInput.value = "";
      if (endInput) endInput.value = "";
      return loadAdminSalesStats();
    }

    const memberPeriodBtn = e.target.closest(".admin-members-period-btn");
    if (memberPeriodBtn) {
      const nextPeriod = memberPeriodBtn.dataset.membersPeriod || "day";
      adminSec.querySelectorAll(".admin-members-period-btn").forEach((btn) => {
        const isActive = btn === memberPeriodBtn;
        btn.classList.toggle("active", isActive);
        btn.classList.toggle("btn-outline", !isActive);
      });
      return loadAdminMemberStats(nextPeriod);
    }

    if (e.target.closest("#loadAdminMembersBtn")) return loadAdminMemberStats();
    if (e.target.closest("#resetAdminMembersRangeBtn")) {
      const startInput = document.getElementById("adminMembersStartDate");
      const endInput = document.getElementById("adminMembersEndDate");
      if (startInput) startInput.value = "";
      if (endInput) endInput.value = "";
      return loadAdminMemberStats();
    }

    if (e.target.closest("#refreshAdminBtn")) return refreshAdminAll();
    if (e.target.closest("#addAdminBannerBtn")) return addNewAdminBanner();
    if (e.target.closest("#saveAdminBannerBtn")) return saveAdminBannerFromForm();
    if (e.target.closest("#resetAdminBannerBtn")) return resetAdminBannerToDefault();

    const moveBannerBtn = e.target.closest(".move-banner-btn");
    if (moveBannerBtn) {
      e.stopPropagation();
      return moveAdminBanner(moveBannerBtn.dataset.bannerId, Number(moveBannerBtn.dataset.dir || 0));
    }
    const delBannerBtn = e.target.closest(".delete-banner-btn");
    if (delBannerBtn) {
      e.stopPropagation();
      return deleteAdminBanner(delBannerBtn.dataset.bannerId);
    }
    const bannerRow = e.target.closest("[data-banner-select-id]");
    if (bannerRow) {
      setActiveEditingBannerId(bannerRow.dataset.bannerSelectId);
      return populateAdminBannerForm();
    }

    if (e.target.closest("#addBrandSyncIndexBtn")) return addBrandAndSyncIndex();
    if (e.target.closest("#downloadIndexHtmlBtn")) return downloadUpdatedIndexHtml();
    if (e.target.closest("#downloadVercelJsonBtn")) return downloadVercelJsonFile();
    if (e.target.closest("#pushVercelJsonBtn")) return pushVercelJsonToGithub();

    const delBrandBtn = e.target.closest(".delete-brand-btn");
    if (delBrandBtn) return deleteBrandAndSyncIndex(delBrandBtn.dataset.brandName);
    const delSubtypeBtn = e.target.closest(".delete-subtype-btn");
    if (delSubtypeBtn) return deleteSubtypeAndSyncIndex(delSubtypeBtn.dataset.subtypeName);

    if (e.target.closest("#addAdminProductBtn")) return addAdminProductEntries();
    if (e.target.closest("#pushBrandJsBtn")) return pushBrandJsToGithub();
    if (e.target.closest("#pushSelectedImageBtn")) return pushSelectedImageToGithub();
    if (e.target.closest("#copyBrandJsBtn")) return copyBrandJsCode();
    if (e.target.closest("#downloadBrandJsBtn")) return downloadBrandJsCode();

    const moveAddImgBtn = e.target.closest(".move-add-img-btn");
    if (moveAddImgBtn) {
      const idx = Number(moveAddImgBtn.dataset.idx);
      const dir = Number(moveAddImgBtn.dataset.dir);
      const target = idx + dir;
      if (idx >= 0 && target >= 0 && target < store.addImageOrderList.length) {
        const tmp = store.addImageOrderList[idx];
        store.addImageOrderList[idx] = store.addImageOrderList[target];
        store.addImageOrderList[target] = tmp;
        renderAddImageOrderUI();
      }
      return;
    }
    const remAddImgBtn = e.target.closest(".remove-add-img-btn");
    if (remAddImgBtn) {
      const idx = Number(remAddImgBtn.dataset.idx);
      if (idx >= 0 && idx < store.addImageOrderList.length) {
        store.addImageOrderList.splice(idx, 1);
        renderAddImageOrderUI();
      }
      return;
    }

    const moveEditImgBtn = e.target.closest(".move-edit-img-btn");
    if (moveEditImgBtn) {
      const gIdx = Number(moveEditImgBtn.dataset.groupIdx);
      const idx = Number(moveEditImgBtn.dataset.idx);
      const dir = Number(moveEditImgBtn.dataset.dir);
      const target = idx + dir;
      if (idx >= 0 && target >= 0 && target < store.editImageOrderList.length) {
        const tmp = store.editImageOrderList[idx];
        store.editImageOrderList[idx] = store.editImageOrderList[target];
        store.editImageOrderList[target] = tmp;
        renderEditImageOrderUI(gIdx);
      }
      return;
    }
    const remEditImgBtn = e.target.closest(".remove-edit-img-btn");
    if (remEditImgBtn) {
      const gIdx = Number(remEditImgBtn.dataset.groupIdx);
      const idx = Number(remEditImgBtn.dataset.idx);
      if (idx >= 0 && idx < store.editImageOrderList.length) {
        store.editImageOrderList.splice(idx, 1);
        renderEditImageOrderUI(gIdx);
      }
      return;
    }

    const stockBrandBtn = e.target.closest(".admin-stock-brand-btn");
    if (stockBrandBtn) {
      adminStockBrandFilter = stockBrandBtn.dataset.stockBrand || "ALL";
      adminStockSubtypeFilter = "ALL";
      return renderAdminStockList();
    }
    const stockSubtypeBtn = e.target.closest(".admin-stock-subtype-btn");
    if (stockSubtypeBtn) {
      adminStockSubtypeFilter = stockSubtypeBtn.dataset.stockSubtype || "ALL";
      return renderAdminStockList();
    }

    const toggleBestBtn = e.target.closest(".toggle-bestseller-btn");
    if (toggleBestBtn) return toggleBestSellerGroup(Number(toggleBestBtn.dataset.groupIdx));
    const editGrpBtn = e.target.closest(".edit-group-btn");
    if (editGrpBtn) return startGroupEdit(Number(editGrpBtn.dataset.groupIdx));
    const delGrpBtn = e.target.closest(".delete-group-btn");
    if (delGrpBtn) return deleteGroupProduct(Number(delGrpBtn.dataset.groupIdx));
    const saveGrpBtn = e.target.closest(".save-group-edit-btn");
    if (saveGrpBtn) return saveGroupEdit(Number(saveGrpBtn.dataset.groupIdx));
    if (e.target.closest(".cancel-edit-btn")) return cancelAdminEdit();

    const toggleSoldBtn = e.target.closest(".toggle-soldout-btn");
    if (toggleSoldBtn) return toggleSizeSoldOut(toggleSoldBtn.dataset.productId, toggleSoldBtn.dataset.nextSoldout === "true");
    const editVarBtn = e.target.closest(".edit-variant-btn");
    if (editVarBtn) return startVariantEdit(editVarBtn.dataset.productId);
    const saveVarBtn = e.target.closest(".save-variant-edit-btn");
    if (saveVarBtn) return saveVariantEdit(saveVarBtn.dataset.productId);
    const delVarBtn = e.target.closest(".delete-variant-btn");
    if (delVarBtn) return deleteVariantProduct(delVarBtn.dataset.productId, delVarBtn.dataset.productName, delVarBtn.dataset.productSize);
    const delOrderBtn = e.target.closest(".admin-order-delete-btn");
    if (delOrderBtn) return deleteOrder(delOrderBtn.dataset.orderId, delOrderBtn.dataset.orderNumber);
  });

  adminSec.addEventListener("change", (e) => {
    if (!ensureAdminGate()) return;
    if (e.target.id === "adminBannerImgFile") return handleAdminBannerFileChange(e);
    if (e.target.id === "adminProdBrand") return syncBrandJsPreview(e.target.value);
    if (e.target.id === "adminProdImageFile") return handleAdminImageFileChange(e);
    if (e.target.classList?.contains("edit-grp-img-file")) {
      const gIdx = Number(e.target.dataset.groupIdx);
      const files = Array.from(e.target.files || []);
      const brand =
        document.querySelector(`[data-group-edit-box="${gIdx}"] .edit-grp-brand`)?.value ||
        store.groupedProducts[gIdx]?.brand ||
        "BAPE";
      e.target.value = "";
      (async () => {
        for (const file of files) {
          try {
            const entry = await buildProductImageEntry(file, brand);
            store.editPendingImages.push({ filePath: entry.path, dataUrl: entry.previewUrl });
            store.editImageOrderList.push(entry);
            renderEditImageOrderUI(gIdx);
          } catch (err) {
            alert(`이미지 준비 실패: ${err.message}`);
          }
        }
      })();
      return;
    }
    const statusSel = e.target.closest(".admin-order-status-select");
    if (statusSel) return updateOrderStatus(statusSel.dataset.orderId, statusSel.value);
  });
}

export function mountAdminPanelMarkup() {
  const adminSec = document.getElementById("admin");
  if (!adminSec) return false;
  if (!ensureAdminGate()) {
    teardownAdminPanel();
    return false;
  }
  if (adminSec.dataset.mounted !== "true") {
    adminSec.innerHTML = buildManagementMarkup();
    adminSec.dataset.mounted = "true";
    adminSec.setAttribute("aria-hidden", "false");
    bindManagementEvents(adminSec);
    renderBrandAndSubtypeControls();
    populateAdminBannerForm();
    loadGhConfig();
  }
  return true;
}

export async function openAdminPanel() {
  if (typeof window.syncAuthState === "function") await window.syncAuthState();
  if (!ensureAdminGate() || !mountAdminPanelMarkup()) {
    return window.goHome?.();
  }
  await window.showSection?.("admin");
}
