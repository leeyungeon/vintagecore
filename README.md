# VINTAGECORE Bundle (v3)

## 주요 패치 내역
1. **회원가입 오류 수정**: `js/app.js`의 `#refundAccount` → `#userRefundAccount` ID 불일치 수정
2. **정책 모달 오류 수정**: `js/app.js`의 `#policyModalBody` → `#policyModalContent` ID 수정 및 `terms`, `inquiry` 항목 추가, `#closePolicyModalBtn` / `[data-policy]` 연결
3. **누락 이벤트 연결**: 정렬 드롭다운(`#sortTriggerBtn`), 공지보기(`#openNoticeNavBtn`), 약관보기(`#openSignupTermsBtn`), 장바구니로 돌아가기(`#backToCartBtn`) 클릭 이벤트 연결
4. **상품 상세(PDP) 이미지 화살표 수정**: `#pdpPrevImgBtn` / `#pdpNextImgBtn` 클릭 시 이전·다음 이미지로 이동하도록 수정
5. **장바구니 수량 0 이하 삭제 수정**: `updateCartQty`에서 수량이 0 이하일 때 정상 삭제되도록 수정
6. **프로모 배너 Supabase 연동**: `promo_banners` 테이블에서 배너를 불러오고 관리자에서 추가/수정/삭제/순서변경 시 Supabase에 저장되도록 수정 (`supabase_promo_banners.sql` 포함)
7. **드로어 CSS 호환성 보강**: `.category-drawer.open`, `.drawer-backdrop.open` 클래스 스타일 추가
