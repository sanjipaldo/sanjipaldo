(() => {
  const DATA = JSON.parse(document.getElementById('skill-data').textContent);
  const skills = DATA.skills || [];
  const byName = new Map(skills.map((s) => [s.name, s]));
  const ORDER = ['문서·보고서', '콘텐츠·마케팅', '교육·강의', '책·출판', '기획·분석', '영상·디자인', '데이터·자동화'];
  const cats = DATA.categories || [...new Set(skills.map((s) => s.category))];
  const colorOf = (c) => `var(--s${ORDER.includes(c) ? ORDER.indexOf(c) + 1 : 8})`;
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const btn = (cls, text, on) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', on); return b; };
  const press = (b, on) => { b.setAttribute('aria-pressed', String(!!on)); return b; };
  const STATUS = { active: ['사용 중', '●'], check: ['점검 필요', '▲'], archive: ['보관', '■'] };
  const VIEWS = [['all', '전체'], ['used', '프로젝트에 씀'], ['fav', '★ 즐겨찾기'], ['active', '● 사용 중'], ['check', '▲ 점검 필요'], ['archive', '■ 보관'], ['memo', '메모 있음']];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const narrow = () => !matchMedia('(min-width: 1000px)').matches;
  const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };
  const ko = (s) => s.ko_name || s.name;
  const state = { q: '', cat: '', view: 'all', sort: 'cat', sel: skills.length ? skills[0].name : null, picked: false };

  function cube(color, size) {
    const NS = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 40 42'); s.setAttribute('width', size); s.setAttribute('height', size * 1.05); s.setAttribute('class', 'cube'); s.setAttribute('aria-hidden', 'true');
    s.style.setProperty('--c', color);
    [['ct', '20,1 39,11 20,21 1,11'], ['cl', '1,11 20,21 20,41 1,31'], ['cr', '39,11 20,21 20,41 39,31']].forEach(([k, p]) => {
      const g = document.createElementNS(NS, 'polygon'); g.setAttribute('points', p); g.setAttribute('class', k); s.append(g);
    });
    return s;
  }

  /* ---------- 내 기록: 이 브라우저에 저장 ---------- */
  const LKEY = 'claude-skill:v1';
  function clean(v) {
    const o = { fav: {}, status: {}, memo: {}, uses: {}, last: {} };
    if (!v || typeof v !== 'object') return o;
    for (const [k, x] of Object.entries(v.fav || {})) if (x) o.fav[k] = true;
    for (const [k, x] of Object.entries(v.status || {})) if (Object.hasOwn(STATUS, x)) o.status[k] = x;
    for (const [k, x] of Object.entries(v.memo || {})) if (typeof x === 'string' && x.trim()) o.memo[k] = x.slice(0, 4000);
    for (const [k, x] of Object.entries(v.uses || {})) { const n = Math.floor(Number(x)); if (n > 0) o.uses[k] = n; }
    for (const [k, x] of Object.entries(v.last || {})) if (typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x)) o.last[k] = x;
    return o;
  }
  let store = clean(null);
  try { store = clean(JSON.parse(localStorage.getItem(LKEY) || 'null')); } catch (e) {}
  let canSave = true;
  const save = () => { try { localStorage.setItem(LKEY, JSON.stringify(store)); canSave = true; } catch (e) { canSave = false; } };
  // 다른 탭에서 바꾼 내용을 바로 반영한다
  addEventListener('storage', (e) => { if (e.key === LKEY) { try { store = clean(JSON.parse(e.newValue || 'null')); render({ keepMemo: true }); } catch (x) {} } });

  /* ---------- 프로젝트 사용 기록: 서버에서 읽는다 ---------- */
  const ALIAS = { 'session-start-hook': 'startup-hook-skill' };
  // 이 목록에 없는 스킬의 한글 이름과 쉬운 설명. 프로젝트에 따로 설치했거나 Claude Code에 든 스킬이다
  const EXTRA = {
    __proto__: null,
    dataviz: ['차트 설계 도구', '숫자를 읽기 쉬운 차트와 대시보드로 만들어요. 알맞은 모양과 색을 골라 줘요.'],
    'skill-dashboard-maker': ['스킬 대시보드 제작기', '설치된 스킬을 읽어 한눈에 보는 화면을 만들어요. 이 사이트도 여기서 시작했어요.'],
    'claude-api': ['Claude 연결 안내서', '만드는 프로그램에 Claude를 연결하거나 모델과 요금을 확인할 때 보는 안내서예요.'],
    astryx: ['화면 부품 모음', '버튼, 표, 메뉴처럼 미리 만들어 둔 부품과 틀을 골라 앱 화면을 만들고 꾸며요.'],
    hallmark: ['웹 디자인 완성 도구', '웹사이트와 새 화면을 AI가 만든 티가 나지 않게 디자인해요. 색, 글꼴, 움직임의 기준을 지켜요.'],
    'motionsites-web-builder': ['움직이는 웹사이트 제작기', '이미 완성된 디자인과 영상을 본보기로 삼아 영화 같은 첫 화면과 웹사이트를 만들어요.'],
    'nano-banana-parallax': ['입체 스크롤 사이트 제작기', '화면을 내리면 그림이 겹겹이 따로 움직이는 입체적인 이야기 사이트를 만들어요.'],
    'gemini-frontend-design': ['웹사이트 디자인 도구', '주제에 맞는 분위기를 정해 글꼴, 색, 그림, 움직임까지 갖춘 웹사이트를 디자인해요.'],
    '21st-ui-build': ['화면 제작 도구', '지금 프로젝트의 디자인에 맞춰 화면을 새로 만들거나 크게 바꿔요.'],
    '21st-ui-review': ['화면 디자인 검수', '만든 화면에서 디자인이 어긋난 곳, 쓰기 불편한 곳, 화면 크기에 따라 깨지는 곳을 찾아요.'],
    '21st-ui-explore': ['화면 시안 비교', '서로 다른 디자인 방향을 여러 개 만들어 비교해요.'],
    '21st-ui-reference': ['화면 참고 사례 찾기', '다른 서비스는 비슷한 화면을 어떻게 만들었는지 먼저 찾아봐요.'],
    '21st-ai': ['화면 시안 제작기', '말로 설명하면 화면 시안을 여러 개 그려 주고, 고른 시안을 고쳐 가져와요.'],
    '21st-cli-use': ['화면 부품 찾기', '21st.dev에서 필요한 화면 부품이나 테마를 찾아 프로젝트에 가져와요.'],
    '21st-registry': ['화면 부품 올리기', '직접 만든 화면 부품이나 테마를 21st.dev에 올리고 관리해요.'],
    '21st-design-sync': ['디자인 테마 공유', '프로젝트의 색과 디자인을 테마로 정리해 21st.dev에 공개해요.'],
    '21st-video': ['홍보 영상 제작기', '프로젝트를 소개하는 출시 영상이나 시연 영상을 만들고 고쳐요.'],
    'hairline-create': ['움직이는 선 그림 제작기', '마우스나 손가락에 반응하는 입체 선 그림을 새로 그려요.'],
    'craft-anything': ['프로그램 구조 분석 도구', '다른 프로그램이 어떻게 움직이는지 살펴보고, 배운 것으로 직접 만들 때 써요.'],
    'artifact-capabilities': ['공유 페이지 기능 안내서', 'Claude가 만드는 페이지에 저장이나 파일 올리기 같은 기능을 넣을 때 보는 안내서예요.'],
    'hairline-adopt': ['로고를 선 그림으로', '가진 아이콘이나 로고를 움직이는 입체 선 그림으로 다시 만들어요.']
  };
  const HOW = { skill: 'Claude가 스킬을 불러옴', slash: '명령으로 직접 부름', script: '스킬에 든 프로그램을 실행', cli: '브라우저를 자동으로 조작' };
  const title = (name) => (byName.has(name) ? ko(byName.get(name)) : EXTRA[name] ? EXTRA[name][0] : name);
  const day = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? `${+d.slice(0, 4)}년 ${+d.slice(5, 7)}월 ${+d.slice(8)}일` : '');
  let projects = null;
  const usedIn = new Map();
  // 가린 부분은 읽기 쉬운 말로 바꾼다
  function request(r) {
    const s = (r || '').replace(/\[\w*$/, '').replace(/(\[hidden\]\s*)+/g, '(가림) ').replace(/\[link\]/g, '(링크)').replace(/\[mail\]/g, '(메일 주소)').replace(/\[number\]/g, '(번호)').trim();
    return !s ? '' : s === '(가림)' ? '비밀번호 같은 말이 들어 있어 요청 내용은 가렸어요.' : (r.length >= 110 ? `${s}…` : s);
  }
  function readUsage(list) {
    usedIn.clear();
    projects = list.map((p) => {
      const map = new Map();
      p.uses.forEach((u) => {
        const name = ALIAS[u.skill] || u.skill; if (!map.has(name)) map.set(name, { name, uses: [], installed: null });
        if (u.how === 'install') map.get(name).installed = u.day || ''; else map.get(name).uses.push(u);
      });
      const skillsUsed = [...map.values()].sort((a, b) => b.uses.length - a.uses.length || title(a.name).localeCompare(title(b.name), 'ko'));
      const total = skillsUsed.reduce((n, g) => n + g.uses.length, 0), last = p.uses.filter((u) => u.how !== 'install').reduce((d, u) => (u.day > d ? u.day : d), '');
      return { ...p, name: p.name || '이름 없는 작업방', named: !!p.name, groups: skillsUsed, total, last };
    }).sort((a, b) => b.last.localeCompare(a.last) || b.total - a.total || b.groups.length - a.groups.length || a.name.localeCompare(b.name, 'ko'));
    projects.forEach((p) => p.groups.forEach((g) => { if (!usedIn.has(g.name)) usedIn.set(g.name, []); usedIn.get(g.name).push({ p, g }); }));
  }
  const places = (name) => { const l = usedIn.get(name) || []; return { used: l.filter((x) => x.g.uses.length), set: l.filter((x) => !x.g.uses.length) }; };
  async function loadUsage() {
    try {
      const r = await fetch('/api/usage', { headers: { Accept: 'application/json' } });
      if (r.status === 401) { location.replace('/login'); return; }
      if (!r.ok) throw new Error();
      readUsage((await r.json()).projects); render({ keepMemo: true }); drawWork();
    } catch (e) {
      const b = btn('w-btn', '다시 불러오기', () => { $('work-list').replaceChildren(el('p', 'w-note', '기록을 불러오고 있어요.')); loadUsage(); });
      $('work-list').replaceChildren(el('p', 'w-note', '사용 기록을 불러오지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.'), b);
    }
  }
  const siteOf = (p) => { try { const u = new URL(p.url); return /^https?:$/.test(u.protocol) ? u : null; } catch (e) { return null; } };
  function link(u) { const a = el('a', null, u.hostname.replace(/^www\./, '')); a.href = u.href; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; }
  function uses(list, withSkill) {
    const ol = el('ul', 'w-uses');
    list.forEach((u) => { const li = el('li'), q = request(u.req); li.append(el('b', null, [day(u.day), withSkill ? title(ALIAS[u.skill] || u.skill) : '', HOW[u.how] || ''].filter(Boolean).join(', '))); if (q) li.append(el('q', null, q)); ol.append(li); });
    return ol;
  }
  // 이름과 주소 고치기
  function nameForm(p, row) {
    const f = el('form', 'w-form'), n = el('input'), u = el('input'), say = el('p', 'w-note');
    n.value = p.named ? p.name : ''; n.maxLength = 60; n.required = true; n.name = 'name'; u.value = p.url || ''; u.type = 'url'; u.name = 'url'; u.placeholder = 'https://'; say.setAttribute('role', 'status');
    const field = (label, input) => { const l = el('label', null, label); l.append(input); return l; };
    const ok = el('button', 'w-btn', '저장'); ok.type = 'submit';
    f.append(field('프로젝트 이름', n), field('사이트 주소(없으면 비워 두세요)', u), ok, btn('w-btn plain', '취소', () => { drawWork(); }), say);
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); ok.disabled = true; say.textContent = '저장하고 있어요.';
      try {
        const r = await fetch('/api/usage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ room: p.room, name: n.value, url: u.value }) });
        if (r.status === 401) { location.replace('/login'); return; } if (!r.ok) throw new Error(); await loadUsage();
      } catch (x) { ok.disabled = false; say.textContent = '저장하지 못했어요. 잠시 뒤 다시 눌러 주세요.'; }
    });
    row.replaceChildren(f); n.focus();
  }
  function drawWork() {
    const box = $('work-list'), on = projects.filter((p) => p.groups.length), quiet = projects.filter((p) => p.seen && !p.groups.length), wait = projects.filter((p) => !p.seen), used = on.filter((p) => p.total);
    $('work-count').textContent = `프로젝트 ${projects.length}곳 중 ${used.length}곳에서 사용, ${projects.length - wait.length}곳 연결됨`;
    const rows = on.map((p) => {
      const row = el('article', 'w-row'), head = el('div', 'w-name'), chipsBox = el('div', 'chips'), about = el('p', 'w-about'), u = siteOf(p);
      about.hidden = true; about.setAttribute('role', 'status');
      const explain = (name, c) => {
        const open = c.getAttribute('aria-expanded') !== 'true'; chipsBox.querySelectorAll('[aria-expanded]').forEach((x) => x.setAttribute('aria-expanded', String(x === c && open)));
        about.hidden = !open; about.replaceChildren(...(open ? [el('b', null, `${title(name)} (${name})`), document.createTextNode(EXTRA[name][1])] : []));
      };
      const meta = el('p', 'w-note'); if (p.kind) meta.append(document.createTextNode(p.kind)); if (u) { if (p.kind) meta.append(document.createTextNode(', ')); meta.append(link(u)); }
      head.append(el('h3', null, p.name), meta, el('p', p.seen ? 'w-link on' : 'w-link', p.seen ? '연결됨' : '아직 연결 전'), btn('w-edit', p.named ? '이름 고치기' : '이름 정하기', () => nameForm(p, row)));
      p.groups.forEach((g) => {
        const s = byName.get(g.name), c = s ? btn('chip', null, () => { jump(g.name); toFinder(); }) : EXTRA[g.name] ? btn('chip', null, () => explain(g.name, c)) : el('span', 'chip still');
        if (!s && EXTRA[g.name]) c.setAttribute('aria-expanded', 'false');
        if (!g.uses.length) c.classList.add('set');
        c.append(cube(s ? colorOf(s.category) : 'var(--s8)', 18), document.createTextNode(title(g.name)), el('em', null, g.uses.length ? `${g.uses.length}번` : '설치만')); chipsBox.append(c);
      });
      const body = el('div', 'w-body'); body.append(chipsBox, about);
      const real = p.uses.filter((x) => x.how !== 'install');
      if (real.length) { const d = el('details'); d.append(el('summary', null, '어떻게 썼는지 보기'), uses(real, true)); body.append(d); }
      else body.append(el('p', 'w-note', '프로젝트에 설치된 것만 확인했어요. 실제로 쓴 기록은 아직 없어요.'));
      row.append(head, body); return row;
    });
    const out = [...rows];
    if (!on.length) out.push(el('p', 'w-note', '아직 기록이 없어요. 작업방에서 스킬을 쓰면 여기에 쌓여요.'));
    const fold = (name, list, say, guide) => {
      if (!list.length) return;
      const d = el('details', 'w-off'), ul = el('ul'); d.append(el('summary', null, `${name} ${list.length}곳`)); if (guide) d.append(installGuide());
      list.forEach((p) => { const li = el('li', null, p.name); li.append(el('span', p.seen ? 'w-link on' : 'w-link', say(p))); ul.append(li); });
      d.append(ul); out.push(d);
    };
    fold('연결됐지만 쓴 스킬이 없는 작업방', quiet, (p) => (day(p.first) ? `연결됨, ${day(p.first)}부터 쓴 스킬 없음` : '연결됨, 아직 쓴 스킬 없음'));
    fold('아직 연결되지 않은 작업방', wait, (p) => (p.auto ? '설치 글을 한 번 보내면 연결돼요' : '자동 기록이 연결되지 않은 작업방이에요'), wait.some((p) => p.auto));
    box.replaceChildren(...out);
  }
  // 예전 작업방에 한 번 보내면 그 방의 Claude가 기록기를 설치한다
  const INSTALL = '스킬 사용 기록기를 이 방에 한 번 설치해 줘. get_environment로 이 환경에 저장된 설치 스크립트를 읽고, 그 안의 스킬 기록기 부분만 그대로 실행해. 기록기 부분이 없으면 아무것도 바꾸지 말고 없다고만 알려 줘. ~/.claude/skill-usage.py를 만들고 ~/.claude/settings.json에 등록하는 것까지 허락할게. 그다음 python3 -I ~/.claude/skill-usage.py 를 한 번 실행하고, 성공했는지만 한 줄로 알려 줘. 다른 작업은 하지 마.';
  function installGuide() {
    const g = el('div', 'w-guide'), t = el('p', 'w-guide-t', INSTALL), b = el('button', 'w-btn', '설치 글 복사'), m = el('p', 'w-guide-m'); b.type = 'button'; m.setAttribute('role', 'status');
    b.addEventListener('click', async () => {
      let ok = true;
      try { await navigator.clipboard.writeText(INSTALL); } catch (e) {
        const r = document.createRange(), s = getSelection(); r.selectNodeContents(t); s.removeAllRanges(); s.addRange(r);
        try { ok = document.execCommand('copy'); } catch (x) { ok = false; }
      }
      b.textContent = ok ? '복사됨' : '설치 글 복사'; m.textContent = ok ? '이제 예전 작업방을 열어 붙여 넣고 보내세요.' : '아래 글을 길게 눌러 복사해 주세요.';
      if (ok) setTimeout(() => { b.textContent = '설치 글 복사'; }, 2000);
    });
    g.append(el('p', 'w-note', '예전 작업방에서 일을 시키기 전에 이 글을 한 번만 보내세요. 그 방의 지난 기록까지 올라와요.'), b, m, t); return g;
  }
  function drawWhere(box, name) {
    if (!projects) { box.replaceChildren(el('p', 'w-note', '기록을 불러오고 있어요.')); return; }
    const { used, set } = places(name), out = used.map(({ p, g }) => {
      const d = el('div', 'w-at'), h = el('h5', null, p.name), u = siteOf(p), last = g.uses.reduce((m, x) => (x.day > m ? x.day : m), ''); if (u) h.append(link(u));
      d.append(h, el('p', 'w-note', `${g.uses.length}번 사용, 마지막 ${day(last) || '날짜 모름'}`), uses(g.uses.slice(0, 3), false)); return d;
    });
    set.forEach(({ p, g }) => { const d = el('div', 'w-at'), h = el('h5', null, p.name), u = siteOf(p); if (u) h.append(link(u)); d.append(h, el('p', 'w-note', `${g.installed ? `${day(g.installed)}에 ` : ''}설치해 둠. 쓴 기록은 아직 없어요.`)); out.push(d); });
    box.replaceChildren(...(out.length ? out : [el('p', 'w-note', '아직 프로젝트에 쓴 기록이 없어요.')]));
  }

  /* ---------- 머리말 ---------- */
  const lead = $('lead');
  lead.append(document.createTextNode('지금 쓸 수 있는 스킬 '), el('b', null, `${skills.length}개`), document.createTextNode('. 블록 하나가 스킬 하나예요. 타워를 눌러 고르고, 프롬프트를 복사해 바로 쓰세요.'));
  const ch = DATA.changes || {};
  if (['added', 'updated', 'removed'].some((k) => (ch[k] || []).length)) {
    const box = $('changes'); box.hidden = false;
    box.append(el('span', null, `${ch.previous_date || '지난번'}보다`));
    [['added', '추가'], ['updated', '수정'], ['removed', '삭제']].forEach(([k, label]) => {
      if (!(ch[k] || []).length) return;
      const s = el('span'); s.append(el('b', null, `${label} ${ch[k].length}`), document.createTextNode(` ${ch[k].join(', ')}`)); box.append(s);
    });
  }

  /* ---------- 블록 도시 ---------- */
  const counts = cats.map((c) => [c, skills.filter((s) => s.category === c)]).filter((x) => x[1].length);
  const max = Math.max(1, ...counts.map((c) => c[1].length));
  const stage = $('stage'), city = $('city'), tip = $('tip');
  const cols = counts.length <= 1 ? 1 : counts.length <= 4 ? 2 : counts.length <= 6 ? 3 : 4, rows = Math.max(1, Math.ceil(counts.length / cols));
  // 타워가 높아지면 층을 낮춰 화면 안에 담는다
  const squash = Math.min(1, 8 / max);
  Object.entries({ '--cols': cols, '--rows': rows, '--span': (cols + rows) / 2, '--top': max * squash, '--fh': `calc(var(--cell) * ${(0.24 * squash).toFixed(4)})`, '--pitch': `calc(var(--cell) * ${(0.262 * squash).toFixed(4)})` }).forEach(([k, v]) => stage.style.setProperty(k, v));
  stage.style.setProperty('--cell', `min(150px, ${(50 / Math.max(2, (cols + rows) / 2)).toFixed(2)}cqi)`);
  // 뒤쪽 칸에 높은 타워를 놓아 서로 가리지 않게 한다
  const cells = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push([c, r, c * 0.74 - r * 0.67]);
  cells.sort((a, b) => b[2] - a[2]);
  const place = new Map([...counts].sort((a, b) => b[1].length - a[1].length).map((x, i) => [x[0], cells[i]]));
  const towers = counts.map(([c, list], k) => {
    const [x, y] = place.get(c);
    const t = el('div', 'tw'); t.tabIndex = 0; t.setAttribute('role', 'button'); t.setAttribute('aria-label', `${c} ${list.length}개. 누르면 이 카테고리만 보기`);
    t.style.setProperty('--c0', colorOf(c)); t.style.setProperty('--n', list.length);
    t.style.left = `calc(var(--cell) * ${x + 0.17})`; t.style.top = `calc(var(--cell) * ${y + 0.17})`;
    const floors = list.map((s, i) => {
      const f = el('div', 'fl'); f.dataset.name = s.name;
      f.style.setProperty('--i', i); f.style.setProperty('--k', k); f.style.setProperty('--tw', `${[0, -2.4, 1.6, -1, 2.6, -1.8, .8, -2][i % 8]}deg`);
      f.append(el('i', 'w'), el('i', 's'), el('i', 't')); t.append(f); return f;
    });
    const lab = el('div', 'lab'); lab.append(document.createTextNode(c), el('b', null, String(list.length))); t.append(lab);
    const pick = () => { state.cat = state.cat === c ? '' : c; render(); };
    t.addEventListener('click', pick);
    t.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
    t.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      const f = e.target.closest('.fl'), s = f && byName.get(f.dataset.name);
      tip.replaceChildren(el('b', null, s ? ko(s) : c), el('p', null, s ? `${c} ${list.length}개 가운데 하나. 누르면 ${state.cat === c ? '전체로 돌아가요' : '이 카테고리만 보여요'}` : `${list.length}개`));
      tip.hidden = false;
      const r = stage.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
      let px = e.clientX - r.left + 18, py = e.clientY - r.top + 18;
      if (px + w > r.width) px = e.clientX - r.left - w - 14;
      if (py + h > r.height) py = e.clientY - r.top - h - 14;
      tip.style.left = `${Math.max(0, px)}px`; tip.style.top = `${Math.max(0, py)}px`;
    });
    t.addEventListener('pointerleave', () => { tip.hidden = true; });
    city.append(t);
    return { c, t, floors };
  });
  if (!reduce) {
    let raf = 0;
    stage.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const r = stage.getBoundingClientRect();
        stage.style.setProperty('--rz', `${(-42 + ((e.clientX - r.left) / r.width - .5) * 14).toFixed(2)}deg`);
        stage.style.setProperty('--rx', `${(60 - ((e.clientY - r.top) / r.height - .5) * 7).toFixed(2)}deg`);
      });
    });
    stage.addEventListener('pointerleave', () => { cancelAnimationFrame(raf); stage.style.removeProperty('--rz'); stage.style.removeProperty('--rx'); });
  }

  /* ---------- 관리 수치 · 최근 쓴 스킬 ---------- */
  const toFinder = () => $('find').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  const showView = (v) => { Object.assign(state, { view: v, q: '', cat: '' }); $('q').value = ''; render(); toFinder(); };
  // 제목을 누르면 검색과 필터를 모두 풀고 맨 위 첫 화면으로 돌아간다
  $('home').addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault(); closeSheet(); Object.assign(state, { q: '', cat: '', view: 'all', picked: false }); $('q').value = ''; render(); scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  });
  const jump = (name) => { Object.assign(state, { q: '', cat: '', view: 'all' }); $('q').value = ''; select(name); if (!narrow()) $('detail').scrollTop = 0; };
  const count = (o, v) => skills.filter((s) => (v ? o[s.name] === v : o[s.name])).length;
  const tally = () => ({ all: skills.length, used: skills.filter((s) => places(s.name).used.length).length, fav: count(store.fav), active: count(store.status, 'active'), check: count(store.status, 'check'), archive: count(store.status, 'archive'), memo: count(store.memo), copies: skills.reduce((n, s) => n + (store.uses[s.name] || 0), 0) });
  function drawKpis(t) {
    const prompts = skills.reduce((n, s) => n + 1 + (s.situations || []).length, 0);
    $('kpis').replaceChildren(...[
      ['all', '등록 스킬', `복사할 프롬프트 ${prompts}개`], ['fav', '즐겨찾기', t.fav ? '눌러서 모아 보기' : '카드의 별을 눌러 추가'],
      ['active', '사용 중', `프롬프트 복사 ${t.copies}회`], ['check', '점검 필요', `보관 ${t.archive}개`],
    ].map(([v, label, sub]) => {
      const b = press(btn('kpi', null, () => { state.view = state.view === v ? 'all' : v; render(); toFinder(); }), v !== 'all' && state.view === v);
      b.append(el('span', 'kpi-n', String(t[v])), el('span', 'kpi-l', label), el('span', 'kpi-s', sub)); return b;
    }));
    const recent = skills.filter((s) => store.last[s.name]).sort((a, b) => store.last[b.name].localeCompare(store.last[a.name]) || (store.uses[b.name] || 0) - (store.uses[a.name] || 0)).slice(0, 6);
    $('recent').replaceChildren(...(recent.length ? recent.map((s) => {
      const b = btn('rc', null, () => { jump(s.name); toFinder(); }); b.append(cube(colorOf(s.category), 18), el('span', null, ko(s)), el('em', null, String(store.uses[s.name] || 0))); b.title = `마지막 ${store.last[s.name]}`; return b;
    }) : [el('p', null, '프롬프트를 복사하면 여기에 쌓여요.')]));
  }

  /* ---------- 찾기 ---------- */
  $('q').addEventListener('input', (e) => { state.q = e.target.value.trim().toLowerCase(); render(); });
  $('sort').addEventListener('change', (e) => { state.sort = e.target.value; render(); });
  const hay = (s) => [s.name, s.ko_name, s.summary, s.category, s.inputs, s.outputs, (s.triggers || []).join(' '), s.prompt, store.memo[s.name]].join(' ').toLowerCase();
  const inView = (s) => state.view === 'all' || (state.view === 'fav' ? store.fav[s.name] : state.view === 'memo' ? store.memo[s.name] : state.view === 'used' ? places(s.name).used.length > 0 : store.status[s.name] === state.view);
  function visible() {
    const list = skills.filter((s) => (!state.cat || s.category === state.cat) && inView(s) && (!state.q || hay(s).includes(state.q)));
    const name = (a, b) => ko(a).localeCompare(ko(b), 'ko');
    if (state.sort === 'name') list.sort(name);
    else if (state.sort === 'uses') list.sort((a, b) => (store.uses[b.name] || 0) - (store.uses[a.name] || 0) || name(a, b));
    else if (state.sort === 'recent') list.sort((a, b) => (store.last[b.name] || '').localeCompare(store.last[a.name] || '') || name(a, b));
    return list;
  }
  // 버튼은 한 번만 만들고 값만 바꾼다(키보드 초점이 풀리지 않게)
  const tabs = VIEWS.map(([v, label]) => { const b = btn('tab', label, () => { state.view = v; render(); }), n = el('em'); b.append(n); $('views').append(b); return [v, b, n]; });
  const chips = [['', '모든 카테고리', skills.length], ...counts.map(([c, l]) => [c, c, l.length])].map(([v, label, n]) => {
    const b = btn('chip', null, () => { state.cat = state.cat === v ? '' : v; render(); });
    if (v) b.append(cube(colorOf(v), 18)); b.append(document.createTextNode(label), el('em', null, String(n))); $('chips').append(b); return [v, b];
  });

  // 첫 화면의 바로 찾기: 지금 스킬에 걸리는 낱말만 보여 준다
  ['PDF', '엑셀', '워드', '발표 자료', '위젯', '조사', '브리핑', '브라우저', '회의록', '블로그'].filter((w) => skills.some((s) => hay(s).includes(w.toLowerCase()))).slice(0, 7).forEach((w) => {
    $('quick').append(btn('qk', w, () => { Object.assign(state, { q: w.toLowerCase(), cat: '', view: 'all' }); $('q').value = w; render(); toFinder(); }));
  });

  /* ---------- 카드 ---------- */
  const toggleFav = (name) => { if (store.fav[name]) delete store.fav[name]; else store.fav[name] = true; save(); render({ keepMemo: true }); };
  function drawGrid(list) {
    const active = document.activeElement, back = active && $('grid').contains(active) ? [active.className, active.closest('.card').dataset.name] : null;
    $('grid').replaceChildren(...(list.length ? list.map((s) => {
      const st = store.status[s.name], c = el('article', `card${s.name === state.sel && (state.picked || !narrow()) ? ' sel' : ''}${st === 'archive' ? ' archived' : ''}`); c.dataset.name = s.name;
      const hit = btn('hit', null, () => select(s.name)); hit.setAttribute('aria-label', `${ko(s)} 자세히 보기`); hit.setAttribute('aria-current', String(s.name === state.sel));
      const star = press(btn('star', store.fav[s.name] ? '★' : '☆', () => toggleFav(s.name)), store.fav[s.name]); star.setAttribute('aria-label', `${ko(s)} 즐겨찾기`);
      const top = el('div', 'c-top'); top.append(cube(colorOf(s.category), 36), star);
      const foot = el('div', 'c-foot');
      const at = places(s.name);
      if (at.used.length || at.set.length) foot.append(el('span', 'st', at.used.length ? `${at.used.length}곳에서 사용` : `${at.set.length}곳에 설치`));
      if (st) foot.append(el('span', 'st', `${STATUS[st][1]} ${STATUS[st][0]}`));
      if (store.memo[s.name]) foot.append(el('span', 'st', '메모'));
      foot.append(el('span', null, (s.formats || []).slice(0, 2).join(', ') || s.category));
      if (store.uses[s.name]) foot.append(el('span', 'use', `복사 ${store.uses[s.name]}`));
      c.append(hit, top, el('h3', 'c-ko', ko(s)), el('p', 'c-name', s.name), el('p', 'c-sum', s.summary || ''), foot);
      return c;
    }) : [el('p', 'empty', state.view === 'used' && !state.q && !state.cat ? '이 목록의 스킬 가운데 프로젝트에 쓴 기록이 아직 없어요. 기록기가 설치된 작업방에서 스킬을 쓰면 여기에 나와요.' : state.view !== 'all' && !state.q && !state.cat ? '아직 여기에 넣은 스킬이 없어요. 스킬을 고른 뒤 즐겨찾기나 상태를 정해 보세요.' : '맞는 스킬이 없어요. 검색어를 줄이거나 카테고리 선택을 풀어 보세요.')]));
    if (back) { const c = [...$('grid').children].find((x) => x.dataset.name === back[1]), n = c && c.querySelector(`.${back[0]}`); if (n) n.focus({ preventScroll: true }); }
  }

  /* ---------- 상세 ---------- */
  async function copy(text, b, pre, name) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (e) { const r = document.createRange(); r.selectNodeContents(pre); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
    b.textContent = ok ? '복사됨' : 'Ctrl+C로 복사하세요'; b.classList.toggle('ok', ok);
    setTimeout(() => { b.textContent = '프롬프트 복사'; b.classList.remove('ok'); }, 1600);
    if (!ok) return;
    store.uses[name] = (store.uses[name] || 0) + 1; store.last[name] = today(); save();
    drawKpis(tally()); drawGrid(visible()); syncDetail(byName.get(name));
  }
  function promptBox(title, text, name) {
    const box = el('div', 'prompt'), pre = el('pre');
    // 내 내용으로 바꿀 [대괄호] 칸을 눈에 띄게
    (text || '').split(/(\[[^\]\n]+\])/).forEach((p, i) => pre.append(i % 2 ? el('mark', null, p) : document.createTextNode(p)));
    if (title) box.append(el('h5', null, title));
    const b = btn('copy', '프롬프트 복사', () => copy(text, b, pre, name)); box.append(pre, b); return box;
  }
  const blk = (title, ...nodes) => { const b = el('section', 'blk'); b.append(el('h4', null, title), ...nodes); return b; };
  function syncDetail(s) {
    const box = $('detail'); if (!s || box.dataset.name !== s.name) return;
    const on = !!store.fav[s.name], f = box.querySelector('.fav'); press(f, on); f.textContent = on ? '★ 즐겨찾기됨' : '☆ 즐겨찾기';
    box.querySelectorAll('.seg button').forEach((b) => press(b, store.status[s.name] === b.dataset.v));
    const n = store.uses[s.name]; box.querySelector('.uses').textContent = n ? `프롬프트 복사 ${n}회, 마지막 ${store.last[s.name] || '-'}` : '아직 복사한 적이 없어요.';
    drawWhere(box.querySelector('.where'), s.name);
    const m = $('memo'); if (document.activeElement !== m) m.value = store.memo[s.name] || '';
  }
  function drawDetail(s) {
    const box = $('detail');
    if (!s) { box.dataset.name = ''; box.replaceChildren(el('p', 'empty', '스킬을 고르면 프롬프트와 관리 메뉴가 여기에 나와요.')); return; }
    if (box.dataset.name === s.name) { syncDetail(s); return; }
    box.dataset.name = s.name; box.style.setProperty('--c', colorOf(s.category)); box.scrollTop = 0;
    const head = el('header', 'd-head'), ht = el('div');
    ht.append(el('p', null, [s.category, (s.formats || []).join(', ')].filter(Boolean).join(', ')), el('h3', null, ko(s)), el('p', null, s.name));
    head.append(ht, btn('d-close', '닫기', closeSheet));
    const seg = el('div', 'seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', '상태');
    Object.entries(STATUS).forEach(([v, [label, mark]]) => { const b = btn(null, `${mark} ${label}`, () => { if (store.status[s.name] === v) delete store.status[s.name]; else store.status[s.name] = v; save(); render({ keepMemo: true }); }); b.dataset.v = v; seg.append(b); });
    const manage = el('div', 'manage'); manage.append(btn('fav', '', () => toggleFav(s.name)), seg, el('p', 'uses'));
    const out = [head, el('p', 'd-sum', s.summary || ''), promptBox('', s.prompt || '', s.name), manage, blk('사용한 프로젝트', el('div', 'where'))];
    if ((s.triggers || []).length) { const w = el('div', 'words'); s.triggers.forEach((x) => w.append(el('span', null, x))); out.push(blk('이렇게 말해도 불러와요', w)); }
    if ((s.situations || []).length) out.push(blk('상황별 프롬프트', ...s.situations.map((x) => promptBox(x.title, x.prompt, s.name))));
    const facts = el('dl', 'facts'); [['입력 자료', s.inputs], ['산출물', s.outputs], ['부속 파일', s.files != null ? `${s.files}개` : '']].forEach(([k, v]) => { if (v) facts.append(el('dt', null, k), el('dd', null, v)); });
    if (facts.childNodes.length) out.push(blk('무엇을 넣고 무엇을 받나요', facts));
    if ((s.tips || []).length) { const ul = el('ul', 'tips'); s.tips.forEach((x) => ul.append(el('li', null, x))); out.push(blk('사용 팁', ul)); }
    const rel = (s.related || []).filter((x) => byName.has(x) && x !== s.name);
    if (rel.length) { const r = el('div', 'chips'); rel.forEach((x) => { const t = byName.get(x), b = btn('chip', null, () => { jump(x); $('detail').focus({ preventScroll: true }); }); b.append(cube(colorOf(t.category), 18), document.createTextNode(ko(t))); r.append(b); }); out.push(blk('함께 쓰면 좋은 스킬', r)); }
    const memo = el('textarea', 'memo'); memo.id = 'memo'; memo.name = 'memo'; memo.placeholder = '잘 된 요청 방법이나 자주 바꾸는 값을 적어 두세요.'; memo.setAttribute('aria-label', '내 메모'); memo.maxLength = 4000;
    const hint = el('p', 'hint', '적는 즉시 이 브라우저에만 저장돼요. 메모 내용도 검색돼요.');
    memo.addEventListener('input', () => { if (memo.value.trim()) store.memo[s.name] = memo.value; else delete store.memo[s.name]; save(); if (!canSave) hint.textContent = '이 브라우저가 저장을 막고 있어요. 창을 닫으면 메모가 사라져요.'; });
    memo.addEventListener('change', () => { drawGrid(visible()); drawTabs(tally()); });
    out.push(blk('내 메모', memo, hint));
    box.replaceChildren(...out); syncDetail(s);
  }

  /* ---------- 휴대폰 시트 ---------- */
  let lastFocus = null;
  function openSheet() { if (!narrow() || $('detail').classList.contains('open')) return; lastFocus = state.sel; $('detail').classList.add('open'); $('scrim').hidden = false; document.documentElement.style.overflow = 'hidden'; $('detail').focus({ preventScroll: true }); }
  function closeSheet() {
    if (!$('detail').classList.contains('open')) return;
    $('detail').classList.remove('open'); $('scrim').hidden = true; document.documentElement.style.overflow = '';
    const c = [...$('grid').children].find((x) => x.dataset.name === lastFocus); if (c) c.querySelector('.hit').focus({ preventScroll: true });
  }
  $('scrim').addEventListener('click', closeSheet);
  addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
  matchMedia('(min-width: 1000px)').addEventListener('change', closeSheet);
  function select(name) { state.sel = name; state.picked = true; render(); openSheet(); }

  /* ---------- 그리기 ---------- */
  function drawTabs(t) { tabs.forEach(([v, b, n]) => { press(b, state.view === v); n.textContent = t[v]; }); }
  function render(opts) {
    const list = visible(), t = tally();
    if (list.length && !(opts && opts.keepMemo) && !narrow() && !list.some((s) => s.name === state.sel)) state.sel = list[0].name;
    towers.forEach((w) => { w.t.classList.toggle('dim', !!state.cat && state.cat !== w.c); w.t.setAttribute('aria-pressed', String(state.cat === w.c)); w.floors.forEach((f) => f.classList.toggle('pick', state.picked && f.dataset.name === state.sel)); });
    drawKpis(t); drawTabs(t); chips.forEach(([v, b]) => press(b, state.cat === v)); drawGrid(list); drawDetail(byName.get(state.sel));
    $('count').textContent = state.q || state.cat || state.view !== 'all' ? `${list.length}개를 찾았어요` : `전체 ${skills.length}개`;
  }

  /* ---------- 하루 순서 · 바닥글 ---------- */
  [['오늘 쓸 스킬 고르기', '아침에 즐겨찾기만 모아 보고 골라요.', '즐겨찾기 보기', 'fav'], ['복사해서 쓰기', '프롬프트를 Claude에 붙여 넣고 노란 [대괄호] 칸만 내 내용으로 바꿔요.'], ['잘 된 방법 적기', '결과가 좋았던 요청은 내 메모에 남겨요.', '메모 있는 스킬', 'memo'],
    ['아쉬우면 표시하기', '결과가 아쉬웠던 스킬은 점검 필요로 바꿔요.'], ['일주일에 한 번 정리', '점검 필요만 모아 고치거나 보관해요.', '점검 필요 보기', 'check']].forEach(([a, b, label, v]) => {
    const li = el('li'); li.append(el('b', null, a), el('p', null, b)); if (label) li.append(btn(null, label, () => showView(v))); $('routine').append(li);
  });
  const p = el('p'); p.append(document.createTextNode('스킬을 추가하거나 지웠다면 Claude에게 '), el('code', null, '클로드 스킬 사이트 갱신해줘'), document.createTextNode('라고 하세요. 바뀐 스킬만 다시 정리해요.'));
  $('foot').append(el('h2', null, '스킬이 바뀌었을 때'), p, el('p', null, '스킬을 실제로 켜고 끄거나 지우는 일은 claude.ai 설정의 기능 메뉴에서 해요. 여기 표시는 관리용이에요.'),
    el('p', null, `기준일 ${DATA.generated_at || '-'}. skill-dashboard-maker ${DATA.maker_version || ''}로 정리한 데이터예요.`));

  $('foot').append(btn('out', '이 기기에서 로그아웃', async () => { try { await fetch('/api/login', { method: 'DELETE' }); } catch (e) {} location.replace('/login'); }));

  const msg = (t) => { $('backup-msg').textContent = t; };
  $('export').addEventListener('click', () => {
    const a = el('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ app: 'claude-skill', saved: today(), ...store }, null, 2)], { type: 'application/json' }));
    a.download = `클로드스킬_기록_${today()}.json`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); msg('기록 파일을 내려받았어요.');
  });
  $('import').addEventListener('click', () => $('import-f').click());
  $('import-f').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      const v = JSON.parse(await f.text()); if (!v || v.app !== 'claude-skill') throw new Error();
      const n = clean(v); Object.keys(store).forEach((k) => Object.assign(store[k], n[k])); save(); render({ keepMemo: true }); msg('기록을 불러와 합쳤어요. 겹치는 항목은 파일 내용으로 바뀌었어요.');
    } catch (x) { msg('클로드 스킬에서 내보낸 기록 파일이 아니에요. 다른 파일을 골라 주세요.'); }
  });

  /* ---------- 기록 열쇠 ---------- */
  const keyB = $('key-make'), keySay = (x) => { $('key-msg').textContent = x; };
  let key = '', sure = false;
  const ask = async (method) => {
    const r = await fetch('/api/key', method === 'POST' ? { method, headers: { 'Content-Type': 'application/json' }, body: '{}' } : {});
    if (r.status === 401) { location.replace('/login'); throw new Error(); } if (!r.ok) throw new Error(); return r.json();
  };
  $('key-v').addEventListener('click', (e) => e.target.select());
  keyB.addEventListener('click', async () => {
    if (key) {
      let ok = true; try { await navigator.clipboard.writeText(key); } catch (e) { $('key-v').select(); try { ok = document.execCommand('copy'); } catch (x) { ok = false; } }
      keySay(ok ? '복사했어요. 이제 Claude가 띄운 입력 칸에 붙여 넣으세요.' : '칸을 길게 눌러 복사해 주세요.'); return;
    }
    keyB.disabled = true;
    try {
      if (!sure && (await ask('GET')).exists) { sure = true; keyB.textContent = '그래도 새로 만들기'; keySay('이미 만든 열쇠가 있어요. 새로 만들면 전에 연결한 작업방은 끊겨요.'); }
      else { key = (await ask('POST')).key; $('key-v').value = key; $('key-v').hidden = false; keyB.textContent = '열쇠 복사'; keySay('이 열쇠는 지금만 보여요. 화면을 닫기 전에 복사해 주세요.'); }
    } catch (e) { keySay('지금은 만들지 못했어요. 잠시 뒤 다시 눌러 주세요.'); }
    keyB.disabled = false;
  });

  render(); loadUsage().then(() => { if (location.hash === '#key') $('key').scrollIntoView(); });
})();
