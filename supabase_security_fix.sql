-- VINTAGECORE RLS 보안 점검 후속 조치
-- 1) promo_banners: 로그인한 모든 회원에게 열려 있던 쓰기 정책(promo_banners_auth_write) 제거,
--    관리자(admin_users 등록 계정) 전용 쓰기 정책(promo_banners_admin_write) 추가
-- 2) orders: 직접 주문 INSERT 시 상태를 '입금대기'로만 넣게 제한
--    (가입 직후 '입금확인'·'배송중'·'완료' 상태의 가짜 주문으로 매출 통계를 오염시키는 것 방지)
-- 3) 6개 테이블 RLS 켜짐 상태 보장
-- 여러 번 실행해도 안전합니다.

-- 0) RLS 켜기 (이미 켜져 있으면 그대로)
alter table public.admin_users enable row level security;
alter table public.orders enable row level security;
alter table public.products enable row level security;
alter table public.profiles enable row level security;
alter table public.promo_banners enable row level security;
alter table public.shop_settings enable row level security;

-- 1) promo_banners: 위험 정책 제거 + 관리자 전용 정책 추가
drop policy if exists "promo_banners_auth_write" on public.promo_banners;
drop policy if exists "promo_banners_admin_write" on public.promo_banners;
create policy "promo_banners_admin_write"
on public.promo_banners
for all
to authenticated
using (
  exists (
    select 1 from public.admin_users a where a.user_id = auth.uid()
  )
)
with check (
  exists (
    select 1 from public.admin_users a where a.user_id = auth.uid()
  )
);

-- 2) orders: 직접 INSERT는 본인 주문 + '입금대기' 상태만 허용
--    (정상 주문은 create_verified_order RPC 또는 기본값 '입금대기'로 저장됩니다)
alter table public.orders alter column status set default '입금대기';
drop policy if exists "orders_insert_own" on public.orders;
create policy "orders_insert_own"
on public.orders
for insert
to authenticated
with check (
  auth.uid() is not null
  and auth.uid() = user_id
  and status = '입금대기'
);

-- Supabase API 스키마 캐시 새로고침
notify pgrst, 'reload schema';
