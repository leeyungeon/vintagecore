-- VINTAGECORE 주문 생성 RPC(create_verified_order) 보안 보강
-- 기존 함수의 문제점:
--  1) DB에 없는 상품 id가 오면 클라이언트가 보낸 가격을 그대로 사용 -> 임의 금액 주문 가능
--  2) 합계에 수량(qty)을 곱하지 않음 -> 수량과 금액이 맞지 않음
--  3) 주문 items를 클라이언트 값 그대로 저장 -> 상품명·가격·사이즈 위조 가능
--  4) 수량·상품 개수·문자열 길이·주문번호 검증 없음
-- 보강 내용:
--  - 상품은 반드시 public.products에 있어야 하고, 가격·이름·사이즈는 DB 값만 사용
--  - 수량(1~99)을 검증하고 합계 = DB 가격 x 수량으로 계산
--  - 저장되는 items도 DB 값으로 다시 구성
--  - 품절 상품 거부, 상품 종류 50개 제한, 문자열 길이 제한, 주문번호 형식·중복 검사
--  - 상태는 '입금대기' 고정, user_id는 auth.uid()만 사용 (기존과 동일)
--  - anon/public 실행 권한 회수, authenticated만 실행 허용
-- 여러 번 실행해도 안전합니다.

create or replace function public.create_verified_order(
  p_order_number text,
  p_customer_name text,
  p_customer_phone text,
  p_customer_address text,
  p_refund_account text,
  p_depositor_name text,
  p_items jsonb,
  p_customs_id text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_item jsonb;
  v_prod record;
  v_qty integer;
  v_clean_items jsonb := '[]'::jsonb;
  v_total_amount numeric := 0;
  v_clean_customs_id text := left(upper(btrim(coalesce(p_customs_id, ''))), 30);
  v_order_number text := btrim(coalesce(p_order_number, ''));
  v_depositor text := left(btrim(coalesce(p_depositor_name, '')), 80);
  v_inserted_order public.orders%rowtype;
begin
  if v_user_id is null then
    raise exception '로그인이 필요합니다.' using errcode = '42501';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception '주문 상품이 비어 있습니다.';
  end if;

  if jsonb_array_length(p_items) > 50 then
    raise exception '한 번에 주문할 수 있는 상품은 50개까지입니다.';
  end if;

  if v_order_number !~ '^VC-[0-9]{8}-[0-9]{6}$' then
    raise exception '주문번호 형식이 올바르지 않습니다.';
  end if;

  if exists (select 1 from public.orders o where o.order_number = v_order_number) then
    raise exception '이미 사용 중인 주문번호입니다. 다시 시도해 주세요.';
  end if;

  if v_depositor = '' then
    raise exception '입금자명을 입력해 주세요.';
  end if;

  -- 상품별 품절 여부 확인 + DB 기준 금액 합산 (가격 x 수량)
  for v_item in select * from jsonb_array_elements(p_items)
  loop
    begin
      v_qty := (v_item ->> 'qty')::integer;
    exception when others then
      v_qty := null;
    end;
    if v_qty is null or v_qty < 1 or v_qty > 99 then
      raise exception '수량은 1~99 사이여야 합니다.';
    end if;

    select id, name, price, size, is_sold_out
    into v_prod
    from public.products
    where id::text = coalesce(v_item ->> 'id', '');

    if not found then
      raise exception '존재하지 않는 상품이 포함되어 있습니다.';
    end if;

    if coalesce(v_prod.is_sold_out, false) then
      raise exception '품절된 상품이 포함되어 있습니다: % (%)', v_prod.name, v_prod.size;
    end if;

    v_total_amount := v_total_amount + greatest(coalesce(v_prod.price, 0), 0) * v_qty;

    v_clean_items := v_clean_items || jsonb_build_array(
      jsonb_build_object(
        'id', v_prod.id,
        'name', v_prod.name,
        'price', coalesce(v_prod.price, 0),
        'size', v_prod.size,
        'qty', v_qty
      )
    );
  end loop;

  insert into public.orders (
    order_number,
    user_id,
    customer_name,
    customer_phone,
    customer_address,
    refund_account,
    depositor_name,
    customs_id,
    total_amount,
    items,
    status
  )
  values (
    v_order_number,
    v_user_id,
    left(btrim(coalesce(p_customer_name, '')), 80),
    left(btrim(coalesce(p_customer_phone, '')), 40),
    left(btrim(coalesce(p_customer_address, '')), 240),
    left(btrim(coalesce(p_refund_account, '')), 100),
    v_depositor,
    nullif(v_clean_customs_id, ''),
    v_total_amount,
    v_clean_items,
    '입금대기'
  )
  returning * into v_inserted_order;

  return to_jsonb(v_inserted_order);
end;
$$;

-- 익명/공개 사용자는 실행 불가, 로그인 사용자만 실행 허용
revoke all on function public.create_verified_order(text, text, text, text, text, text, jsonb, text) from public;
revoke all on function public.create_verified_order(text, text, text, text, text, text, jsonb, text) from anon;
grant execute on function public.create_verified_order(text, text, text, text, text, text, jsonb, text) to authenticated;
grant execute on function public.create_verified_order(text, text, text, text, text, text, jsonb, text) to service_role;
