-- VINTAGECORE 매출 통계(일별/주별/월별) Supabase 집계 함수 및 인덱스
-- public.orders 테이블을 기간별로 합산합니다.
-- 매출과 주문 건수에는 입금확인·배송중·완료 상태 주문만 포함합니다. (입금대기, 취소 제외)
-- 기간 구분은 한국 시간(Asia/Seoul) 기준이며, 주별은 월요일 시작입니다.
-- 시작일/종료일(p_start_date, p_end_date)을 주면 그 날짜 범위만 조회합니다. 종료일 포함.

-- 기간 조회용 인덱스
create index if not exists orders_created_at_idx on public.orders (created_at);
create index if not exists orders_status_created_at_idx on public.orders (status, created_at);

-- 이전 버전(기간 개수만 받던 함수) 제거
drop function if exists public.get_sales_stats(text, integer);

-- 관리자 전용 기간별 매출 집계 RPC
-- p_period    : 'day' | 'week' | 'month'
-- p_limit     : 시작일/종료일이 없을 때 최근 몇 기간까지 볼지 (1~366, 기본 30)
-- p_start_date: 조회 시작일 (선택, 한국 시간 기준)
-- p_end_date  : 조회 종료일 (선택, 한국 시간 기준, 종료일 포함)
-- 반환        : bucket_start(기간 시작일), order_count(주문 건수), total_amount(매출 합계)
create or replace function public.get_sales_stats(
  p_period text default 'day',
  p_limit integer default 30,
  p_start_date date default null,
  p_end_date date default null
)
returns table (
  bucket_start date,
  order_count bigint,
  total_amount bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_period text := lower(coalesce(nullif(trim(p_period), ''), 'day'));
  v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 366);
  v_unit interval;
  v_now_kst timestamp := now() at time zone 'Asia/Seoul';
  v_today date;
  v_use_range boolean := (p_start_date is not null or p_end_date is not null);
  v_range_start date;
  v_range_end date;
  v_bucket_start date;
  v_bucket_end date;
  v_max_days integer;
begin
  -- 관리자(admin_users 등록 계정)만 조회 가능
  if not exists (
    select 1 from public.admin_users a where a.user_id = auth.uid()
  ) then
    raise exception '관리자만 조회할 수 있습니다.' using errcode = '42501';
  end if;

  if v_period in ('day', 'daily') then
    v_period := 'day';
    v_unit := interval '1 day';
    v_max_days := 366;
  elsif v_period in ('week', 'weekly') then
    v_period := 'week';
    v_unit := interval '1 week';
    v_max_days := 731;
  elsif v_period in ('month', 'monthly') then
    v_period := 'month';
    v_unit := interval '1 month';
    v_max_days := 1096;
  else
    raise exception '기간 단위는 day, week, month 중 하나여야 합니다.';
  end if;

  v_today := v_now_kst::date;

  if v_use_range then
    v_range_end := coalesce(p_end_date, v_today);
    v_range_start := coalesce(
      p_start_date,
      (date_trunc(v_period, v_range_end::timestamp) - ((v_limit - 1) * v_unit))::date
    );
    if v_range_start > v_range_end then
      raise exception '시작일은 종료일보다 늦을 수 없습니다.';
    end if;
    if (v_range_end - v_range_start) > v_max_days then
      raise exception '조회 기간이 너무 깁니다. 기간을 줄여 주세요.';
    end if;
    v_bucket_start := date_trunc(v_period, v_range_start::timestamp)::date;
    v_bucket_end := date_trunc(v_period, v_range_end::timestamp)::date;
  else
    v_range_end := v_today;
    v_bucket_end := date_trunc(v_period, v_now_kst)::date;
    v_bucket_start := (date_trunc(v_period, v_now_kst) - ((v_limit - 1) * v_unit))::date;
    v_range_start := v_bucket_start;
  end if;

  return query
  with buckets as (
    select generate_series(v_bucket_start::timestamp, v_bucket_end::timestamp, v_unit)::date as bucket_start
  ),
  agg as (
    select
      date_trunc(v_period, (o.created_at at time zone 'Asia/Seoul'))::date as bucket_start,
      count(*)::bigint as order_count,
      coalesce(sum(greatest(coalesce(o.total_amount, 0), 0)), 0)::bigint as total_amount
    from public.orders o
    where o.created_at >= (v_range_start::timestamp at time zone 'Asia/Seoul')
      and o.created_at < ((v_range_end + 1)::timestamp at time zone 'Asia/Seoul')
      and o.status in ('입금확인', '배송중', '완료')
    group by 1
  )
  select
    b.bucket_start,
    coalesce(a.order_count, 0)::bigint as order_count,
    coalesce(a.total_amount, 0)::bigint as total_amount
  from buckets b
  left join agg a on a.bucket_start = b.bucket_start
  order by b.bucket_start;
end;
$$;

-- 익명/공개 사용자는 실행 불가, 로그인 사용자만 실행 허용(함수 내부에서 관리자 재확인)
revoke all on function public.get_sales_stats(text, integer, date, date) from public;
revoke all on function public.get_sales_stats(text, integer, date, date) from anon;
grant execute on function public.get_sales_stats(text, integer, date, date) to authenticated;

-- Supabase API 스키마 캐시 새로고침
notify pgrst, 'reload schema';
