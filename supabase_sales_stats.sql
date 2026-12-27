-- VINTAGECORE 매출 통계(일별/주별/월별) Supabase 집계 함수 및 인덱스
-- public.orders 테이블을 기간별로 합산합니다.
-- 매출과 주문 건수에는 입금확인·배송중·완료 상태 주문만 포함합니다. (입금대기, 취소 제외)
-- 기간 구분은 한국 시간(Asia/Seoul) 기준이며, 주별은 월요일 시작입니다.

-- 기간 조회용 인덱스
create index if not exists orders_created_at_idx on public.orders (created_at);
create index if not exists orders_status_created_at_idx on public.orders (status, created_at);

-- 관리자 전용 기간별 매출 집계 RPC
-- p_period: 'day' | 'week' | 'month'
-- p_limit : 최근 몇 기간까지 볼지 (1~366, 기본 30)
-- 반환   : bucket_start(기간 시작일), order_count(주문 건수), total_amount(매출 합계)
create or replace function public.get_sales_stats(p_period text default 'day', p_limit integer default 30)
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
  v_current_date date;
  v_start_date date;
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
  elsif v_period in ('week', 'weekly') then
    v_period := 'week';
    v_unit := interval '1 week';
  elsif v_period in ('month', 'monthly') then
    v_period := 'month';
    v_unit := interval '1 month';
  else
    raise exception '기간 단위는 day, week, month 중 하나여야 합니다.';
  end if;

  v_current_date := date_trunc(v_period, v_now_kst)::date;
  v_start_date := (date_trunc(v_period, v_now_kst) - ((v_limit - 1) * v_unit))::date;

  return query
  with buckets as (
    select generate_series(v_start_date::timestamp, v_current_date::timestamp, v_unit)::date as bucket_start
  ),
  agg as (
    select
      date_trunc(v_period, (o.created_at at time zone 'Asia/Seoul'))::date as bucket_start,
      count(*)::bigint as order_count,
      coalesce(sum(greatest(coalesce(o.total_amount, 0), 0)), 0)::bigint as total_amount
    from public.orders o
    where o.created_at >= (v_start_date::timestamp at time zone 'Asia/Seoul')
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
revoke all on function public.get_sales_stats(text, integer) from public;
revoke all on function public.get_sales_stats(text, integer) from anon;
grant execute on function public.get_sales_stats(text, integer) to authenticated;
