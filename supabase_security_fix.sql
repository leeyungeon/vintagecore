-- VINTAGECORE RLS 보안 점검 후속 조치
-- 1) promo_banners: 로그인한 모든 회원에게 열려 있던 쓰기 정책(promo_banners_auth_write) 제거,
--    관리자(admin_users 등록 계정) 전용 쓰기 정책(promo_banners_admin_write) 추가
-- 2) orders: 직접 INSERT 정책 제거. 주문은 관리자 검증 RPC(create_verified_order, security definer)로만 생성
--    -> 가입자가 '입금확인'·'배송중'·'완료' 상태의 가짜 주문으로 매출 통계를 오염시키는 것 방지
-- 3) create_verified_order 실행 권한을 로그인 사용자(authenticated)와 service_role로 제한
-- 4) 6개 테이블 RLS 켜짐 상태 보장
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

-- 2) orders: 직접 INSERT 금지 (검증된 RPC로만 주문 생성)
drop policy if exists "orders_insert_own" on public.orders;
revoke insert on public.orders from public, anon, authenticated;

-- 3) create_verified_order: 로그인 사용자만 실행 가능
do $$
declare
  fn record;
begin
  for fn in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'create_verified_order'
  loop
    execute format('revoke all on function %s from public', fn.sig);
    execute format('revoke all on function %s from anon', fn.sig);
    execute format('grant execute on function %s to authenticated', fn.sig);
    execute format('grant execute on function %s to service_role', fn.sig);
  end loop;
end $$;

-- Supabase API 스키마 캐시 새로고침
notify pgrst, 'reload schema';
