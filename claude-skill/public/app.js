(() => {
  const DATA = JSON.parse(document.getElementById('skill-data').textContent);
  const skills = DATA.skills || [];
  const byName = new Map(skills.map((s) => [s.name, s]));
  const ORDER = ['문서·보고서', '콘텐츠·마케팅', '교육·강의', '책·출판', '기획·분석', '영상·디자인', '데이터·자동화'];
  const cats = DATA.categories || [...new Set(skills.map((s) => s.category))];
  const tone = (c) => `k${ORDER.includes(c) ? ORDER.indexOf(c) + 1 : 8}`;
  const ICON = DATA.icons || { skills: {}, categories: {} };
  const catIcon = (c) => ICON.categories[c] || ICON.categories['기타'];
  const skillIcon = (s) => ICON.skills[s.name] || catIcon(s.category);
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const btn = (cls, text, on) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', on); return b; };
  const press = (b, on) => { b.setAttribute('aria-pressed', String(!!on)); return b; };
  const STATUS = { active: ['사용 중', '●'], check: ['점검 필요', '▲'], archive: ['보관', '■'] };
  const VIEWS = [['all', '전체'], ['fav', '★ 즐겨찾기'], ['active', '● 사용 중'], ['check', '▲ 점검 필요'], ['archive', '■ 보관'], ['memo', '메모 있음']];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const narrow = () => !matchMedia('(min-width: 1000px)').matches;
  const isHome = () => !state.q && !state.cat && state.view === 'all';
  // 휴대폰이거나 첫 화면이면 상세를 겹쳐 띄우고, 컴퓨터 목록 화면에서는 오른쪽에 나란히 둔다
  const overlay = () => narrow() || isHome();
  const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };
  const ko = (s) => s.ko_name || s.name;
  const state = { q: '', cat: '', view: 'all', sort: 'cat', sel: skills.length ? skills[0].name : null, picked: false };

  function pic(code, size) {
    const i = el('img'); i.src = `icons/${code}.webp`; i.width = size; i.height = size; i.alt = ''; i.decoding = 'sync'; return i;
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

  /* ---------- 머리말 ---------- */
  const lead = $('lead');
  lead.append(document.createTextNode('아이콘을 누르면 바로 쓸 프롬프트가 나와요. 스킬 '), el('b', null, `${skills.length}개`), document.createTextNode('가 준비돼 있어요.'));
  const ch = DATA.changes || {};
  if (['added', 'updated', 'removed'].some((k) => (ch[k] || []).length)) {
    const box = $('changes'); box.hidden = false;
    box.append(el('span', null, `${ch.previous_date || '지난번'}보다`));
    [['added', '추가'], ['updated', '수정'], ['removed', '삭제']].forEach(([k, label]) => {
      if (!(ch[k] || []).length) return;
      const s = el('span'); s.append(el('b', null, `${label} ${ch[k].length}`), document.createTextNode(` ${ch[k].join(', ')}`)); box.append(s);
    });
  }

  /* ---------- 첫 화면 선반: 카테고리 색면에 스킬 아이콘 ---------- */
  const counts = cats.map((c) => [c, skills.filter((s) => s.category === c)]).filter((x) => x[1].length);
  // 줄마다 스킬 수가 비슷하게 나눠 아이콘 간격을 맞춘다
  const shelfRows = Array.from({ length: Math.max(1, Math.ceil(counts.length / 3)) }, () => []);
  const load = (r) => r.reduce((n, x) => n + x[1].length, 0);
  [...counts].sort((a, b) => b[1].length - a[1].length).forEach((x) => shelfRows.reduce((m, r) => (load(r) < load(m) ? r : m)).push(x));
  const apps = new Map();
  shelfRows.filter((r) => r.length).forEach((r) => {
    const row = el('div', 'shelf-row');
    r.forEach(([c, list]) => {
      const sh = el('section', `shelf ${tone(c)}`); sh.style.setProperty('--n', list.length); sh.style.setProperty('--o', cats.indexOf(c)); sh.setAttribute('aria-label', c);
      const h = btn('shelf-h', c, () => setFilter({ cat: c })); h.append(el('em', null, String(list.length))); h.setAttribute('aria-label', `${c} ${list.length}개 모아 보기`);
      const g = el('div', 'apps');
      list.forEach((s) => {
        const b = btn('app', null, () => select(s.name)), ic = el('span', 'ic'); ic.append(pic(skillIcon(s), 62)); b.append(ic, el('span', null, ko(s))); b.title = s.summary || '';
        apps.set(s.name, ic); g.append(b);
      });
      sh.append(h, g); row.append(sh);
    });
    $('shelves').append(row);
  });

  /* ---------- 화면 이동: 첫 화면 <-> 목록 <-> 상세 (휴대폰 뒤로 가기도 같이 움직인다) ---------- */
  let here = { lv: 0, d: 0 }, skip = false;
  history.replaceState(here, '');
  const enter = (lv) => { if (here.lv < lv) { here = { lv, d: here.d + 1 }; history.pushState(here, ''); } };
  const leave = (n) => { if (n > 0) { skip = true; history.go(-n); } };
  const clear = () => { Object.assign(state, { q: '', cat: '', view: 'all' }); $('q').value = ''; };
  function setFilter(next) {
    const was = isHome(); Object.assign(state, next); const now = isHome();
    if (was && !now) { enter(1); state.picked = false; }
    if (!was && now && here.lv === 1) { here = { lv: 0, d: here.d - 1 }; leave(1); }
    render(); if (was !== now) scrollTo(0, 0);
  }
  function goHome() {
    hideSheet(); clear(); state.picked = false; const d = here.d; here = { lv: 0, d: 0 }; leave(d); render(); scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  }
  $('home').addEventListener('click', (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); goHome(); });
  addEventListener('popstate', (e) => {
    const s = e.state || { lv: 0, d: 0 };
    if (skip) { skip = false; here = s; return; }
    hideSheet(); here = s;
    if (s.lv === 0 && !isHome()) { clear(); render(); scrollTo(0, 0); }
    if (s.lv > 0 && isHome()) { here = { lv: 0, d: s.d }; history.replaceState(here, ''); }
    if (s.lv === 2) { here = { lv: isHome() ? 0 : 1, d: s.d }; history.replaceState(here, ''); }
  });

  /* ---------- 최근 쓴 스킬 ---------- */
  const count = (o, v) => skills.filter((s) => (v ? o[s.name] === v : o[s.name])).length;
  const tally = () => ({ all: skills.length, fav: count(store.fav), active: count(store.status, 'active'), check: count(store.status, 'check'), archive: count(store.status, 'archive'), memo: count(store.memo), copies: skills.reduce((n, s) => n + (store.uses[s.name] || 0), 0) });
  const prompts = skills.reduce((n, s) => n + 1 + (s.situations || []).length, 0);
  function drawFront() {
    apps.forEach((ic, name) => ic.classList.toggle('fav', !!store.fav[name]));
    const recent = skills.filter((s) => store.last[s.name]).sort((a, b) => store.last[b.name].localeCompare(store.last[a.name]) || (store.uses[b.name] || 0) - (store.uses[a.name] || 0)).slice(0, 6);
    $('recent-box').hidden = !recent.length;
    $('recent').replaceChildren(...recent.map((s) => { const b = btn('rc', null, () => select(s.name)); b.append(pic(skillIcon(s), 30), el('span', null, ko(s)), el('em', null, String(store.uses[s.name] || 0))); b.title = `마지막 ${store.last[s.name]}`; return b; }));
  }

  /* ---------- 찾기 ---------- */
  $('q').addEventListener('input', (e) => setFilter({ q: e.target.value.trim().toLowerCase() }));
  $('sort').addEventListener('change', (e) => { state.sort = e.target.value; render(); });
  const hay = (s) => [s.name, s.ko_name, s.summary, s.category, s.inputs, s.outputs, (s.triggers || []).join(' '), s.prompt, store.memo[s.name]].join(' ').toLowerCase();
  const inView = (s) => state.view === 'all' || (state.view === 'fav' ? store.fav[s.name] : state.view === 'memo' ? store.memo[s.name] : store.status[s.name] === state.view);
  function visible() {
    const list = skills.filter((s) => (!state.cat || s.category === state.cat) && inView(s) && (!state.q || hay(s).includes(state.q)));
    const name = (a, b) => ko(a).localeCompare(ko(b), 'ko');
    if (state.sort === 'name') list.sort(name);
    else if (state.sort === 'uses') list.sort((a, b) => (store.uses[b.name] || 0) - (store.uses[a.name] || 0) || name(a, b));
    else if (state.sort === 'recent') list.sort((a, b) => (store.last[b.name] || '').localeCompare(store.last[a.name] || '') || name(a, b));
    return list;
  }
  // 버튼은 한 번만 만들고 값만 바꾼다(키보드 초점이 풀리지 않게)
  const tabs = VIEWS.map(([v, label]) => { const b = btn('tab', null, () => setFilter({ view: v })), n = el('em'); b.append(n, el('span', null, label)); $('views').append(b); return [v, b, n]; });
  const chips = [['', '모두', skills.length], ...counts.map(([c, l]) => [c, c, l.length])].map(([v, label, n]) => {
    const b = btn(`chip ${v ? tone(v) : 'all'}`, null, () => setFilter({ cat: state.cat === v ? '' : v }));
    if (v) b.append(pic(catIcon(v), 24)); b.append(document.createTextNode(label), el('em', null, String(n))); $('chips').append(b); return [v, b];
  });

  /* ---------- 카드 ---------- */
  const toggleFav = (name) => { if (store.fav[name]) delete store.fav[name]; else store.fav[name] = true; save(); render({ keepMemo: true }); };
  function drawGrid(list) {
    const active = document.activeElement, back = active && $('grid').contains(active) ? [active.className, active.closest('.card').dataset.name] : null;
    $('grid').replaceChildren(...(list.length ? list.map((s) => {
      const st = store.status[s.name], c = el('article', `card${s.name === state.sel && (state.picked || !overlay()) ? ' sel' : ''}${st === 'archive' ? ' archived' : ''}`); c.dataset.name = s.name;
      const hit = btn('hit', null, () => select(s.name)); hit.setAttribute('aria-label', `${ko(s)} 자세히 보기`); hit.setAttribute('aria-current', String(s.name === state.sel));
      const star = press(btn('star', store.fav[s.name] ? '★' : '☆', () => toggleFav(s.name)), store.fav[s.name]); star.setAttribute('aria-label', `${ko(s)} 즐겨찾기`);
      const foot = el('div', 'c-foot');
      if (st) foot.append(el('span', 'st', `${STATUS[st][1]} ${STATUS[st][0]}`));
      if (store.memo[s.name]) foot.append(el('span', 'st', '메모'));
      foot.append(el('span', null, (s.formats || []).slice(0, 2).join(', ') || s.category));
      if (store.uses[s.name]) foot.append(el('span', 'use', `복사 ${store.uses[s.name]}`));
      c.append(hit, pic(skillIcon(s), 52), star, el('h3', 'c-ko', ko(s)), el('p', 'c-name', s.name), el('p', 'c-sum', s.summary || ''), foot);
      return c;
    }) : [el('p', 'empty', state.view !== 'all' && !state.q && !state.cat ? '아직 여기에 넣은 스킬이 없어요. 스킬을 고른 뒤 즐겨찾기나 상태를 정해 보세요.' : '맞는 스킬이 없어요. 검색어를 줄이거나 카테고리 선택을 풀어 보세요.')]));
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
    drawFront(); drawCount(visible(), tally()); drawGrid(visible()); syncDetail(byName.get(name));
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
    const on = !!store.fav[s.name], f = box.querySelector('.fav-b'); press(f, on); f.textContent = on ? '★ 즐겨찾기됨' : '☆ 즐겨찾기';
    box.querySelectorAll('.seg button').forEach((b) => press(b, store.status[s.name] === b.dataset.v));
    const n = store.uses[s.name]; box.querySelector('.uses').textContent = n ? `프롬프트 복사 ${n}회, 마지막 ${store.last[s.name] || '-'}` : '아직 복사한 적이 없어요.';
    const m = $('memo'); if (document.activeElement !== m) m.value = store.memo[s.name] || '';
  }
  function drawDetail(s) {
    const box = $('detail');
    if (!s) { box.dataset.name = ''; box.replaceChildren(el('p', 'empty', '스킬을 고르면 프롬프트와 관리 메뉴가 여기에 나와요.')); return; }
    if (box.dataset.name === s.name) { syncDetail(s); return; }
    box.dataset.name = s.name; box.classList.remove(...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `k${n}`)); box.classList.add(tone(s.category)); box.scrollTop = 0;
    const head = el('header', 'd-head'), ht = el('div'), ic = el('span', 'ic'); ic.append(pic(skillIcon(s), 56));
    ht.append(el('p', null, [s.category, (s.formats || []).join(', ')].filter(Boolean).join(', ')), el('h3', null, ko(s)), el('p', null, s.name));
    head.append(ic, ht, btn('d-close', '닫기', closeSheet));
    const seg = el('div', 'seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', '상태');
    Object.entries(STATUS).forEach(([v, [label, mark]]) => { const b = btn(null, `${mark} ${label}`, () => { if (store.status[s.name] === v) delete store.status[s.name]; else store.status[s.name] = v; save(); render({ keepMemo: true }); }); b.dataset.v = v; seg.append(b); });
    const manage = el('div', 'manage'); manage.append(btn('fav-b', '', () => toggleFav(s.name)), seg, el('p', 'uses'));
    const out = [head, el('p', 'd-sum', s.summary || ''), promptBox('', s.prompt || '', s.name), manage];
    if ((s.triggers || []).length) { const w = el('div', 'words'); s.triggers.forEach((x) => w.append(el('span', null, x))); out.push(blk('이렇게 말해도 불러와요', w)); }
    if ((s.situations || []).length) out.push(blk('상황별 프롬프트', ...s.situations.map((x) => promptBox(x.title, x.prompt, s.name))));
    const facts = el('dl', 'facts'); [['입력 자료', s.inputs], ['산출물', s.outputs], ['부속 파일', s.files != null ? `${s.files}개` : '']].forEach(([k, v]) => { if (v) facts.append(el('dt', null, k), el('dd', null, v)); });
    if (facts.childNodes.length) out.push(blk('무엇을 넣고 무엇을 받나요', facts));
    if ((s.tips || []).length) { const ul = el('ul', 'tips'); s.tips.forEach((x) => ul.append(el('li', null, x))); out.push(blk('사용 팁', ul)); }
    const rel = (s.related || []).filter((x) => byName.has(x) && x !== s.name);
    if (rel.length) { const r = el('div', 'rel'); rel.forEach((x) => { const t = byName.get(x), b = btn('chip', null, () => { select(x); $('detail').focus({ preventScroll: true }); }); b.append(pic(skillIcon(t), 24), document.createTextNode(ko(t))); r.append(b); }); out.push(blk('함께 쓰면 좋은 스킬', r)); }
    const memo = el('textarea', 'memo'); memo.id = 'memo'; memo.name = 'memo'; memo.placeholder = '잘 된 요청 방법이나 자주 바꾸는 값을 적어 두세요.'; memo.setAttribute('aria-label', '내 메모'); memo.maxLength = 4000;
    const hint = el('p', 'hint', '적는 즉시 이 브라우저에만 저장돼요. 메모 내용도 검색돼요.');
    memo.addEventListener('input', () => { if (memo.value.trim()) store.memo[s.name] = memo.value; else delete store.memo[s.name]; save(); if (!canSave) hint.textContent = '이 브라우저가 저장을 막고 있어요. 창을 닫으면 메모가 사라져요.'; });
    memo.addEventListener('change', () => { drawGrid(visible()); drawTabs(tally()); });
    out.push(blk('내 메모', memo, hint));
    box.replaceChildren(...out); syncDetail(s);
  }

  /* ---------- 겹쳐 뜨는 상세 ---------- */
  let lastFocus = null;
  const isOpen = () => $('detail').classList.contains('open');
  function openSheet() {
    if (!overlay() || isOpen()) return;
    lastFocus = document.activeElement; enter(2);
    $('detail').classList.add('open'); $('detail').setAttribute('role', 'dialog'); $('detail').setAttribute('aria-modal', 'true'); $('scrim').hidden = false; document.documentElement.style.overflow = 'hidden'; $('detail').focus({ preventScroll: true });
  }
  function hideSheet() {
    if (!isOpen()) return;
    $('detail').classList.remove('open'); $('detail').removeAttribute('role'); $('detail').removeAttribute('aria-modal'); $('scrim').hidden = true; document.documentElement.style.overflow = '';
    const c = lastFocus && lastFocus.isConnected ? lastFocus : [...$('grid').children].filter((x) => x.dataset.name === state.sel).map((x) => x.querySelector('.hit'))[0]; if (c) c.focus({ preventScroll: true });
  }
  const closeSheet = () => { if (!isOpen()) return; if (here.lv === 2) history.back(); else hideSheet(); };
  $('scrim').addEventListener('click', closeSheet);
  addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
  matchMedia('(min-width: 1000px)').addEventListener('change', () => { if (!overlay()) closeSheet(); });
  function select(name) { state.sel = name; state.picked = true; render({ keepMemo: true }); openSheet(); }

  /* ---------- 그리기 ---------- */
  function drawTabs(t) { tabs.forEach(([v, b, n]) => { press(b, state.view === v); n.textContent = t[v]; }); }
  function drawCount(list, t) { $('count').textContent = isHome() ? `복사할 프롬프트 ${prompts}개, 지금까지 ${t.copies}번 복사했어요` : `${list.length}개를 찾았어요`; }
  function drawBanner() {
    const b = $('banner'), v = state.view !== 'all' ? VIEWS.find((x) => x[0] === state.view)[1].replace(/^\S (?=\S)/, '') : '';
    b.className = `banner${state.cat ? ` ${tone(state.cat)}` : ''}`;
    $('find-h').textContent = isHome() ? '전체 스킬' : [state.q && `‘${$('q').value.trim()}’ 검색`, state.cat, v].filter(Boolean).join(', ');
    $('banner-i').hidden = !state.cat; if (state.cat) $('banner-i').src = `icons/${catIcon(state.cat)}.webp`;
  }
  function render(opts) {
    const list = visible(), t = tally(), home = isHome();
    document.body.className = home ? 'home' : 'list';
    if (list.length && !(opts && opts.keepMemo) && !overlay() && !list.some((s) => s.name === state.sel)) state.sel = list[0].name;
    drawFront(); drawBanner(); drawCount(list, t); drawTabs(t); chips.forEach(([v, b]) => press(b, state.cat === v)); drawGrid(list); drawDetail(byName.get(state.sel));
  }

  /* ---------- 하루 순서 · 바닥글 ---------- */
  [['오늘 쓸 스킬 고르기', '아침에 즐겨찾기만 모아 보고 골라요.', '즐겨찾기 보기', 'fav'], ['복사해서 쓰기', '프롬프트를 Claude에 붙여 넣고 노란 [대괄호] 칸만 내 내용으로 바꿔요.'], ['잘 된 방법 적기', '결과가 좋았던 요청은 내 메모에 남겨요.', '메모 있는 스킬', 'memo'],
    ['아쉬우면 표시하기', '결과가 아쉬웠던 스킬은 점검 필요로 바꿔요.'], ['일주일에 한 번 정리', '점검 필요만 모아 고치거나 보관해요.', '점검 필요 보기', 'check']].forEach(([a, b, label, v]) => {
    const li = el('li'); li.append(el('b', null, a), el('p', null, b)); if (label) li.append(btn(null, label, () => { clear(); setFilter({ view: v }); scrollTo(0, 0); })); $('routine').append(li);
  });
  const p = el('p'); p.append(document.createTextNode('스킬을 추가하거나 지웠다면 Claude에게 '), el('code', null, '클로드 스킬 사이트 갱신해줘'), document.createTextNode('라고 하세요. 바뀐 스킬만 다시 정리해요.'));
  $('foot').append(el('h2', null, '스킬이 바뀌었을 때'), p, el('p', null, '스킬을 실제로 켜고 끄거나 지우는 일은 claude.ai 설정의 기능 메뉴에서 해요. 여기 표시는 관리용이에요.'),
    el('p', null, `기준일 ${DATA.generated_at || '-'}. skill-dashboard-maker ${DATA.maker_version || ''}로 정리한 데이터예요.`));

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

  render();
})();
