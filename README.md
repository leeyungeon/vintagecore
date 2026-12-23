# VintageCore Split Bundle (`vintagecore-split.zip`)

기존 단일 파일(`index.html`)에 모여 있던 CSS, 공지 팝업 스크립트, Supabase 인증/프로필, 상품/카탈로그/배너 로직, 장바구니·주문·계정 로직, 관리자·GitHub 동기화 로직을 역할별 파일로 분리한 패키지입니다.

## 폴더 및 파일 구성

- `index.html` — 메인 HTML 구조 및 모듈 진입점(`js/app.js`)
- `css/styles.css` — 분리된 스타일시트
- `js/notice.js` — 공지 팝업 체크박스 및 입장 처리 스크립트
- `js/supabase-client.js` — Supabase 클라이언트, 공용 `store` 상태, 세션/프로필/관리자 검증
- `js/catalog.js` — 브랜드/카테고리/배너 관리, 상품 그룹화(`buildProductGroups`), 정렬 및 상품 카드 렌더링
- `js/cart-order.js` — 상품 상세(PDP), 장바구니 및 드로어, 무통장입금 주문 접수, 내 주문 및 계정 설정
- `js/admin-github.js` — 관리자 콘솔, 상품/재고/품절/추천 관리, `products.js` 및 `vercel.json` 생성, PBKDF2 + AES-GCM 토큰 암호화 및 GitHub Contents API 커밋
- `js/app.js` — 히어로 슬라이더, 이벤트 위임, 인증 상태 구독 및 초기 부팅 진입점

## GitHub에 올려 테스트하는 방법

1. 저장소 루트에 `index.html`, `css/`, `js/` 폴더를 업로드합니다.
2. 기존에 사용하던 `brands/<브랜드>/products.js` 또는 `products.js` 파일이 있다면 함께 저장소 루트/경로에 유지합니다.
3. GitHub Pages, Vercel, 또는 로컬 HTTP 서버(`npx serve`)로 접속해 테스트합니다 (`file://` 프로토콜 직접 열기는 ES 모듈/CORS 제한으로 동작하지 않을 수 있습니다).
