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
  const avatar = (nick, sm) => `<span class="av${sm ? ' sm' : ''}" style="--c:${colorOf(nick)}" aria-hidden="true">${esc([...String(nick || '?')][0])}</span>`;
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

  const state = { token: ls.get(TOKEN_KEY), me: null, admin: ss.get(ADMIN_KEY), posts: [], detail: null, view: '', delArm: null };

  async function api(path, opts = {}) {
    const headers = { 'content-type': 'application/json' };
    if (state.token) headers['x-token'] = state.token;
    if (state.admin) headers['x-admin-password'] = state.admin;
    const res = await fetch('/api' + path, { ...opts, headers, cache: 'no-store' });
    let data = {};
    try { data = await res.json(); } catch {}
    if (!res.ok) { const e = new Error(data.error || '문제가 생겼어요. 다시 시도해 주세요.'); e.status = res.status; throw e; }
    return data;
  }

  const views = ['gate', 'board', 'ask', 'detail', 'admin'];
  function show(v) { state.view = v; for (const s of views) $(s).hidden = s !== v; window.scrollTo(0, 0); }

  function renderMe() {
    $('me').hidden = !state.me;
    $('meNick').textContent = state.me ? state.me.nick : '';
  }

  // ---------- 라우팅 ----------
  async function route() {
    const h = location.hash.replace(/^#\/?/, '');
    if (h === 'admin') { openAdmin(); return; }
    if (!state.me) { openGate(false); return; }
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
    const rows = state.posts.filter((p) => !term || (p.title + ' ' + p.body + ' ' + p.nick).toLowerCase().includes(term));
    $('list').innerHTML = rows.map((p) => {
      const likes = Array.isArray(p.likedBy) ? p.likedBy.length : 0;
      return `<button class="item" type="button" data-id="${esc(p.id)}" style="--c:${colorOf(p.nick)}">${avatar(p.nick)}<span class="grow"><h3>${esc(p.title)}</h3><span class="meta"><span>${esc(p.nick)}</span><span>· ${esc(ago(p.at))}</span><span class="chip cc">💬 ${Number(p.comments) || 0}</span>${likes ? `<span class="chip cl">👍 ${likes}</span>` : ''}</span></span></button>`;
    }).join('');
    $('empty').hidden = rows.length > 0;
    $('empty').innerHTML = state.posts.length ? '<span class="big">🔎</span>검색 결과가 없어요.' : '<span class="big">🌱</span>아직 질문이 없어요. 첫 질문을 올려 보세요!';
  }
  $('list').addEventListener('click', (e) => { const b = e.target.closest('[data-id]'); if (b) go('q/' + b.dataset.id); });
  $('q').addEventListener('input', renderBoard);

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
    $('dMeta').innerHTML = `${avatar(p.nick, true)}<b style="color:var(--ink)">${esc(p.nick)}</b><span>· ${esc(ago(p.at))}</span>`;
    $('dB').innerHTML = linkify(p.body);
    const k = 'p:' + p.id;
    const delP = (p.author === myId || adm) ? `<button class="link del" type="button" data-del="${esc(k)}">${state.delArm === k ? '한 번 더 누르면 삭제' : '질문 삭제'}</button>` : '<span></span>';
    $('dAct').innerHTML = likeBtn(`data-like="${esc(p.id)}"`, pl.includes(myId), pl.length) + delP;
    $('cmH').textContent = `💬 댓글 ${d.comments.length}`;
    $('cms').innerHTML = d.comments.map((c) => {
      const ck = 'c:' + c.postId + ':' + c.id;
      const cl = Array.isArray(c.likedBy) ? c.likedBy : [];
      const del = (c.author === myId || adm) ? `<button class="link del" type="button" data-del="${esc(ck)}">${state.delArm === ck ? '한 번 더 누르면 삭제' : '삭제'}</button>` : '<span></span>';
      return `<div class="cm">${avatar(c.nick, true)}<div class="grow"><div class="meta"><b>${esc(c.nick)}</b><span>· ${esc(ago(c.at))}</span></div><div class="txt">${linkify(c.text)}</div><div class="cm-foot">${likeBtn(`data-like="${esc(c.postId)}" data-cid="${esc(c.id)}"`, cl.includes(myId), cl.length, true)}${del}</div></div></div>`;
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

  // ---------- 닉네임 ----------
  function openGate(rename) {
    $('gateTitle').textContent = rename ? '닉네임 변경' : '궁금해요 게시판';
    $('gateSub').hidden = rename;
    $('nickIn').value = rename && state.me ? state.me.nick : '';
    $('nickErr').textContent = '';
    $('nickCancel').hidden = !rename;
    $('nickSave').textContent = rename ? '저장' : '시작하기';
    show('gate'); setTimeout(() => $('nickIn').focus(), 30);
  }
  $('renameBtn').addEventListener('click', () => openGate(true));
  $('nickCancel').addEventListener('click', route);
  $('nickForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const nick = $('nickIn').value.trim().replace(/\s+/g, ' ');
    if (nick.length < 2) { $('nickErr').textContent = '2글자 이상 적어 주세요.'; return; }
    $('nickSave').disabled = true; $('nickErr').textContent = '';
    try {
      let r;
      if (state.me) { r = await api('/nick', { method: 'POST', body: JSON.stringify({ nick }) }); state.me = { id: r.id, nick: r.nick }; }
      else { r = await api('/register', { method: 'POST', body: JSON.stringify({ nick }) }); state.token = r.token; ls.set(TOKEN_KEY, r.token); state.me = { id: r.id, nick: r.nick }; }
      renderMe(); route();
      if (r.renamed) note(`'${nick}'은(는) 이미 있어서 '${r.nick}'(으)로 정했어요.`);
    } catch (err) { $('nickErr').textContent = err.message; }
    finally { $('nickSave').disabled = false; }
  });

  // ---------- 관리자 ----------
  function openAdmin() {
    show('admin');
    $('admErr').textContent = ''; $('admIn').value = '';
    $('admState').textContent = state.admin ? '관리자 모드예요. 모든 질문과 댓글을 지울 수 있어요.' : '관리자 비밀번호를 넣으면 모든 질문과 댓글을 지울 수 있어요.';
    $('admOut').hidden = !state.admin; $('admIn').hidden = !!state.admin; $('admSave').hidden = !!state.admin;
  }
  $('admBack').addEventListener('click', () => go(''));
  $('admOut').addEventListener('click', () => { state.admin = null; ss.set(ADMIN_KEY, null); openAdmin(); });
  $('admForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pw = $('admIn').value; if (!pw) return;
    $('admSave').disabled = true; $('admErr').textContent = '';
    state.admin = pw;
    try { await api('/admin', { method: 'POST' }); ss.set(ADMIN_KEY, pw); go(''); }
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
