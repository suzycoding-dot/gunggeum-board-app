(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const linkify = (s) => esc(s).replace(/(https:\/\/[^\s<]+)/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
  const ago = (t) => {
    if (!t) return '';
    const s = (Date.now() - t) / 1000;
    if (s < 60) return '방금';
    if (s < 3600) return Math.floor(s / 60) + '분 전';
    if (s < 86400) return Math.floor(s / 3600) + '시간 전';
    const d = new Date(t);
    return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`;
  };

  const COLORS = ['#4f6bff', '#ff5fa2', '#2ec4a6', '#8b5cf6', '#ff8a3d', '#e0a800', '#22a6f2', '#f25c54'];
  const colorOf = (s) => { let h = 0; for (const ch of String(s || '')) h = (h * 31 + ch.codePointAt(0)) >>> 0; return COLORS[h % COLORS.length]; };
  const AV_NAMES = ['토끼', '곰', '고양이', '강아지', '판다', '여우', '펭귄', '병아리', '코알라', '햄스터', '공룡', '유니콘'];
  const avNum = (n) => { n = Number(n); return Number.isInteger(n) && n >= 1 && n <= 12 ? n : 1; };
  const avImg = (n, sm) => `<img class="av${sm ? ' sm' : ''}" src="/avatars/${avNum(n)}.jpg" alt="" loading="lazy">`;
  const likeBtn = (data, liked, n, sm) => `<button class="like${liked ? ' on' : ''}${sm ? ' sm' : ''}" type="button" ${data} aria-pressed="${liked}" aria-label="좋아요 ${n}"><span class="e">👍</span>${n || ''}</button>`;
  const note = (msg) => { const n = $('note'); n.textContent = msg; n.hidden = !msg; if (msg) setTimeout(() => { n.hidden = true; }, 6000); };

  const TOKEN_KEY = 'ggb_token';
  const ADMIN_KEY = 'ggb_admin';
  const ls = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
  };
  const ss = {
    get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch {} },
  };

  const PER_PAGE = 10;
  let page = 1;
  const state = { token: ls.get(TOKEN_KEY), me: null, admin: ss.get(ADMIN_KEY), posts: [], detail: null, view: '', delArm: null };

  async function api(path, opts = {}) {
    const headers = { 'content-type': 'application/json' };
    if (state.token) headers['x-token'] = state.token;
    if (state.admin) headers['x-admin-password'] = state.admin;
    const res = await fetch('/api' + path, { ...opts, headers, cache: 'no-store' });
    let data = {};
    try { data = await res.json(); } catch {}
    if (!res.ok) { const e = new Error(data.error || '문제가 생겼어요. 다시 시도해 주세요.'); e.status = res.status; e.data = data; throw e; }
    return data;
  }

  const views = ['gate', 'board', 'ask', 'detail', 'admin', 'mine'];
  function show(v) { state.view = v; for (const s of views) $(s).hidden = s !== v; window.scrollTo(0, 0); }

  function renderMe() {
    $('me').hidden = !state.me;
    $('meNick').textContent = state.me ? state.me.nick : '';
    $('meAv').innerHTML = state.me ? avImg(state.me.avatar, true) : '';
  }

  // ---------- 라우팅 ----------
  async function route() {
    const h = location.hash.replace(/^#\/?/, '');
    if (h === 'admin') { openAdmin(); return; }
    if (!state.me) { openGate(); return; }
    if (h === 'me') { openMine(); return; }
    if (h === 'ask') { show('ask'); setTimeout(() => $('askT').focus(), 30); return; }
    if (h.startsWith('q/')) { show('detail'); state.delArm = null; await loadDetail(h.slice(2)); return; }
    show('board'); renderBoard(); loadPosts();
  }
  window.addEventListener('hashchange', route);
  const go = (h) => { if (location.hash.replace(/^#\/?/, '') === h) route(); else location.hash = h ? '/' + h : ''; };

  // ---------- 목록 ----------
  async function loadPosts() {
    try { state.posts = await api('/posts'); if (state.view === 'board') renderBoard(); }
    catch (e) { if (state.view === 'board') { $('empty').hidden = false; $('empty').textContent = e.message; } }
  }
  function renderBoard() {
    const term = $('q').value.trim().toLowerCase();
    const all = state.posts.filter((p) => !term || (p.title + ' ' + p.body + ' ' + p.nick).toLowerCase().includes(term));
    const pages = Math.max(1, Math.ceil(all.length / PER_PAGE));
    if (page > pages) page = pages;
    const rows = all.slice((page - 1) * PER_PAGE, page * PER_PAGE);
    $('pager').innerHTML = pages > 1
      ? `<button type="button" class="pg" data-pg="${page - 1}" ${page === 1 ? 'disabled' : ''} aria-label="이전 페이지">‹</button>` +
        Array.from({ length: pages }, (_, i) => i + 1).map((n) => `<button type="button" class="pg${n === page ? ' on' : ''}" data-pg="${n}" aria-label="${n}페이지"${n === page ? ' aria-current="page"' : ''}>${n}</button>`).join('') +
        `<button type="button" class="pg" data-pg="${page + 1}" ${page === pages ? 'disabled' : ''} aria-label="다음 페이지">›</button>`
      : '';
    $('list').innerHTML = rows.map((p) => {
      const likes = Array.isArray(p.likedBy) ? p.likedBy.length : 0;
      return `<button class="item" type="button" data-id="${esc(p.id)}" style="--c:${colorOf(p.nick)}">${avImg(p.av)}<span class="grow"><h3>${esc(p.title)}</h3><span class="meta"><span>${esc(p.nick)}</span><span>· ${esc(ago(p.at))}</span><span class="chip cc">💬 ${Number(p.comments) || 0}</span>${likes ? `<span class="chip cl">👍 ${likes}</span>` : ''}</span></span></button>`;
    }).join('');
    $('empty').hidden = all.length > 0;
    $('empty').innerHTML = state.posts.length ? '<span class="big">🔎</span>검색 결과가 없어요.' : '<span class="big">🌱</span>아직 질문이 없어요. 첫 질문을 올려 보세요!';
  }
  $('list').addEventListener('click', (e) => { const b = e.target.closest('[data-id]'); if (b) go('q/' + b.dataset.id); });
  $('q').addEventListener('input', () => { page = 1; renderBoard(); });
  $('pager').addEventListener('click', (e) => {
    const b = e.target.closest('[data-pg]'); if (!b || b.disabled) return;
    page = Number(b.dataset.pg); renderBoard(); window.scrollTo(0, 0);
  });

  // ---------- 상세 ----------
  async function loadDetail(id) {
    try { state.detail = await api('/posts/' + encodeURIComponent(id)); }
    catch (e) { state.detail = { error: e.message }; }
    if (state.view === 'detail') renderDetail();
  }
  function renderDetail() {
    const d = state.detail;
    const ok = d && d.post;
    $('cmH').hidden = !ok; $('cForm').hidden = !ok;
    if (!ok) { $('dT').textContent = d ? d.error : '불러오는 중…'; $('dMeta').innerHTML = ''; $('dB').textContent = ''; $('dAct').innerHTML = ''; $('cms').innerHTML = ''; return; }
    const p = d.post, myId = state.me && state.me.id, adm = !!state.admin;
    const pl = Array.isArray(p.likedBy) ? p.likedBy : [];
    $('post').style.setProperty('--c', colorOf(p.nick));
    $('dT').textContent = p.title;
    $('dMeta').innerHTML = `${avImg(p.av, true)}<b style="color:var(--ink)">${esc(p.nick)}</b><span>· ${esc(ago(p.at))}</span>`;
    $('dB').innerHTML = linkify(p.body);
    const k = 'p:' + p.id;
    const delP = (p.author === myId || adm) ? `<button class="link del" type="button" data-del="${esc(k)}">${state.delArm === k ? '한 번 더 누르면 삭제' : '질문 삭제'}</button>` : '<span></span>';
    $('dAct').innerHTML = likeBtn(`data-like="${esc(p.id)}"`, pl.includes(myId), pl.length) + delP;
    $('cmH').textContent = `💬 댓글 ${d.comments.length}`;
    $('cms').innerHTML = d.comments.map((c) => {
      const ck = 'c:' + c.postId + ':' + c.id;
      const cl = Array.isArray(c.likedBy) ? c.likedBy : [];
      const del = (c.author === myId || adm) ? `<button class="link del" type="button" data-del="${esc(ck)}">${state.delArm === ck ? '한 번 더 누르면 삭제' : '삭제'}</button>` : '<span></span>';
      return `<div class="cm">${avImg(c.av, true)}<div class="grow"><div class="meta"><b>${esc(c.nick)}</b><span>· ${esc(ago(c.at))}</span></div><div class="txt">${linkify(c.text)}</div><div class="cm-foot">${likeBtn(`data-like="${esc(c.postId)}" data-cid="${esc(c.id)}"`, cl.includes(myId), cl.length, true)}${del}</div></div></div>`;
    }).join('') || '<p class="mut" style="padding:0 4px">첫 댓글을 남겨 보세요. 🙌</p>';
  }
  $('detail').addEventListener('click', async (e) => {
    const lb = e.target.closest('[data-like]');
    if (lb) {
      if (lb.disabled) return;
      lb.disabled = true;
      try {
        const r = await api('/like', { method: 'POST', body: JSON.stringify({ postId: lb.dataset.like, commentId: lb.dataset.cid || undefined }) });
        const myId = state.me && state.me.id;
        const tgt = lb.dataset.cid ? state.detail.comments.find((c) => c.id === lb.dataset.cid) : state.detail.post;
        if (tgt) { const set = new Set(tgt.likedBy || []); r.liked ? set.add(myId) : set.delete(myId); tgt.likedBy = [...set]; }
        renderDetail();
      } catch (err) { $('cErr').textContent = err.message; lb.disabled = false; }
      return;
    }
    const b = e.target.closest('[data-del]'); if (!b) return;
    const key = b.dataset.del;
    if (state.delArm !== key) { state.delArm = key; renderDetail(); return; }
    state.delArm = null;
    const [kind, a, c] = key.split(':');
    try {
      if (kind === 'p') { await api('/posts/' + encodeURIComponent(a), { method: 'DELETE' }); go(''); }
      else { await api('/comments/' + encodeURIComponent(a) + '/' + encodeURIComponent(c), { method: 'DELETE' }); await loadDetail(a); }
    } catch (err) { $('cErr').textContent = err.message; renderDetail(); }
  });
  $('back').addEventListener('click', () => go(''));

  // ---------- 질문하기 / 댓글 ----------
  $('askBtn').addEventListener('click', () => { $('askT').value = ''; $('askB').value = ''; $('askErr').textContent = ''; go('ask'); });
  $('askCancel').addEventListener('click', () => go(''));
  $('askForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = $('askT').value.trim(), body = $('askB').value.trim();
    if (!title) { $('askErr').textContent = '제목을 적어 주세요.'; return; }
    $('askSave').disabled = true; $('askErr').textContent = '';
    try { const p = await api('/posts', { method: 'POST', body: JSON.stringify({ title, body }) }); go('q/' + p.id); }
    catch (err) { $('askErr').textContent = err.message; }
    finally { $('askSave').disabled = false; }
  });
  $('cForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = $('cIn').value.trim(); const pid = state.detail && state.detail.post && state.detail.post.id;
    if (!text || !pid) return;
    $('cSave').disabled = true; $('cErr').textContent = '';
    try { await api('/posts/' + encodeURIComponent(pid) + '/comments', { method: 'POST', body: JSON.stringify({ text }) }); $('cIn').value = ''; await loadDetail(pid); }
    catch (err) { $('cErr').textContent = err.message; }
    finally { $('cSave').disabled = false; }
  });

  // ---------- 닉네임 + PIN 으로 들어오기 ----------
  let suggestNick = null;
  function openGate() {
    $('nickErr').textContent = ''; $('suggestBtn').hidden = true; suggestNick = null;
    show('gate'); setTimeout(() => $('nickIn').focus(), 30);
  }
  async function enter(nick, pin, mode) {
    $('nickSave').disabled = true; $('suggestBtn').disabled = true; $('nickErr').textContent = ''; $('suggestBtn').hidden = true;
    try {
      const r = await api('/register', { method: 'POST', body: JSON.stringify({ nick, pin, mode }) });
      state.token = r.token; ls.set(TOKEN_KEY, r.token);
      try { state.me = await api('/me'); } catch { state.me = { id: r.id, nick: r.nick, hasPin: true }; }
      $('pinIn').value = '';
      renderMe(); route();
      if (r.login) note(`다시 오셨네요, ${r.nick} 님! 👋`);
      else if (r.renamed) note(`'${nick}'은(는) 이미 있어서 '${r.nick}'(으)로 만들었어요.`);
    } catch (err) {
      $('nickErr').textContent = err.message;
      suggestNick = err.data && err.data.suggest;
      if (suggestNick) { $('suggestBtn').textContent = `'${suggestNick}'(으)로 새로 만들기`; $('suggestBtn').hidden = false; }
    } finally { $('nickSave').disabled = false; $('suggestBtn').disabled = false; }
  }
  $('nickForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const nick = $('nickIn').value.trim().replace(/\s+/g, ' ');
    const pin = $('pinIn').value.trim();
    if (nick.length < 2) { $('nickErr').textContent = '닉네임을 2글자 이상 적어 주세요.'; return; }
    if (!/^[0-9]{4}$/.test(pin)) { $('nickErr').textContent = 'PIN은 숫자 4자리로 적어 주세요.'; return; }
    enter(nick, pin);
  });
  $('suggestBtn').addEventListener('click', () => { if (suggestNick) enter(suggestNick, $('pinIn').value.trim(), 'new'); });

  // ---------- 내 정보 (닉네임 바꾸기, PIN 정하기) ----------
  $('renameBtn').addEventListener('click', () => go('me'));
  $('mineBack').addEventListener('click', () => go(''));
  function openMine() {
    show('mine');
    $('renameIn').value = state.me.nick; $('renameErr').textContent = ''; $('pinErr').textContent = ''; $('newPin').value = '';
    $('avPick').innerHTML = AV_NAMES.map((name, i) => `<button type="button" class="avopt${avNum(state.me.avatar) === i + 1 ? ' on' : ''}" data-av="${i + 1}" aria-label="${name}" aria-pressed="${avNum(state.me.avatar) === i + 1}"><img src="/avatars/${i + 1}.jpg" alt=""></button>`).join('');
    $('pinState').textContent = state.me.hasPin ? 'PIN 바꾸기 (숫자 4자리)' : '⚠️ 아직 PIN이 없어요. 정해 두면 다른 기기에서도 이 닉네임으로 들어올 수 있어요.';
  }
  $('avPick').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-av]'); if (!b) return;
    const n = Number(b.dataset.av);
    try { await api('/avatar', { method: 'POST', body: JSON.stringify({ avatar: n }) }); state.me.avatar = n; renderMe(); openMine(); note('프로필 이미지를 바꿨어요.'); }
    catch (err) { $('renameErr').textContent = err.message; }
  });
  $('renameForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const nick = $('renameIn').value.trim().replace(/\s+/g, ' ');
    if (nick.length < 2) { $('renameErr').textContent = '2글자 이상 적어 주세요.'; return; }
    $('renameSave').disabled = true; $('renameErr').textContent = '';
    try {
      const r = await api('/nick', { method: 'POST', body: JSON.stringify({ nick }) });
      state.me = { ...state.me, nick: r.nick }; renderMe(); openMine();
      note(r.renamed ? `'${nick}'은(는) 이미 있어서 '${r.nick}'(으)로 바꿨어요.` : '닉네임을 바꿨어요.');
    } catch (err) { $('renameErr').textContent = err.message; }
    finally { $('renameSave').disabled = false; }
  });
  $('pinForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = $('newPin').value.trim();
    if (!/^[0-9]{4}$/.test(pin)) { $('pinErr').textContent = 'PIN은 숫자 4자리로 적어 주세요.'; return; }
    $('pinSave').disabled = true; $('pinErr').textContent = '';
    try { await api('/pin', { method: 'POST', body: JSON.stringify({ pin }) }); state.me.hasPin = true; openMine(); note('PIN을 저장했어요. 🔒'); }
    catch (err) { $('pinErr').textContent = err.message; }
    finally { $('pinSave').disabled = false; }
  });

  // ---------- 관리자 ----------
  function openAdmin() {
    show('admin');
    $('admErr').textContent = ''; $('admIn').value = '';
    $('admState').textContent = state.admin ? '관리자 모드예요. 모든 질문과 댓글을 지울 수 있어요.' : '관리자 비밀번호를 넣으면 모든 질문과 댓글을 지울 수 있어요.';
    $('admOut').hidden = !state.admin; $('admIn').hidden = !!state.admin; $('admSave').hidden = !!state.admin;
    $('users').hidden = !state.admin;
    if (state.admin) loadUsers();
  }
  let users = [], uArm = null, mArm = null;
  async function loadUsers() {
    try { users = await api('/admin/users'); renderUsers(); }
    catch (err) { $('usersErr').textContent = err.message; }
  }
  function renderUsers() {
    $('userList').innerHTML = users.map((u) => `<div class="urow" data-uid="${esc(u.id)}">${avImg(u.av, true)}<div class="grow"><b>${esc(u.nick)}</b><div class="mut small">글·댓글 ${Number(u.writes) || 0}개 · ${u.hasPin ? 'PIN 있음' : 'PIN 없음'}</div></div><div class="acts"><input inputmode="numeric" maxlength="4" placeholder="새 PIN" data-pin="${esc(u.id)}"><button class="btn sm" type="button" data-setpin="${esc(u.id)}">PIN 정하기</button><select data-mergesel="${esc(u.id)}" aria-label="합칠 계정"><option value="">합칠 계정…</option>${users.filter((o) => o.id !== u.id).map((o) => `<option value="${esc(o.id)}">${esc(o.nick)} (글·댓글 ${Number(o.writes) || 0})</option>`).join('')}</select><button class="btn sm" type="button" data-merge="${esc(u.id)}">${mArm === u.id ? '한 번 더 누르면 합치기' : '합치기'}</button><button class="btn sm danger${uArm === u.id ? ' arm' : ''}" type="button" data-deluser="${esc(u.id)}">${uArm === u.id ? '한 번 더 누르면 삭제' : '삭제'}</button></div></div>`).join('') || '<p class="mut">사용자가 없어요.</p>';
  }
  $('userList').addEventListener('click', async (e) => {
    const sp = e.target.closest('[data-setpin]'), du = e.target.closest('[data-deluser]'), mg = e.target.closest('[data-merge]');
    $('usersErr').textContent = '';
    if (mg) {
      const uid = mg.dataset.merge; const sel = $('userList').querySelector(`[data-mergesel="${CSS.escape(uid)}"]`);
      const into = sel && sel.value;
      if (!into) { $('usersErr').textContent = '합칠 계정을 먼저 골라 주세요. 이 계정의 글·댓글이 고른 계정으로 옮겨지고, 이 계정은 사라져요.'; return; }
      if (mArm !== uid) { mArm = uid; renderUsers(); const s2 = $('userList').querySelector(`[data-mergesel="${CSS.escape(uid)}"]`); if (s2) s2.value = into; return; }
      mArm = null;
      try { await api('/admin/users/' + encodeURIComponent(uid) + '/merge', { method: 'POST', body: JSON.stringify({ into }) }); note('계정을 합쳤어요.'); await loadUsers(); }
      catch (err) { $('usersErr').textContent = err.message; renderUsers(); }
      return;
    }
    if (sp) {
      const uid = sp.dataset.setpin; const inp = $('userList').querySelector(`[data-pin="${CSS.escape(uid)}"]`);
      const pin = (inp && inp.value.trim()) || '';
      if (!/^[0-9]{4}$/.test(pin)) { $('usersErr').textContent = 'PIN은 숫자 4자리로 적어 주세요.'; return; }
      try { await api('/admin/users/' + encodeURIComponent(uid) + '/pin', { method: 'POST', body: JSON.stringify({ pin }) }); note('PIN을 정했어요. 그 사람에게 알려 주세요.'); await loadUsers(); }
      catch (err) { $('usersErr').textContent = err.message; }
    } else if (du) {
      const uid = du.dataset.deluser;
      if (uArm !== uid) { uArm = uid; renderUsers(); return; }
      uArm = null;
      try { await api('/admin/users/' + encodeURIComponent(uid) + ($('delPosts').checked ? '?posts=1' : ''), { method: 'DELETE' }); note('사용자를 삭제했어요.'); await loadUsers(); if (uid === (state.me && state.me.id)) { state.me = null; state.token = null; ls.set(TOKEN_KEY, null); renderMe(); } }
      catch (err) { $('usersErr').textContent = err.message; renderUsers(); }
    }
  });
  $('admBack').addEventListener('click', () => go(''));
  $('admOut').addEventListener('click', () => { state.admin = null; ss.set(ADMIN_KEY, null); openAdmin(); });
  $('admForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pw = $('admIn').value; if (!pw) return;
    $('admSave').disabled = true; $('admErr').textContent = '';
    state.admin = pw;
    try { await api('/admin', { method: 'POST' }); ss.set(ADMIN_KEY, pw); openAdmin(); }
    catch (err) { state.admin = null; $('admErr').textContent = err.message; }
    finally { $('admSave').disabled = false; }
  });

  // ---------- 시작 ----------
  async function start() {
    if (state.token) {
      try { state.me = await api('/me'); }
      catch (e) { if (e.status === 401) { state.token = null; ls.set(TOKEN_KEY, null); } }
    }
    $('status').hidden = true;
    renderMe();
    route();
    // 새 글·댓글 자동 반영 (10초마다)
    setInterval(() => {
      if (document.hidden) return;
      if (state.view === 'board') loadPosts();
      else if (state.view === 'detail' && state.detail && state.detail.post && !$('cIn').value) loadDetail(state.detail.post.id);
    }, 10000);
  }
  start();
})();
