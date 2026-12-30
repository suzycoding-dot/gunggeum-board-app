// 궁금해요 게시판 API — Netlify Functions + Netlify Blobs
import { getStore, listStores } from "@netlify/blobs";
import { purgeCache } from "@netlify/cache";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const config = { path: "/api/*" };

const store = () => getStore({ name: "board", consistency: "strong" });
const imgStore = () => getStore({ name: "board-images", consistency: "strong" });
const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });
const fail = (msg, status = 400) => json({ error: msg }, status);
const sha = (s) => createHash("sha256").update(s).digest("hex");
const newId = () => Date.now().toString(36) + randomBytes(5).toString("hex");
const clean = (s, max) =>
  String(s ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .slice(0, max);

async function body(req) {
  try { return await req.json(); } catch { return {}; }
}

async function me(req, s) {
  const tok = req.headers.get("x-token");
  if (!tok || tok.length < 20 || tok.length > 200) return null;
  const uid = await s.get("tokens/" + sha(tok));
  if (!uid) return null;
  const u = await s.get("users/" + uid, { type: "json" });
  return u ? { id: uid, nick: u.nick, hasPin: !!u.pin, avatar: avatarOf(uid, u) } : null;
}

function isAdmin(req) {
  const want = process.env.ADMIN_PASSWORD || "";
  const got = req.headers.get("x-admin-password") || "";
  if (!want || !got) return false;
  const a = Buffer.from(sha(want)), b = Buffer.from(sha(got));
  return timingSafeEqual(a, b);
}

// 사용자별 1분에 limit 번까지
async function rateOk(s, key, limit) {
  const now = Date.now();
  const k = "rl/" + key;
  const arr = ((await s.get(k, { type: "json" })) || []).filter((t) => now - t < 60000);
  if (arr.length >= limit) return false;
  arr.push(now);
  await s.setJSON(k, arr);
  return true;
}

// 마지막 활동(새 글·댓글)이 어느 질문에서 있었는지 기록 — 앱 알림을 누르면 그 질문으로 가요
async function touch(s, postId, kind) {
  await s.setJSON("meta/latest", { at: Date.now(), postId: postId || "", kind: kind || "" });
}

// 프로필 이미지 1~12번. 고르지 않은 사람은 계정 id로 하나가 정해져요.
const AVATARS = 12;
const defaultAvatar = (uid) => (parseInt(sha("av:" + uid).slice(0, 8), 16) % AVATARS) + 1;
const avatarOf = (uid, u) => (u && Number.isInteger(u.avatar) && u.avatar >= 1 && u.avatar <= AVATARS ? u.avatar : defaultAvatar(uid));
async function avatarMap(s, ids) {
  const out = {};
  await Promise.all([...new Set(ids.filter(Boolean))].map(async (id) => {
    const u = await s.get("users/" + id, { type: "json" });
    out[id] = { av: avatarOf(id, u), nick: u && u.nick };
  }));
  return out;
}
const validPin = (p) => /^[0-9]{4}$/.test(String(p || ""));
const pinHash = (uid, pin) => sha("pin:" + uid + ":" + pin);

// ---- 사진 ----
// 화면에서 줄인 사진(base64)을 받아 따로 저장하고, 글·댓글에는 사진 id만 적어요.
const IMG_MAX_BYTES = 1_000_000;          // 사진 한 장 최대 1MB (화면에서 보통 200~400KB로 줄여서 보내요)
const IMG_LIMIT = { post: 4, comment: 2 };
const validId = (x) => /^[a-z0-9]{1,60}$/i.test(String(x || ""));
function imageType(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf.length > 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}
// 받은 사진을 검사해요. 잘못된 게 있으면 아무것도 저장하지 않고 오류를 돌려줘요.
function parseImages(list, kind) {
  if (list == null) return { bufs: [] };
  if (!Array.isArray(list)) return { error: "사진 형식이 잘못됐어요." };
  if (list.length > IMG_LIMIT[kind]) return { error: `사진은 ${IMG_LIMIT[kind]}장까지 올릴 수 있어요.` };
  const bufs = [];
  for (const item of list) {
    const b64 = String(item || "").replace(/^data:[^,]*,/, "");
    if (!b64 || b64.length > IMG_MAX_BYTES * 1.4) return { error: "사진이 너무 커요. 다른 사진으로 해 주세요." };
    const buf = Buffer.from(b64, "base64");
    const type = imageType(buf);
    if (!type || buf.length > IMG_MAX_BYTES) return { error: "올릴 수 없는 사진이에요. 다른 사진으로 해 주세요." };
    bufs.push({ buf, type });
  }
  return { bufs };
}
async function saveImages(bufs, uid) {
  const st = imgStore(), ids = [];
  for (const { buf, type } of bufs) {
    const id = newId();
    await st.set("img/" + id, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), { metadata: { type, author: uid, at: Date.now() } });
    ids.push(id);
  }
  return ids;
}
// 글·댓글을 지울 때 그 사진도 지우고, CDN에 남은 사본도 비워요.
async function dropImages(ids) {
  const list = (Array.isArray(ids) ? ids : []).filter(validId);
  if (!list.length) return;
  const st = imgStore();
  await Promise.all(list.map((id) => st.delete("img/" + id)));
  try { await purgeCache({ tags: list.map((id) => "img-" + id) }); } catch (e) { console.error("purge failed", e && e.message); }
}

// ---- 즐겨찾기 ⭐ / 읽은 사람 👀 ----
// 글 내용과 따로 저장해요: favs/<사용자>/<글>, views/<글>/<사용자>
// 읽은 사람은 한 사람당 한 번만 세고, 글쓴이 본인은 세지 않아요.
const validPostId = (x) => /^[a-z0-9_-]{1,60}$/i.test(String(x || ""));
async function favSet(s, uid) {
  if (!uid) return new Set();
  const { blobs } = await s.list({ prefix: "favs/" + uid + "/" });
  return new Set(blobs.map((b) => b.key.split("/")[2]));
}
// 글을 지울 때 그 글의 읽음 기록과 즐겨찾기도 지워요.
async function dropMarks(s, pid) {
  const [{ blobs: vs }, { blobs: fs }] = await Promise.all([s.list({ prefix: "views/" + pid + "/" }), s.list({ prefix: "favs/" })]);
  await Promise.all([...vs, ...fs.filter((b) => b.key.split("/")[2] === pid)].map((b) => s.delete(b.key)));
}

async function issueToken(s, uid) {
  const token = randomBytes(24).toString("hex");
  await s.set("tokens/" + sha(token), uid);
  return token;
}

// 같은 닉네임을 쓰는 모든 사용자 (예전 계정·삭제 후 남은 계정까지 빠짐없이 찾기)
async function usersByNick(s, nick) {
  const want = String(nick).toLowerCase();
  const { blobs } = await s.list({ prefix: "users/" });
  const out = [];
  for (const b of blobs) {
    const u = await s.get(b.key, { type: "json" });
    if (u && String(u.nick).toLowerCase() === want) out.push({ id: b.key.slice(6), ...u });
  }
  return out;
}

function validNick(n) {
  return n.length >= 2 && n.length <= 16 && !/[\n<>]/.test(n);
}

async function claimNick(s, nick, uid) {
  const key = "nicks/" + sha(nick.toLowerCase());
  const owner = await s.get(key);
  if (owner && owner !== uid) return false;
  if (!owner && (await usersByNick(s, nick)).some((u) => u.id !== uid)) return false;
  await s.set(key, uid);
  return true;
}

// 같은 닉네임이 있으면 뒤에 숫자를 붙여요: 호랑이 → 호랑이2 → 호랑이3 …
async function claimNickAuto(s, nick, uid) {
  if (await claimNick(s, nick, uid)) return nick;
  for (let n = 2; n < 1000; n++) {
    const tail = String(n);
    const cand = nick.slice(0, 16 - tail.length) + tail;
    if (await claimNick(s, cand, uid)) return cand;
  }
  return null;
}


// ---- 예전 형식(post/<id>, users, index) 글을 새 형식으로 한 번 옮기기 ----
// 원본은 지우지 않아요. 이미 옮긴 항목은 다시 덮어쓰지 않아요.
async function migrateLegacy(s) {
  if (await s.get("meta/migrated-v1")) return;
  const legacyUsers = (await s.get("users", { type: "json" }))?.byId || {};
  const nickOf = (id) => legacyUsers[id]?.nickname || "익명";
  for (const [id, u] of Object.entries(legacyUsers)) {
    if (!u || !u.nickname) continue;
    if (!(await s.get("users/" + id))) await s.setJSON("users/" + id, { nick: u.nickname, at: u.createdAt || Date.now() });
    if (u.tokenHash && !(await s.get("tokens/" + u.tokenHash))) await s.set("tokens/" + u.tokenHash, id);
    const nk = "nicks/" + sha(String(u.nickname).toLowerCase());
    if (!(await s.get(nk))) await s.set(nk, id);
  }
  let latest = (await s.get("meta/latest", { type: "json" }))?.at || 0;
  const { blobs } = await s.list({ prefix: "post/" });
  for (const b of blobs) {
    const p = await s.get(b.key, { type: "json" });
    if (!p || !p.id) continue;
    if (!(await s.get("posts/" + p.id))) {
      await s.setJSON("posts/" + p.id, {
        id: p.id, title: String(p.title || "(제목 없음)").slice(0, 100), body: String(p.body || "").slice(0, 4000),
        author: p.authorId || "", nick: nickOf(p.authorId), at: p.createdAt || 0,
      });
    }
    latest = Math.max(latest, p.createdAt || 0);
    for (const c of p.comments || []) {
      if (!c || !c.id) continue;
      const ck = "comments/" + p.id + "/" + c.id;
      if (!(await s.get(ck))) {
        await s.setJSON(ck, { id: c.id, postId: p.id, text: String(c.body || "").slice(0, 2000), author: c.authorId || "", nick: nickOf(c.authorId), at: c.createdAt || 0 });
      }
      latest = Math.max(latest, c.createdAt || 0);
    }
  }
  if (latest) await s.setJSON("meta/latest", { at: latest });
  await s.setJSON("meta/migrated-v1", { at: Date.now(), posts: blobs.length });
}

// 사용자 삭제: 닉네임을 풀어 주고 로그인 정보를 지워요. withPosts면 글·댓글도 지워요.
async function deleteUser(s, uid, doc, withPosts) {
  const nk = "nicks/" + sha(String(doc.nick).toLowerCase());
  if ((await s.get(nk)) === uid) await s.delete(nk);
  const { blobs: tks } = await s.list({ prefix: "tokens/" });
  for (const t of tks) if ((await s.get(t.key)) === uid) await s.delete(t.key);
  if (withPosts) {
    const { blobs: ps } = await s.list({ prefix: "posts/" });
    for (const b of ps) {
      const p = await s.get(b.key, { type: "json" });
      if (p && p.author === uid) {
        const { blobs: cs } = await s.list({ prefix: "comments/" + p.id + "/" });
        for (const c of cs) { const cd = await s.get(c.key, { type: "json" }); if (cd) await dropImages(cd.images); await s.delete(c.key); }
        await dropImages(p.images);
        await s.delete(b.key);
        await dropMarks(s, p.id);
      }
    }
    const { blobs: cs } = await s.list({ prefix: "comments/" });
    for (const b of cs) { const c = await s.get(b.key, { type: "json" }); if (c && c.author === uid) { await dropImages(c.images); await s.delete(b.key); } }
  }
  const { blobs: favs } = await s.list({ prefix: "favs/" + uid + "/" });
  await Promise.all(favs.map((b) => s.delete(b.key)));
  await s.delete("users/" + uid);
  // 같은 닉네임을 쓰는 다른 사용자가 남아 있으면 그 사람이 이 닉네임으로 로그인할 수 있게 넘겨줘요
  if (!(await s.get(nk))) {
    const { blobs: us } = await s.list({ prefix: "users/" });
    for (const b2 of us) {
      const o = await s.get(b2.key, { type: "json" });
      if (o && String(o.nick).toLowerCase() === String(doc.nick).toLowerCase()) { await s.set(nk, b2.key.slice(6)); break; }
    }
  }
}

export default async (req) => {
  const s = store();
  const url = new URL(req.url);
  const parts = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const m = req.method;

  try {
    // ---- 사진 보기 ----
    if (m === "GET" && parts[0] === "img" && parts.length === 2) {
      if (!validId(parts[1])) return fail("없는 사진이에요.", 404);
      const e = await imgStore().getWithMetadata("img/" + parts[1], { type: "arrayBuffer" });
      if (!e || !e.data) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
      const type = ["image/jpeg", "image/png", "image/webp"].includes(e.metadata && e.metadata.type) ? e.metadata.type : "image/jpeg";
      return new Response(e.data, {
        status: 200,
        headers: {
          "content-type": type,
          "cache-control": "public, max-age=86400",
          "netlify-cdn-cache-control": "public, durable, max-age=2592000",
          "netlify-cache-tag": "img-" + parts[1],
          "x-content-type-options": "nosniff",
          "content-security-policy": "default-src 'none'",
        },
      });
    }

    await migrateLegacy(s);

    // ---- 앱 배지용: 최신 활동 시각 ----
    if (m === "GET" && parts[0] === "latest") {
      const meta = await s.get("meta/latest", { type: "json" });
      const { blobs: p } = await s.list({ prefix: "posts/" });
      const { blobs: c } = await s.list({ prefix: "comments/" });
      return json({ latest: meta?.at || 0, count: p.length + c.length, postId: meta?.postId || "", kind: meta?.kind || "" }, 200, { "access-control-allow-origin": "*" });
    }

    // ---- 가입 / 내 정보 / 닉네임 변경 ----
    // 닉네임 + PIN 4자리로 들어오기:
    //  - 없는 닉네임이면 새로 만들어요
    //  - 있는 닉네임이고 PIN이 맞으면 그 계정으로 들어와요
    //  - mode:"new" 이면 뒤에 숫자를 붙여 새로 만들어요
    if (m === "POST" && parts[0] === "register") {
      const ip = req.headers.get("x-nf-client-connection-ip") || "x";
      if (!(await rateOk(s, "reg-" + sha(ip), 10))) return fail("잠시 후 다시 시도해 주세요.", 429);
      const b = await body(req);
      const nick = clean(b.nick, 16).replace(/\s+/g, " ");
      const pin = String(b.pin || "");
      if (!validNick(nick)) return fail("닉네임은 2~16자로 적어 주세요.");
      if (!validPin(pin)) return fail("PIN은 숫자 4자리로 적어 주세요.");
      const same = b.mode === "new" ? [] : await usersByNick(s, nick);
      if (same.length) {
        const key = "login-" + sha(nick.toLowerCase());
        if (!(await rateOk(s, key, 6))) return fail("PIN을 너무 많이 틀렸어요. 1분 뒤에 다시 해 주세요.", 429);
        const hit = same.find((u) => u.pin && u.pin === pinHash(u.id, pin));
        if (hit) {
          await s.set("nicks/" + sha(nick.toLowerCase()), hit.id); // 이 닉네임 = 이 계정으로 다시 고정
          const token = await issueToken(s, hit.id);
          return json({ token, id: hit.id, nick: hit.nick, login: true });
        }
        let suggest = null;
        for (let n = 2; n < 1000 && !suggest; n++) {
          const t = String(n), cand = nick.slice(0, 16 - t.length) + t;
          if (!(await s.get("nicks/" + sha(cand.toLowerCase()))) && !(await usersByNick(s, cand)).length) suggest = cand;
        }
        const anyPin = same.some((u) => u.pin);
        return json({ error: anyPin ? "이미 있는 닉네임이에요. 내 닉네임이면 PIN을 다시 확인해 주세요." : "이미 있는 닉네임인데 PIN이 정해져 있지 않아요. 관리자에게 PIN을 정해 달라고 하세요.", suggest }, 409);
      }
      const uid = newId();
      const got = await claimNickAuto(s, nick, uid);
      if (!got) return fail("닉네임을 정하지 못했어요. 다른 닉네임으로 해 주세요.", 409);
      await s.setJSON("users/" + uid, { nick: got, at: Date.now(), pin: pinHash(uid, pin) });
      const token = await issueToken(s, uid);
      return json({ token, id: uid, nick: got, renamed: got !== nick });
    }
    if (m === "GET" && parts[0] === "me") {
      const u = await me(req, s);
      return u ? json(u) : fail("로그인 정보가 없어요.", 401);
    }
    if (m === "POST" && parts[0] === "nick") {
      const u = await me(req, s);
      if (!u) return fail("로그인 정보가 없어요.", 401);
      if (!(await rateOk(s, "nick-" + u.id, 5))) return fail("잠시 후 다시 시도해 주세요.", 429);
      const nick = clean((await body(req)).nick, 16).replace(/\s+/g, " ");
      if (!validNick(nick)) return fail("닉네임은 2~16자로 적어 주세요.");
      let finalNick = nick;
      if (nick.toLowerCase() !== u.nick.toLowerCase()) {
        finalNick = await claimNickAuto(s, nick, u.id);
        if (!finalNick) return fail("닉네임을 정하지 못했어요. 다른 닉네임으로 해 주세요.", 409);
        if (finalNick.toLowerCase() !== u.nick.toLowerCase()) {
          const oldKey = "nicks/" + sha(u.nick.toLowerCase());
          if ((await s.get(oldKey)) === u.id) await s.delete(oldKey);
        }
      }
      const doc = (await s.get("users/" + u.id, { type: "json" })) || {};
      await s.setJSON("users/" + u.id, { ...doc, nick: finalNick });
      return json({ id: u.id, nick: finalNick, hasPin: !!doc.pin, renamed: finalNick !== nick });
    }
    // 내 계정 삭제 (본인)
    if (m === "DELETE" && parts[0] === "me") {
      const u = await me(req, s);
      if (!u) return fail("로그인 정보가 없어요.", 401);
      const doc = (await s.get("users/" + u.id, { type: "json" })) || { nick: u.nick };
      await deleteUser(s, u.id, doc, url.searchParams.get("posts") === "1");
      return json({ ok: true });
    }
    // 내 프로필 이미지 고르기
    if (m === "POST" && parts[0] === "avatar") {
      const u = await me(req, s);
      if (!u) return fail("로그인 정보가 없어요.", 401);
      const n = Number((await body(req)).avatar);
      if (!Number.isInteger(n) || n < 1 || n > AVATARS) return fail("잘못된 이미지예요.");
      const doc = (await s.get("users/" + u.id, { type: "json" })) || { nick: u.nick };
      await s.setJSON("users/" + u.id, { ...doc, avatar: n });
      return json({ ok: true, avatar: n });
    }
    // 내 PIN 정하기/바꾸기
    if (m === "POST" && parts[0] === "pin") {
      const u = await me(req, s);
      if (!u) return fail("로그인 정보가 없어요.", 401);
      const pin = String((await body(req)).pin || "");
      if (!validPin(pin)) return fail("PIN은 숫자 4자리로 적어 주세요.");
      const doc = (await s.get("users/" + u.id, { type: "json" })) || { nick: u.nick };
      await s.setJSON("users/" + u.id, { ...doc, pin: pinHash(u.id, pin) });
      return json({ ok: true });
    }

    // ---- 관리자 확인 ----
    if (m === "POST" && parts[0] === "admin" && parts.length === 1) {
      if (!process.env.ADMIN_PASSWORD) return fail("관리자 비밀번호가 아직 설정되지 않았어요.", 503);
      const ip = req.headers.get("x-nf-client-connection-ip") || "x";
      if (!(await rateOk(s, "adm-" + sha(ip), 5))) return fail("잠시 후 다시 시도해 주세요.", 429);
      return isAdmin(req) ? json({ ok: true }) : fail("비밀번호가 맞지 않아요.", 403);
    }

    // ---- (관리자 전용) 저장 공간 점검: 예전 글 찾기 ----
    if (m === "GET" && parts[0] === "admin" && parts[1] === "stores") {
      if (!isAdmin(req)) return fail("관리자만 볼 수 있어요.", 403);
      const { stores } = await listStores();
      const out = [];
      for (const name of stores) {
        const st = getStore({ name, consistency: "strong" });
        const { blobs } = await st.list();
        const samples = {};
        for (const b of blobs) {
          const pre = b.key.split("/")[0];
          if (samples[pre] || Object.keys(samples).length > 15) continue;
          const v = await st.get(b.key);
          samples[pre] = { key: b.key, value: String(v ?? "").slice(0, 400) };
        }
        out.push({ name, count: blobs.length, keys: blobs.slice(0, 60).map((b) => b.key), samples });
      }
      return json(out);
    }

    // ---- (관리자) 사용자 목록 / 삭제 / PIN 정하기 ----
    if (parts[0] === "admin" && parts[1] === "users") {
      if (!isAdmin(req)) return fail("관리자만 할 수 있어요.", 403);
      if (m === "GET" && parts.length === 2) {
        const { blobs } = await s.list({ prefix: "users/" });
        const users = [];
        for (const b of blobs) { const u = await s.get(b.key, { type: "json" }); if (u) users.push({ id: b.key.slice(6), nick: u.nick, at: u.at || 0, hasPin: !!u.pin, av: avatarOf(b.key.slice(6), u) }); }
        const counts = {};
        for (const pre of ["posts/", "comments/"]) {
          const { blobs: bs } = await s.list({ prefix: pre });
          for (const b of bs) { const d = await s.get(b.key, { type: "json" }); if (d && d.author) counts[d.author] = (counts[d.author] || 0) + 1; }
        }
        users.forEach((u) => { u.writes = counts[u.id] || 0; });
        users.sort((a, b) => a.nick.localeCompare(b.nick, "ko"));
        return json(users);
      }
      const uid = String(parts[2] || "");
      if (!/^[a-z0-9]+$/i.test(uid)) return fail("잘못된 요청이에요.");
      const doc = await s.get("users/" + uid, { type: "json" });
      if (!doc) return fail("없는 사용자예요.", 404);
      if (m === "POST" && parts[3] === "pin") {
        const pin = String((await body(req)).pin || "");
        if (!validPin(pin)) return fail("PIN은 숫자 4자리로 적어 주세요.");
        await s.setJSON("users/" + uid, { ...doc, pin: pinHash(uid, pin) });
        return json({ ok: true });
      }
      if (m === "DELETE" && parts.length === 3) {
        await deleteUser(s, uid, doc, url.searchParams.get("posts") === "1");
        return json({ ok: true });
      }
      return fail("없는 주소예요.", 404);
    }

    // ---- 질문 목록 ----
    if (m === "GET" && parts[0] === "posts" && parts.length === 1) {
      const [{ blobs }, { blobs: cs }, { blobs: vs }, favs] = await Promise.all([
        s.list({ prefix: "posts/" }), s.list({ prefix: "comments/" }), s.list({ prefix: "views/" }),
        me(req, s).then((u) => favSet(s, u && u.id)),
      ]);
      const tally = (bs) => { const o = {}; for (const b of bs) { const pid = b.key.split("/")[1]; o[pid] = (o[pid] || 0) + 1; } return o; };
      const counts = tally(cs), views = tally(vs);
      const posts = (await Promise.all(blobs.map((b) => s.get(b.key, { type: "json" })))).filter(Boolean);
      posts.sort((a, b) => b.at - a.at);
      const am = await avatarMap(s, posts.map((p) => p.author));
      return json(posts.map((p) => ({ ...p, nick: (am[p.author] && am[p.author].nick) || p.nick, av: am[p.author] ? am[p.author].av : 1, comments: counts[p.id] || 0, views: views[p.id] || 0, fav: favs.has(p.id) })));
    }

    // ---- 질문 하나 + 댓글 ----
    if (m === "GET" && parts[0] === "posts" && parts.length === 2) {
      const p = await s.get("posts/" + parts[1], { type: "json" });
      if (!p) return fail("삭제되었거나 없는 질문이에요.", 404);
      const { blobs } = await s.list({ prefix: "comments/" + p.id + "/" });
      const comments = (await Promise.all(blobs.map((b) => s.get(b.key, { type: "json" })))).filter(Boolean);
      comments.sort((a, b) => a.at - b.at);
      const am = await avatarMap(s, [p.author, ...comments.map((c) => c.author)]);
      const fix = (x) => ({ ...x, nick: (am[x.author] && am[x.author].nick) || x.nick, av: am[x.author] ? am[x.author].av : 1 });
      const [u, { blobs: vs }] = await Promise.all([me(req, s), s.list({ prefix: "views/" + p.id + "/" })]);
      let views = vs.length, fav = false;
      if (u) {
        const vk = "views/" + p.id + "/" + u.id;
        if (u.id !== p.author && !vs.some((b) => b.key === vk)) { await s.set(vk, String(Date.now())); views++; }
        fav = !!(await s.get("favs/" + u.id + "/" + p.id));
      }
      return json({ post: { ...fix(p), views, fav }, comments: comments.map(fix) });
    }

    // ---- 질문 올리기 ----
    if (m === "POST" && parts[0] === "posts" && parts.length === 1) {
      const u = await me(req, s);
      if (!u) return fail("닉네임을 먼저 정해 주세요.", 401);
      if (!(await rateOk(s, "w-" + u.id, 10))) return fail("너무 빨리 올리고 있어요. 1분 뒤에 다시 해 주세요.", 429);
      const b = await body(req);
      const title = clean(b.title, 100).replace(/\n/g, " ");
      const text = clean(b.body, 4000);
      if (!title) return fail("제목을 적어 주세요.");
      const imgs = parseImages(b.images, "post");
      if (imgs.error) return fail(imgs.error);
      const p = { id: newId(), title, body: text, author: u.id, nick: u.nick, at: Date.now() };
      if (imgs.bufs.length) p.images = await saveImages(imgs.bufs, u.id);
      await s.setJSON("posts/" + p.id, p);
      await touch(s, p.id, "post");
      return json(p, 201);
    }

    // ---- 댓글 달기 ----
    if (m === "POST" && parts[0] === "posts" && parts[2] === "comments") {
      const u = await me(req, s);
      if (!u) return fail("닉네임을 먼저 정해 주세요.", 401);
      if (!(await rateOk(s, "w-" + u.id, 10))) return fail("너무 빨리 올리고 있어요. 1분 뒤에 다시 해 주세요.", 429);
      const p = await s.get("posts/" + parts[1], { type: "json" });
      if (!p) return fail("삭제되었거나 없는 질문이에요.", 404);
      const cb = await body(req);
      const text = clean(cb.text, 2000);
      const imgs = parseImages(cb.images, "comment");
      if (imgs.error) return fail(imgs.error);
      if (!text && !imgs.bufs.length) return fail("댓글 내용을 적어 주세요.");
      const c = { id: newId(), postId: p.id, text, author: u.id, nick: u.nick, at: Date.now() };
      if (imgs.bufs.length) c.images = await saveImages(imgs.bufs, u.id);
      await s.setJSON("comments/" + p.id + "/" + c.id, c);
      await touch(s, p.id, "comment");
      return json(c, 201);
    }

    // ---- 좋아요 👍 (누르면 켜고, 다시 누르면 꺼요) ----
    if (m === "POST" && parts[0] === "like") {
      const u = await me(req, s);
      if (!u) return fail("닉네임을 먼저 정해 주세요.", 401);
      if (!(await rateOk(s, "like-" + u.id, 40))) return fail("잠시 후 다시 눌러 주세요.", 429);
      const b = await body(req);
      const pid = String(b.postId || "").slice(0, 60);
      const cid = b.commentId ? String(b.commentId).slice(0, 60) : "";
      if (!/^[a-z0-9]+$/i.test(pid) || (cid && !/^[a-z0-9]+$/i.test(cid))) return fail("잘못된 요청이에요.");
      const key = cid ? "comments/" + pid + "/" + cid : "posts/" + pid;
      const doc = await s.get(key, { type: "json" });
      if (!doc) return fail("삭제되었거나 없는 글이에요.", 404);
      const set = new Set(Array.isArray(doc.likedBy) ? doc.likedBy : []);
      if (set.has(u.id)) set.delete(u.id); else set.add(u.id);
      doc.likedBy = [...set];
      await s.setJSON(key, doc);
      return json({ likes: doc.likedBy.length, liked: set.has(u.id) });
    }

    // ---- 즐겨찾기 ⭐ (내 계정에만 저장돼요) ----
    if (m === "POST" && parts[0] === "fav") {
      const u = await me(req, s);
      if (!u) return fail("닉네임을 먼저 정해 주세요.", 401);
      if (!(await rateOk(s, "fav-" + u.id, 40))) return fail("잠시 후 다시 눌러 주세요.", 429);
      const b = await body(req);
      if (!validPostId(b.postId)) return fail("잘못된 요청이에요.");
      const key = "favs/" + u.id + "/" + b.postId;
      if (b.on) {
        if (!(await s.get("posts/" + b.postId))) return fail("삭제되었거나 없는 글이에요.", 404);
        await s.set(key, String(Date.now()));
      } else await s.delete(key);
      return json({ fav: !!b.on });
    }

    // ---- 질문 삭제 (댓글도 함께) ----
    if (m === "DELETE" && parts[0] === "posts" && parts.length === 2) {
      const p = await s.get("posts/" + parts[1], { type: "json" });
      if (!p) return json({ ok: true });
      const u = await me(req, s);
      if (!(isAdmin(req) || (u && u.id === p.author))) return fail("지울 권한이 없어요.", 403);
      const { blobs } = await s.list({ prefix: "comments/" + p.id + "/" });
      const cdocs = (await Promise.all(blobs.map((b) => s.get(b.key, { type: "json" })))).filter(Boolean);
      await Promise.all(blobs.map((b) => s.delete(b.key)));
      await s.delete("posts/" + p.id);
      await dropMarks(s, p.id);
      await dropImages([...(p.images || []), ...cdocs.flatMap((c) => c.images || [])]);
      return json({ ok: true });
    }

    // ---- 댓글 삭제 ----
    if (m === "DELETE" && parts[0] === "comments" && parts.length === 3) {
      const key = "comments/" + parts[1] + "/" + parts[2];
      const c = await s.get(key, { type: "json" });
      if (!c) return json({ ok: true });
      const u = await me(req, s);
      if (!(isAdmin(req) || (u && u.id === c.author))) return fail("지울 권한이 없어요.", 403);
      await s.delete(key);
      await dropImages(c.images);
      return json({ ok: true });
    }

    return fail("없는 주소예요.", 404);
  } catch (e) {
    console.error("api error", e && e.message);
    return fail("잠시 문제가 생겼어요. 다시 시도해 주세요.", 500);
  }
};
