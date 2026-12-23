-- VINTAGECORE 프로모 배너 Supabase 저장용 테이블 및 RLS 정책
create table if not exists public.promo_banners (
  id text primary key,
  sort_order integer not null default 0,
  enabled boolean not null default true,
  title text not null default '',
  subtitle text not null default '',
  title_color text not null default '#ffffff',
  subtitle_color text not null default '#cccccc',
  bg_color text not null default '#0b0b0b',
  title_size integer not null default 26,
  subtitle_size integer not null default 15,
  img text not null default '',
  link text not null default '',
  position text not null default 'after-bestseller',
  text_align text not null default 'left',
  img_position text not null default 'right center',
  updated_at timestamptz not null default now()
);

alter table public.promo_banners enable row level security;

-- 누구나 배너 조회 가능
drop policy if exists "promo_banners_select_all" on public.promo_banners;
create policy "promo_banners_select_all"
on public.promo_banners
for select
using (true);

-- 관리자(admin_users 등록 계정)만 추가/수정/삭제 가능
drop policy if exists "promo_banners_admin_write" on public.promo_banners;
create policy "promo_banners_admin_write"
on public.promo_banners
for all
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

-- 기본 배너 1건 시드
insert into public.promo_banners (
  id, sort_order, enabled, title, subtitle,
  title_color, subtitle_color, bg_color,
  title_size, subtitle_size, img, link,
  position, text_align, img_position
) values (
  'banner-1', 0, true, 'VINTAGECORE 엄격한 검수', '엄격한 가이드 바로 확인',
  '#ffffff', '#cccccc', '#0b0b0b',
  26, 15, '', '',
  'after-bestseller', 'left', 'right center'
)
on conflict (id) do nothing;
