# 두고미디어 최종 배포 안내 (Vercel CLI · 도메인 · 메일 · 검색 등록)

지금 운영 주소: https://doogo-media.vercel.app
Vercel 팀 `sanjipaldo` · 프로젝트 `doogo-media` · Root Directory `doogo-media` · 서울 리전(icn1)

---

## 1. Vercel CLI 준비 (처음 한 번)

```bash
npm i -g vercel          # CLI 설치
vercel login             # 브라우저로 로그인
cd sanjipaldo            # ⚠️ 저장소 루트에서 실행 (doogo-media 폴더 안이 아니에요)
vercel link --yes --scope sanjipaldo --project doogo-media
```

> 프로젝트 설정에 Root Directory가 `doogo-media`로 잡혀 있어서, CLI는 **저장소 루트**에서 실행해야 해요.
> `doogo-media` 폴더 안에서 실행하면 `doogo-media/doogo-media`를 찾다가 실패해요.

## 2. 배포 명령

```bash
vercel --prod            # 운영 배포 (미리보기 배포는 꺼 두었어요 → 아래 8번)
vercel ls doogo-media    # 배포 목록
vercel logs doogo-media.vercel.app   # 운영 로그 보기
vercel rollback          # 문제가 생기면 바로 이전 운영 배포로 되돌리기
```

## 3. 환경 변수

| 이름 | 필수 | 설명 |
| --- | --- | --- |
| `SITE_URL` | ✅ | 공개 주소. 도메인 연결 뒤 `https://새도메인`으로 바꿔요 (메일 링크·사이트맵·검색 대표 주소에 쓰여요) |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | ✅ | 관리자 로그인. **지금 `admin` / `admin`이라 꼭 바꿔 주세요** |
| `AUTH_SECRET` | ✅ | 로그인 세션 서명 키 (설정됨) |
| `BLOB_READ_WRITE_TOKEN` | ✅ | 데이터 저장소 (Blob 연결로 자동 설정됨) |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` | 메일 | 자동 메일 발송 서버 (아래 4번) |
| `ADMIN_NOTIFY_EMAIL` | 메일 | 문의·예약 알림 받을 주소 (여러 개면 쉼표) |
| `MAIL_FROM` | 선택 | 보내는 사람 표시. 예: `두고미디어 <보내는주소>` |
| `MAIL_REPLY_TO` | 선택 | 고객이 답장하면 받을 주소 (비우면 알림 주소) |
| `GOOGLE_SITE_VERIFICATION` | 검색 | 구글 서치 콘솔 인증 코드 (아래 6번) |
| `NAVER_SITE_VERIFICATION` | 검색 | 네이버 서치어드바이저 인증 코드 (아래 6번) |

CLI로 넣기 (값은 명령 실행 후 입력창에 붙여 넣어요. 채팅이나 문서에 비밀번호를 적지 마세요):

```bash
vercel env add ADMIN_PASSWORD production --sensitive
vercel env add SMTP_PASS production --sensitive
vercel env add SITE_URL production
vercel env ls production          # 들어간 이름 확인 (값은 안 보여요)
vercel --prod                     # 환경 변수는 다시 배포해야 반영돼요
```

대시보드로 넣어도 같아요: Vercel → doogo-media → Settings → Environment Variables.

## 4. 자동 메일 켜기 (1:1 문의 답변 메일)

관리자에서 문의에 **답변 메일 보내기**를 누르면 고객 메일로 바로 발송돼요. 접수 즉시 고객 자동 회신과 관리자 알림도 나가요.
지금은 SMTP 값이 없어서 기록만 남고 실제 발송은 안 돼요. Gmail 기준:

1. 보내는 구글 계정 → 보안 → **2단계 인증** 켜기
2. 보안 → **앱 비밀번호** → 16자리 생성
3. 환경 변수:
   ```
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=465
   SMTP_USER=보내는계정@gmail.com
   SMTP_PASS=앱비밀번호16자리 (띄어쓰기 없이)
   ADMIN_NOTIFY_EMAIL=알림받을주소
   ```
4. `vercel --prod`로 다시 배포 → 관리자 → 사이트 설정 → **테스트 메일 보내기**로 확인

네이버 메일은 `smtp.naver.com` / `465` (네이버 메일 설정에서 SMTP 사용을 켜야 해요), 하이웍스·다우오피스 등은 각 서비스의 SMTP 주소를 넣으면 돼요.

## 5. 도메인 연결

```bash
vercel domains add 새도메인.com doogo-media
vercel domains add www.새도메인.com doogo-media
vercel domains inspect 새도메인.com     # 넣어야 할 DNS 값 확인
```

도메인을 산 곳(가비아·후이즈·카페24 등) DNS 설정에 아래를 넣어요. (정확한 값은 `inspect` 결과나 Vercel 대시보드 Domains 화면이 우선이에요)

| 호스트 | 타입 | 값 |
| --- | --- | --- |
| `@` (루트) | A | `76.76.21.21` |
| `www` | CNAME | `cname.vercel-dns.com` |

연결되면 Vercel이 HTTPS 인증서를 자동으로 붙여요. 대시보드 Domains에서 `www` → 루트로 리디렉트하도록 고르면 주소가 하나로 정리돼요.

**도메인 연결 뒤 꼭 할 것**
1. `SITE_URL`을 `https://새도메인.com`으로 바꾸고 `vercel --prod`
2. `https://새도메인.com/sitemap.xml`, `/robots.txt`가 새 주소로 나오는지 확인

## 6. 구글 · 네이버 검색 등록

이미 준비된 것: 페이지별 제목·설명, 공유 이미지(카카오톡·페이스북 미리보기), `sitemap.xml`, `robots.txt`, 회사·스튜디오 구조화 데이터(주소·지도 좌표·인스타·유튜브), 파비콘. 관리자 화면은 검색에서 빠지도록 막아 뒀어요.

**구글 서치 콘솔** (https://search.google.com/search-console)
1. 속성 추가 → **URL 접두어** → `https://새도메인.com`
2. 인증 방법 **HTML 태그** → `content="…"` 안의 값만 복사
3. `vercel env add GOOGLE_SITE_VERIFICATION production` → 붙여 넣기 → `vercel --prod`
4. 서치 콘솔에서 **확인** → 왼쪽 **Sitemaps**에 `sitemap.xml` 제출
5. **URL 검사**에 메인 주소를 넣고 **색인 생성 요청**

**네이버 서치어드바이저** (https://searchadvisor.naver.com)
1. 웹마스터 도구 → 사이트 등록 → `https://새도메인.com`
2. 소유확인 **HTML 태그** → `content="…"` 값 복사
3. `vercel env add NAVER_SITE_VERIFICATION production` → 붙여 넣기 → `vercel --prod`
4. **소유확인** → 요청 → **사이트맵 제출**: `https://새도메인.com/sitemap.xml`
5. 요청 → **웹 페이지 수집**에 메인 주소 입력
6. 검증 → **robots.txt**, **웹 페이지 최적화**로 점검

> 네이버 검색 결과의 지도·전화 정보는 **네이버 스마트플레이스**(업체 등록)에서 따로 관리돼요. 플레이스에 홈페이지 주소를 새 도메인으로 넣어 주세요.

## 7. 배포 전 최종 점검표

- [ ] 관리자 비밀번호 바꾸기: 관리자 › 내 계정 › 비밀번호 변경 (바꾼 뒤로는 `ADMIN_PASSWORD` 대신 새 비밀번호로 로그인)
- [ ] 관리자 › 내 계정 › 비밀번호 찾기 이메일 인증 (안 하면 `ADMIN_NOTIFY_EMAIL` 첫 주소로 재설정 메일이 가요)
- [ ] SMTP 환경 변수 넣고 테스트 메일 받기
- [ ] 관리자 → 사이트 설정 → 회사 정보(대표자·사업자등록번호·대표 전화·이메일) 채우기
- [ ] 1:1 문의 남기기 → 관리자에서 답변 → 고객 메일 도착 확인
- [ ] 도메인 연결 → `SITE_URL` 변경 → 재배포
- [ ] 구글·네이버 인증 코드 넣고 사이트맵 제출

## 8. 다른 브랜치의 "Preview deployment failed" 메일

이 저장소에는 두고미디어 말고 다른 서비스(두고푸드 등)의 작업 브랜치도 함께 올라와요.
Vercel `doogo-media` 프로젝트가 이 저장소에 연결돼 있어서, 예전에는 **어느 브랜치에 올려도** 두고미디어 미리보기 빌드가 돌았어요.
`doogo-media` 폴더가 없는 브랜치에서는 아래 오류로 실패하고 메일이 왔어요. 운영 사이트에는 영향이 없어요.

```
The specified Root Directory "doogo-media" does not exist.
```

그래서 `doogo-media` 프로젝트의 **미리보기(Preview) 배포를 꺼 두었어요** (2026-12-06).
운영 배포는 지금처럼 `vercel --prod` 또는 관리 도구로 직접 올리면 그대로 돼요.

- 미리보기가 다시 필요하면: Vercel → doogo-media → Settings → Environments → Preview에서 다시 켤 수 있어요.
  다시 켜면 다른 브랜치에서 같은 실패 메일이 또 올 수 있어요.
- 혹시 "**Production** deployment failed" 메일이 같은 오류로 오면, 저장소 기본 브랜치(다른 서비스 브랜치)에 올린 커밋이 원인이에요.
  운영 사이트는 그대로예요. Settings → Environments → Production에서 브랜치 자동 배포(Branch Tracking)를 끄면 더 오지 않아요.

