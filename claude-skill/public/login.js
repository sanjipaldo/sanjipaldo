(() => {
  const $ = (id) => document.getElementById(id), say = (t) => { $('msg').textContent = t; };
  const setup = location.pathname === '/setup', token = setup ? location.hash.slice(1) : '';
  const ERR = {
    wrong: '비밀번호가 달라요. 다시 넣어 주세요.', wait: '여러 번 틀려서 잠시 멈췄어요. 15분 뒤에 다시 해 주세요.', unset: '아직 비밀번호를 정하지 않았어요. Claude가 드린 설정 링크를 먼저 열어 주세요.',
    short: '8글자 이상으로 정해 주세요.', link: '이미 썼거나 기한이 지난 링크예요. Claude에게 새 설정 링크를 달라고 해 주세요.',
  };
  if (setup) {
    $('lead').textContent = '처음 한 번만 비밀번호를 정해 주세요. 8글자 이상이면 돼요.'; $('pw-l').textContent = '새 비밀번호'; $('pw').autocomplete = 'new-password'; $('again').hidden = false; $('pw2').required = true; $('go').textContent = '정하고 들어가기';
    if (!token) say('링크 주소가 잘렸어요. Claude가 드린 링크를 통째로 열어 주세요.');
  } else fetch('/api/login').then((r) => r.json()).then((d) => { if (d.ready === false) say(ERR.unset); }).catch(() => {});
  $('show').addEventListener('change', (e) => { $('pw').type = $('pw2').type = e.target.checked ? 'text' : 'password'; });
  $('form').addEventListener('submit', async (e) => {
    e.preventDefault(); const password = $('pw').value;
    if (setup && [...password.trim()].length < 8) { say(ERR.short); $('pw').focus(); return; }
    if (setup && password !== $('pw2').value) { say('두 비밀번호가 서로 달라요.'); $('pw2').focus(); return; }
    $('go').disabled = true; say('확인하고 있어요.');
    try {
      const r = await fetch(setup ? '/api/setup' : '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(setup ? { token, password } : { password }) });
      if (r.ok) { location.replace(setup ? '/' : `/${location.hash}`); return; }
      const d = await r.json().catch(() => ({})); say(ERR[d.error] || '지금은 확인하지 못했어요. 잠시 뒤 다시 눌러 주세요.'); if (!setup) $('pw').select();
    } catch (x) { say('인터넷 연결을 확인하고 다시 눌러 주세요.'); }
    $('go').disabled = false;
  });
})();
