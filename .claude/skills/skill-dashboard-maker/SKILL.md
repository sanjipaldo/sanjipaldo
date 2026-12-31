---
name: "skill-dashboard-maker"
description: "내 Claude 스킬을 읽어 3D 스킬 대시보드 HTML을 만든다(입체 카테고리 지도, 키캡 카드, 즐겨찾기·상태·메모 관리, 프롬프트 복사). 기본은 내가 등록한 스킬+플러그인만, 이전 파일을 첨부하면 바뀐 스킬만 갱신한다. 평면(클래식) 디자인도 고를 수 있다."
---

# skill-dashboard-maker (v1.3)

등록된 스킬 폴더를 스크립트로 수집하고, 각 SKILL.md를 읽어 사용법을 정리한 뒤,
`assets/dashboard-template.html`(3D, 기본)에 넣어 **스킬 대시보드 HTML 한 장**을 만든다.
디자인은 템플릿이 정하므로 새로 짜지 않는다. Claude가 하는 일은 각 스킬의 내용을 정확하게 정리하는 것이다.

결과물: `skill-dashboard_v<N>.0.html` (인터넷 없이도 열리는 단일 파일. 검색, 카테고리 필터, 스킬 상세, 프롬프트 복사, 라이트·다크 모드, 휴대폰 화면 지원)

### 디자인 (v1.3)

| 디자인 | 언제 | 화면 |
|---|---|---|
| **3d (기본)** | 따로 말이 없을 때 | 카테고리를 입체 타워로 세운 지도(높이 = 스킬 수, 누르면 필터), 눌리는 관리 블록, 키캡 모양 스킬 카드, 상세 패널(휴대폰은 아래에서 올라오는 시트) |
| classic | "평면으로", "클래식 디자인으로", "예전 디자인으로" 요청 | v1.2의 막대그래프·목록 디자인 |

3D 디자인의 글꼴: 제목·큰 글·라벨·자막은 G마켓 산스 Bold, 출처 줄·저장소 카드 등 그 밖의 글은 G마켓 산스 Medium, G마켓 산스에 없는 기호(✕ 등)는 본고딕(Noto Sans KR)이 대신 표시한다. G마켓 산스는 `assets/fonts-gmarket.css`(woff2 내장)에서 빌드 때 자동으로 들어가므로 따로 불러오지 않는다(결과 파일 약 1.2MB).

3D 디자인에는 **관리 기능**이 들어 있다: 즐겨찾기(☆), 상태(사용 중 / 점검 필요 / 보관), 스킬별 메모, 프롬프트 복사 횟수와 최근 쓴 스킬.
- 관리 데이터는 대시보드 HTML 안에 들어가지 않는다. 아티팩트로 열면 사용자 계정의 개인 저장소에(기기 간 동기화), 파일로 열면 그 브라우저에 저장된다.
- 그래서 갱신할 때 **같은 아티팩트를 갱신**해야 관리 데이터가 이어진다(새 링크를 만들면 처음부터 시작).

---

## 시작 전 확인

- 이 스킬은 코드 실행(파일 생성) 기능이 켜져 있어야 한다. 꺼져 있으면 "설정 → 기능에서 '코드 실행 및 파일 생성'을 켠 뒤 다시 요청해 주세요"라고 안내하고 멈춘다.
- 스크립트 경로는 이 SKILL.md가 있는 폴더 기준이다. 아래에서 `$SKILL`은 이 폴더를 뜻한다(예: `/mnt/skills/user/skill-dashboard-maker`).

---

## STEP 0. 대시보드 이름과 범위 정하기

### 이름

대시보드 제목은 **이 대시보드를 쓰는 사용자 본인의 이름**으로 만든다: "<이름>의 스킬 대시보드".
이 스킬 파일에는 어떤 개인·회사 이름도 들어 있지 않으며, 제목에는 사용자에게서 온 이름만 쓴다.

이름을 정하는 순서:
1. 이번 요청에 이름이 있으면 그 이름 (예: "김민지 이름으로 만들어줘"). 사용자가 제목 전체를 정해 주면("'마케팅팀 스킬 모음'으로 해줘") 그 제목을 그대로 쓴다.
2. 이전 대시보드를 첨부한 갱신이면 STEP 2의 `plan`이 출력하는 `OWNER`를 그대로 이어받는다. 다시 묻지 않는다.
3. 이 대화나 사용자 프로필·메모리로 사용자 이름을 이미 알고 있으면 그 이름을 쓰고, 첫 안내에 "대시보드 이름은 '<이름>의 스킬 대시보드'로 할게요. 바꾸려면 말씀해 주세요."라고 알린다.
4. 그래도 모르면 수집을 시작하기 전에 한 번만 묻는다: "대시보드 제목에 넣을 이름을 알려 주세요. 이름 없이 만들려면 '이름 없이'라고 해 주세요." 답이 '이름 없이'이거나 이름을 주지 않으면 '나의 스킬 대시보드'로 만든다.

지키는 것:
- 이 스킬의 예시·문서에 나오는 이름을 제목이나 본문에 쓰지 않는다. 회사명·소속·연락처를 덧붙이지 않는다(사용자가 직접 제목에 넣어 달라고 한 경우만 예외).
- 정한 이름은 STEP 4에서 `--owner`로 넘긴다. 제목 전체를 받았으면 `--title`로 넘긴다.

### 범위

| 범위 | 언제 | 포함 | 제외 |
|---|---|---|---|
| **내 스킬 (기본)** | 따로 말이 없을 때 | 사용자가 직접 등록한 스킬 + 사용자가 올린 플러그인의 스킬 | Anthropic 기본 제공 스킬(docx·pdf·pptx·xlsx, 예시 스킬 등), Anthropic 카탈로그 플러그인 |
| 전체 | "기본 스킬도 포함해서", "전체 스킬로" 요청 | 스킬 폴더에 켜진 스킬 전부 | 플러그인 |

- 첫 안내에 범위를 한 줄로 알린다(예: "내가 등록한 스킬과 플러그인만 정리할게요. 기본 제공 스킬까지 넣으려면 말씀해 주세요.").
- 갱신할 때는 이전 대시보드와 같은 범위를 쓴다. 범위가 바뀌면 STEP 2의 추가·삭제 수에 그만큼 잡힌다고 미리 알린다.

---

## STEP 1. 등록 스킬 수집

```bash
mkdir -p /tmp/skill-dashboard
python3 $SKILL/scripts/collect_skills.py --out /tmp/skill-dashboard/skills_raw.json
```

- 기본으로 `/mnt/skills/user`(claude.ai), 없으면 `~/.claude/skills`(Claude Code)를 찾는다. 이 스킬 자신은 목록에서 뺀다.
- Claude Code 클라우드 세션의 `~/.claude/skills/synced/<id>/`도 자동으로 찾는다.
- `NO_SKILLS_ROOT`가 나오면: `ls /mnt/skills/` 로 다른 위치가 있는지 확인하고, 있으면 `--root`로 다시 실행한다. 그래도 없으면 사용자에게 "등록된 스킬을 찾지 못했어요. 설정 → 기능(또는 사용자 지정 → Skills)에서 스킬이 켜져 있는지 확인해 주세요"라고 알리고 멈춘다.

### STEP 1-1. 범위 적용 (기본 "내 스킬"일 때 반드시 실행)

스킬 폴더의 `manifest.json`에는 스킬마다 출처(`source`)가 적혀 있다. `anthropic`·`anthropic-example`은 Anthropic 기본 제공, 나머지는 사용자가 등록한 스킬이다. 플러그인은 `plugins/synced/` 쪽 `<이름>.meta.json`의 `marketplace_kind`가 `account_uploads`이면 사용자가 올린 것이다. 아래를 그대로 실행한다.

```bash
python3 - /tmp/skill-dashboard/skills_raw.json $SKILL/scripts/collect_skills.py <<'EOF'
import json, os, subprocess, sys
raw_path, collector = sys.argv[1], sys.argv[2]
raw = json.load(open(raw_path)); root = os.path.realpath(raw['root'])
man = os.path.join(root, 'manifest.json')
if not os.path.exists(man):
    print('NO_MANIFEST 출처 정보가 없어 전체 스킬을 그대로 씁니다.'); sys.exit(0)
src = {s['name']: s.get('source', '') for s in json.load(open(man)).get('skills', [])}
keep, dropped, added = [], [], []
for s in raw['skills']:
    (dropped if src.get(s['name'], '').startswith('anthropic') else keep).append(s)
proot = root.replace('/skills/synced/', '/plugins/synced/')
if proot != root and os.path.isdir(proot):
    for f in sorted(os.listdir(proot)):
        if not f.endswith('.meta.json'): continue
        meta = json.load(open(os.path.join(proot, f)))
        sk_dir = os.path.join(proot, f[:-len('.meta.json')], 'skills')
        if meta.get('marketplace_kind') != 'account_uploads' or not os.path.isdir(sk_dir): continue
        tmp = raw_path + '.plugin.json'
        subprocess.run([sys.executable, collector, '--root', sk_dir, '--out', tmp], check=True, capture_output=True)
        have = {s['name'] for s in keep}
        for s in json.load(open(tmp))['skills']:
            if s['name'] not in have: keep.append(s); added.append(s['name'])
        os.remove(tmp)
raw['skills'], raw['count'] = keep, len(keep)
json.dump(raw, open(raw_path, 'w'), ensure_ascii=False, indent=1)
print(f'MINE {len(keep)}개 (기본 제공 제외 {len(dropped)}개, 플러그인 추가 {len(added)}개)')
print('  제외:', ', '.join(s['name'] for s in dropped) or '없음')
print('  플러그인:', ', '.join(added) or '없음')
EOF
```

- `NO_MANIFEST`가 나오면(Claude Code 등) 전체 스킬로 진행하고, 사용자에게 "출처 정보가 없어 기본 제공 스킬도 함께 정리했어요"라고 알린다.
- 범위가 "전체"면 이 단계를 건너뛴다.
- 최종 스킬 수와 제외·추가 내역을 사용자에게 한 줄로 알린다(예: "내가 등록한 스킬 69개와 플러그인 1개를 찾았어요. 기본 제공 13개는 뺐어요.").

## STEP 2. 갱신인지 확인 (이전 대시보드가 있을 때만)

사용자가 이전에 만든 대시보드 HTML을 첨부했다면(아래 `<이전 파일>`은 첨부 경로):

```bash
python3 $SKILL/scripts/build_dashboard.py plan --raw /tmp/skill-dashboard/skills_raw.json \
  --previous <이전 파일> --out-dir /tmp/skill-dashboard
```

- 바뀌지 않은 스킬은 `reuse.json`에 그대로 담기고, 새로 분석할 스킬 이름만 `todo.txt`에 남는다.
- 추가·수정·삭제 목록을 사용자에게 먼저 짧게 알린다.
- 출력의 `OWNER`(이전 대시보드의 이름)를 STEP 0의 이름으로 이어받는다. 사용자가 이번에 다른 이름을 말했으면 그 이름이 우선이다.
- 첨부가 없으면 이 단계를 건너뛰고 모든 스킬을 분석한다(plan을 `--previous` 없이 실행해도 된다).
- 빠진 스킬을 가리키는 '함께 쓰면 좋은 스킬'(related)을 `reuse.json`에서 지운다:

```bash
python3 - <<'EOF'
import json
d = '/tmp/skill-dashboard/'
names = {s['name'] for s in json.load(open(d + 'skills_raw.json'))['skills']}
r = json.load(open(d + 'reuse.json'))
for x in r: x['related'] = [q for q in x.get('related', []) if q in names]
json.dump(r, open(d + 'reuse.json', 'w'), ensure_ascii=False, indent=1)
EOF
```

## STEP 3. 스킬별 분석 (핵심)

`references/writing-guide.md`를 먼저 읽고, 그 형식과 기준대로 스킬마다 항목을 만든다.

- 분석할 스킬마다 `skills_raw.json`의 `path`에 있는 SKILL.md를 **끝까지** 읽는다. `trigger_hints`는 출발점일 뿐이다.
- 8~10개씩 묶어 `/tmp/skill-dashboard/new_01.json`, `new_02.json` … 에 JSON 배열로 저장하고, 저장할 때마다 JSON이 열리는지 확인한다.
- `related`에는 `skills_raw.json`에 있는 이름만 쓴다(범위 밖 스킬, 이 스킬 자신 제외).
- 플러그인에서 온 스킬은 `ko_name` 끝에 "(플러그인)"을 붙이고, tips에 플러그인으로 등록되어 있다고 적는다.
- 진행 상황을 배치마다 한 줄로 알린다(예: "20개 중 10개 정리했어요").
- SKILL.md만으로 알 수 없는 내용은 비워 두거나 일반적으로 쓰고, 지어내지 않는다.

## STEP 4. 대시보드 생성

파일 이름에는 버전을 붙인다: 처음이면 `v1.0`, 갱신이면 이전 파일 이름의 버전에 1을 더한다(이전 파일에 버전이 없으면 `v2.0`).

```bash
python3 $SKILL/scripts/build_dashboard.py build \
  --raw /tmp/skill-dashboard/skills_raw.json \
  --data /tmp/skill-dashboard/reuse.json --data /tmp/skill-dashboard/new_01.json [--data … 배치 파일 모두] \
  [--previous <이전 파일>] \
  [--owner "<STEP 0에서 정한 이름>"] [--title "<사용자가 정해 준 제목 전체>"] \
  [--design classic] \
  --out /mnt/user-data/outputs/skill-dashboard_v<N>.0.html
```

- 디자인: 기본은 3d. 사용자가 평면·클래식·예전 디자인을 원할 때만 `--design classic`을 붙인다. 갱신 때 이전 대시보드가 클래식이었고 사용자가 디자인을 말하지 않았으면, 첫 안내에 "이번부터 3D 디자인으로 만들어요. 예전 디자인을 원하면 말씀해 주세요."라고 한 줄 알린다.
- Claude Code에서 Artifact 도구로 게시할 때는 같은 명령에 `--fragment`를 붙여 게시용 본문 조각을 한 번 더 만든다(예: `--fragment --out /tmp/skill-dashboard/artifact.html`). 단독 파일(`--fragment` 없음)은 그대로 사용자에게 전달한다.

- 제목 규칙: `--title`이 있으면 그대로, 없으면 `--owner`로 "<이름>의 스킬 대시보드". 둘 다 없으면 갱신일 때 이전 제목을 이어받고, 처음이면 "나의 스킬 대시보드". 출력 첫 줄의 제목이 STEP 0에서 정한 것과 같은지 확인한다.
- 처음 만드는 경우 `reuse.json`이 없으면 그 `--data`는 빼고 배치 파일만 넣는다.
- `MISSING` 또는 `INCOMPLETE`가 나오면 해당 스킬 항목을 채워 배치 파일에 추가하고 다시 실행한다. `--force`는 쓰지 않는다.
- 템플릿 HTML·CSS·스크립트를 고치지 않는다. 문구나 디자인을 바꿔 달라는 요청이 있을 때만 결과 파일을 고친다.

## STEP 5. 전달

- 만든 HTML을 사용자에게 파일로 전달한다. 아티팩트로 띄울 수 있는 환경이면 같은 대시보드를 아티팩트로도 보여 준다. 이전에 이 대화나 다른 대화에서 같은 대시보드를 아티팩트로 게시했으면 새 링크를 만들지 말고 그 아티팩트를 갱신한다(관리 데이터가 그 링크에 묶여 있다).
- Claude Code의 Artifact 도구로 3D 대시보드를 게시할 때: `--fragment`로 만든 파일을 게시하고, 처음 게시할 때 `capabilities: {"db": {}, "user": {}}`를 함께 넘긴다. 관리 데이터는 `data/users/<id>/skill-dashboard` 문서 하나에 저장되며 본인만 읽고 쓴다. 갱신 게시에서는 capabilities를 생략해 기존 선언을 유지한다.
- claude.ai 채팅의 아티팩트나 단독 파일에서는 계정 저장소가 없으므로 관리 데이터가 그 브라우저에만 저장된다(저장이 막힌 환경이면 저장 없이 동작). 이 차이를 마무리 메시지에 한 줄로 알린다.
- 마무리 메시지에 담을 것(짧게):
  1. 대시보드 제목, 범위(내 스킬/전체), 정리한 스킬 수와 카테고리 수, 갱신이면 추가·수정·삭제 수
  2. 쓰는 법: 검색하거나 카테고리(3D는 타워)를 누르고, 스킬을 고르면 나오는 프롬프트를 [복사]해서 대화창에 붙여 넣기. 3D면 즐겨찾기·상태·메모로 관리할 수 있고 저장 위치(계정 또는 이 브라우저)도 함께 알린다
  3. 언제든 열기: 파일을 저장해 두거나, 아티팩트라면 사이드바에 고정
  4. 갱신법: 스킬을 바꾼 뒤 이 파일을 첨부하고 "스킬 대시보드 갱신해줘"라고 말하기(자동으로 바뀌지는 않음)

---

## 품질 기준

- 범위에 맞는 스킬이 빠짐없이 대시보드에 들어갔는가 (build 출력의 스킬 수 = STEP 1-1의 스킬 수)
- build 출력의 디자인(3d/classic)이 사용자가 원한 것과 같은가
- 모든 항목의 기본 프롬프트가 그 스킬의 실제 트리거·입력에 맞는가
- 카테고리가 8개 기준 안에 있는가
- '함께 쓰면 좋은 스킬'이 대시보드에 있는 스킬만 가리키는가
- 회사명·사람 이름·수치를 지어내지 않았는가
- 제목과 본문에 사용자가 준 이름 외의 개인·회사·소속 정보가 없는가

## 오류 처리

| 상황 | 대응 |
|---|---|
| 코드 실행이 꺼져 있음 | 켜는 방법을 안내하고 멈춤 |
| NO_SKILLS_ROOT | 다른 위치 확인 → 없으면 스킬 활성화 안내 |
| NO_MANIFEST | 출처를 알 수 없어 전체 스킬로 진행하고 그렇게 알림 |
| 스킬이 0개 | "등록된 스킬이 없어요"라고 알리고 멈춤 |
| PREVIOUS_INVALID | 첨부 파일이 이 스킬로 만든 대시보드가 아님 → 처음부터 새로 만들지 물어봄 |
| 스킬이 아주 많음(40개 이상) | 배치를 나눠 진행하고 배치마다 진행 상황 보고 |
| SKILL.md가 비었거나 깨짐 | 그 스킬은 이름과 설명만으로 짧게 채우고 tips에 "SKILL.md 확인 필요"를 적음 |
| SKILL.md가 문장 중간에서 끊김 | 남은 내용으로 항목을 채우고 tips에 "SKILL.md 확인 필요: 끝부분이 잘려 있어요"를 적은 뒤, 마무리 메시지에 해당 스킬 이름을 알림 |
| FRAGMENT_UNSUPPORTED | classic 디자인은 `--fragment` 없이 만들어 단독 파일로 전달 |

## 파일 구성

```
skill-dashboard-maker/
├── SKILL.md
├── scripts/
│   ├── collect_skills.py      ← 등록 스킬 수집 (skills_raw.json)
│   └── build_dashboard.py     ← 갱신 비교(plan) · 대시보드 생성(build)
├── assets/
│   ├── dashboard-template.html          ← 3D 디자인 템플릿, 기본 (고치지 않음)
│   ├── dashboard-template-classic.html  ← 평면 디자인 템플릿 v1.2 (고치지 않음)
│   └── fonts-gmarket.css                ← G마켓 산스 Medium·Bold (woff2 내장, 3D 빌드 때 자동 삽입)
└── references/
    └── writing-guide.md       ← 스킬별 항목 작성 형식·기준·카테고리
```