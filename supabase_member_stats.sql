-- VINTAGECORE 신규 가입 회원 통계(일별/주별/월별) 및 회원 목록 Supabase 함수
-- public.get_member_stats: auth.users 가입 시각(created_at)을 기간별로 집계합니다.
-- public.get_new_members : 기간 내 신규 가입 회원의 이름·이메일·가입일 목록을 최신순으로 반환합니다.
-- 두 함수 모두 관리자 계정(admin_users 등록 계정)만 실행할 수 있습니다. (함수 내부에서 확인)
-- 집계/목록에서는 관리자 계정(admin_users 등록 계정)을 제외합니다.
-- 기간 구분은 한국 시간(Asia/Seoul) 기준이며, 주별은 월요일 시작입니다.
-- 시작일/종료일(p_start_date, p_end_date)을 주면 그 날짜 범위만 조회합니다. 종료일 포함.
-- 참고: auth.users는 Supabase가 소유하므로 SQL 편집기(postgres)에서 인덱스를 추가할 수 없습니다.
--       별도 인덱스는 만들지 않으며, 회원이 많아지면 public 스키마 집계 테이블 도입을 검토하세요.

-- 이전 버전(기간 개수만 받던 함수) 제거
drop function if exists public.get_member_stats(text, integer);
drop function if exists public.get_new_members(text, integer);

-- 관리자 전용 기간별 신규 가입 회원 집계 RPC
-- p_period    : 'day' | 'week' | 'month'
-- p_limit     : 시작일/종료일이 없을 때 최근 몇 기간까지 볼지 (1~366, 기본 30)
-- p_start_date: 조회 시작일 (선택, 한국 시간 기준)
-- p_end_date  : 조회 종료일 (선택, 한국 시간 기준, 종료일 포함)
-- 반환        : bucket_start(기간 시작일), member_count(신규 가입자 수)
create or replace function public.get_member_stats(
  p_period text default 'day',
  p_limit integer default 30,
  p_start_date date default null,
  p_end_date date default null
)
returns table (
  bucket_start date,
  member_count bigint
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
      date_trunc(v_period, (u.created_at at time zone 'Asia/Seoul'))::date as bucket_start,
      count(*)::bigint as member_count
    from auth.users u
    where u.created_at >= (v_range_start::timestamp at time zone 'Asia/Seoul')
      and u.created_at < ((v_range_end + 1)::timestamp at time zone 'Asia/Seoul')
      and not exists (
        select 1 from public.admin_users a where a.user_id = u.id
      )
    group by 1
  )
  select
    b.bucket_start,
    coalesce(a.member_count, 0)::bigint as member_count
  from buckets b
  left join agg a on a.bucket_start = b.bucket_start
  order by b.bucket_start;
end;
$$;

-- 관리자 전용 기간 내 신규 가입 회원 목록 RPC
-- p_period    : 'day' | 'week' | 'month' (통계와 같은 기간 범위 계산에 사용)
-- p_limit     : 시작일/종료일이 없을 때 최근 몇 기간까지 볼지 (1~366, 기본 30)
-- p_start_date: 조회 시작일 (선택, 한국 시간 기준)
-- p_end_date  : 조회 종료일 (선택, 한국 시간 기준, 종료일 포함)
-- p_list_limit: 목록 최대 인원 (1~500, 기본 100)
-- 반환        : name(이름), email(이메일), joined_at(가입 시각)
create or replace function public.get_new_members(
  p_period text default 'day',
  p_limit integer default 30,
  p_start_date date default null,
  p_end_date date default null,
  p_list_limit integer default 100
)
returns table (
  name text,
  email text,
  joined_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_period text := lower(coalesce(nullif(trim(p_period), ''), 'day'));
  v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 366);
  v_list_limit integer := least(greatest(coalesce(p_list_limit, 100), 1), 500);
  v_unit interval;
  v_now_kst timestamp := now() at time zone 'Asia/Seoul';
  v_today date;
  v_use_range boolean := (p_start_date is not null or p_end_date is not null);
  v_range_start date;
  v_range_end date;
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
  else
    v_range_end := v_today;
    v_range_start := (date_trunc(v_period, v_now_kst) - ((v_limit - 1) * v_unit))::date;
  end if;

  return query
  select
    coalesce(nullif(trim(p.name), ''), nullif(trim(u.raw_user_meta_data ->> 'name'), ''), '-')::text as name,
    coalesce(nullif(trim(u.email), ''), nullif(trim(p.email), ''), '-')::text as email,
    u.created_at as joined_at
  from auth.users u
  left join public.profiles p on p.user_id = u.id
  where u.created_at >= (v_range_start::timestamp at time zone 'Asia/Seoul')
    and u.created_at < ((v_range_end + 1)::timestamp at time zone 'Asia/Seoul')
    and not exists (
      select 1 from public.admin_users a where a.user_id = u.id
    )
  order by u.created_at desc
  limit v_list_limit;
end;
$$;

-- 익명/공개 사용자는 실행 불가, 로그인 사용자만 실행 허용(함수 내부에서 관리자 재확인)
revoke all on function public.get_member_stats(text, integer, date, date) from public;
revoke all on function public.get_member_stats(text, integer, date, date) from anon;
grant execute on function public.get_member_stats(text, integer, date, date) to authenticated;

revoke all on function public.get_new_members(text, integer, date, date, integer) from public;
revoke all on function public.get_new_members(text, integer, date, date, integer) from anon;
grant execute on function public.get_new_members(text, integer, date, date, integer) to authenticated;

-- Supabase API 스키마 캐시 새로고침
notify pgrst, 'reload schema';
