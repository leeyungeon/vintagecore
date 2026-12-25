import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

export const SUPABASE_URL = "https://cehbxsxbjjsvkanahmpm.supabase.co";
export const SUPABASE_ANON_KEY = "sb_publishable_NLlPfHGMkZz5SbwQpK1TnA_RG4wVrog";
export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

export const store = {
  products: [],
  usingFallbackProducts: false,
  productsDbStatusNotice: "",
  groupedProducts: [],
  lastProductsFingerprint: "",
  currentBrandFilter: "ALL",
  currentSubtypeFilter: "ALL",
  currentSortKey: "featured",
  searchQuery: "",
  activeGroupKey: null,
  selectedSizeOption: null,
  cart: [],
  currentUser: null,
  currentUserProfile: null,
  adminProfile: null,
  adminCheckError: null,
  isSyncingAuth: false,
  editingGroupKey: null,
  editingVariantId: null,
  pendingUploadedImageDataUrl: "",
  pendingUploadedFileName: "",
  pendingUploadedImages: [],
  editPendingImages: [],
  editImageOrderList: [],
  addImageOrderList: []
};

export function safeConsoleError(contextLabel, err) {
  const code = err?.code || err?.status || "UNKNOWN";
  console.error(`[${contextLabel}] 오류 코드: ${code}`);
}

export function withTimeout(promise, ms = 6000) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error("요청 시간 초과")), ms))
  ]);
}

export async function checkAdmin(userId) {
  store.adminCheckError = null;
  if (!userId) return null;
  try {
    const { data, error } = await withTimeout(
      supabase.from("admin_users").select("user_id, admin_name, phone").eq("user_id", userId).maybeSingle(),
      6000
    );
    if (error) {
      safeConsoleError("ADMIN_CHECK", error);
      store.adminCheckError = error.message;
      return null;
    }
    return data;
  } catch (err) {
    safeConsoleError("ADMIN_CHECK_TIMEOUT", err);
    store.adminCheckError = err?.message || "권한 확인 시간 초과";
    return null;
  }
}

export function getEffectiveUserProfile(user = store.currentUser) {
  const m = user?.user_metadata || {};
  const p = store.currentUserProfile && String(store.currentUserProfile.user_id) === String(user?.id || "")
    ? store.currentUserProfile
    : {};
  return {
    email: String(p.email || user?.email || "").trim(),
    name: String(p.name || m.name || "").trim(),
    phone: String(p.phone || m.phone || "").trim(),
    address: String(p.address || m.address || "").trim(),
    refundAccount: String(p.refund_account || m.refundAccount || m.refund_account || "").trim(),
    customsId: String(p.customs_id || m.customsId || m.customs_id || "").trim().toUpperCase()
  };
}

export async function loadUserProfileFromSupabase(user = store.currentUser) {
  if (!user || !user.id) {
    store.currentUserProfile = null;
    return null;
  }
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("user_id, email, name, phone, address, refund_account, customs_id, updated_at")
      .eq("user_id", user.id)
      .maybeSingle();
    if (!error && data) {
      store.currentUserProfile = data;
      return data;
    }
  } catch (e) {
    safeConsoleError("PROFILE_FETCH", e);
  }
  return store.currentUserProfile;
}

export async function syncProfileToSupabase(user, overrideMeta = null) {
  if (!user || !user.id) return;
  const m = overrideMeta || user.user_metadata || {};
  const cleanCustoms = String(m.customsId || m.customs_id || "").trim().toUpperCase().slice(0, 30);
  const row = {
    user_id: user.id,
    email: user.email || "",
    name: String(m.name || "").trim(),
    phone: String(m.phone || "").trim(),
    address: String(m.address || "").trim(),
    refund_account: String(m.refundAccount || m.refund_account || "").trim(),
    updated_at: new Date().toISOString()
  };
  if (cleanCustoms) row.customs_id = cleanCustoms;
  try {
    const { data, error } = await supabase
      .from("profiles")
      .upsert(row, { onConflict: "user_id" })
      .select("*")
      .maybeSingle();
    if (!error && data) store.currentUserProfile = data;
  } catch (e) {
    safeConsoleError("PROFILE_SYNC", e);
  }
}

export async function fetchCustomsIdMapByUserIds(userIds) {
  const map = new Map();
  const ids = Array.from(new Set((Array.isArray(userIds) ? userIds : []).filter(Boolean)));
  if (ids.length === 0) return map;
  try {
    const { data, error } = await supabase.from("profiles").select("user_id, customs_id").in("user_id", ids);
    if (!error && Array.isArray(data)) {
      data.forEach((row) => {
        const val = String(row?.customs_id || "").trim().toUpperCase();
        if (row?.user_id && val) map.set(String(row.user_id), val);
      });
    }
  } catch (e) {
    safeConsoleError("PROFILE_CUSTOMS_FETCH", e);
  }
  return map;
}
