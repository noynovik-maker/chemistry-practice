// Cloudflare Worker – שרת מתווך לד"ר אטום / גלי-בוט / בדיקת בגרות / דפנה ים (פיילוט)
// ─ המפתח נשמר כ-Secret בשם ANTHROPIC_API_KEY (לא בקוד!)
// ─ קודי כיתה מורשים: משתנה סביבה CLASS_CODES, מופרדים בפסיק (למשל: KIMIA10A,KIMIA11B)
// ─ מכסות (דורש KV בשם LIMITS): לכל תלמיד ביום, ולכל כיתה ביום
// ─ ניתוח ציור (purpose: 'drawing'): תמונה אחת בכל פנייה, מוקטנת בטלפון, לא נשמרת בשרת. מכסה נפרדת לתלמיד ביום.
// ─ דפנה ים: REVIEWER_CODES (קודי סוקרים), ADMIN_CODE (קוד מורה לעמוד התיקונים),
//   GITHUB_TOKEN (Secret, לא חובה) – כל תיקון נשמר גם כקובץ במאגר הפרטי FEEDBACK_REPO, ומשם הוא מתוקן אוטומטית
const ALLOWED_ORIGINS = ['https://noynovik-maker.github.io'];
const MODEL_CHAT  = 'claude-haiku-5-5';    // ד"ר אטום וגלי-בוט – זול ומהיר
const MODEL_GRADE = 'claude-sonnet-5-5';   // בדיקת שאלות פתוחות ודפנה ים – מדויק יותר
const MAX_TOKENS = 1500;
const DAILY_PER_STUDENT = 25;
const DAILY_PER_CLASS = 600;
const DAILY_DRAWINGS_PER_STUDENT = 10;   // ניתוחי ציור לתלמיד ביום (בנוסף, נספרים גם במכסה הרגילה)
const MAX_IMAGE_B64 = 1600000;           // כ־1.2MB – הטלפון שולח בדרך כלל פחות מ־400KB
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const DEFAULT_FEEDBACK_REPO = 'noynovik-maker/chemistry-feedback';

function cors(origin){
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400'
  };
}
function json(o, s, origin){ return new Response(JSON.stringify(o), { status: s, headers: { ...cors(origin), 'Content-Type': 'application/json' } }); }
const err = (msg, s, origin) => json({ error: { message: msg } }, s, origin);
const list = v => String(v || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean);

async function bump(env, key, limit){
  const n = parseInt(await env.LIMITS.get(key) || '0', 10);
  if (n >= limit) return false;
  await env.LIMITS.put(key, String(n + 1), { expirationTtl: 90000 });
  return true;
}

// ── GitHub (מאגר התיקונים הפרטי) ──
function b64(s){ const u = new TextEncoder().encode(s); let bin = ''; for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(bin); }
function gh(env, path, init = {}){
  const repo = env.FEEDBACK_REPO || DEFAULT_FEEDBACK_REPO;
  return fetch(`https://api.github.com/repos/${repo}/contents/${path}`, { ...init, headers: { 'Authorization': 'Bearer ' + String(env.GITHUB_TOKEN).trim(), 'User-Agent': 'chem-proxy', 'Accept': 'application/vnd.github+json', ...(init.headers || {}) } });
}
// status.json במאגר הפרטי – שם נרשם מה תוקן בכל פריט (מתעדכן אחרי כל סבב תיקון)
async function ghStatus(env){
  if (!env.GITHUB_TOKEN) return {};
  const cached = await env.LIMITS.get('cache:status');
  if (cached) { try { return JSON.parse(cached); } catch {} }
  let st = {};
  try { const r = await gh(env, 'status.json', { headers: { 'Accept': 'application/vnd.github.raw+json' } }); if (r.ok) st = await r.json(); } catch {}
  await env.LIMITS.put('cache:status', JSON.stringify(st), { expirationTtl: 120 });
  return st;
}
async function allItems(env){
  const out = []; let cursor;
  do { const l = await env.LIMITS.list({ prefix: 'fb:', cursor }); for (const k of l.keys) { const v = await env.LIMITS.get(k.name); if (v) { try { out.push(JSON.parse(v)); } catch {} } } cursor = l.list_complete ? null : l.cursor; } while (cursor);
  const st = await ghStatus(env);
  for (const it of out) { const s = st[it.id]; if (s) { if (s.status) it.status = s.status; if (s.fix) it.fix = s.fix; if (s.lesson) it.lesson = s.lesson; if (s.date) it.fixedAt = s.date; } }
  return out.sort((a, b) => b.ts - a.ts);
}

async function feedback(body, env, origin){
  const a = body.action;
  if (!env.LIMITS) return err('חסר KV בשם LIMITS', 500, origin);
  const reviewers = list(env.REVIEWER_CODES);
  const rcode = String(body.reviewerCode || '').trim().toUpperCase();
  const isAdmin = env.ADMIN_CODE && String(body.adminCode || '').trim() === String(env.ADMIN_CODE).trim();

  if (a === 'lessons') {
    const items = await allItems(env);
    return json({ lessons: items.filter(i => i.status === 'fixed' && i.lesson).map(i => i.lesson).reverse() }, 200, origin);
  }
  if (a === 'fb_add') {
    if (!reviewers.includes(rcode)) return err('REVIEWER_CODE', 401, origin);
    const it = body.item || {};
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const rec = { id, ts: Date.now(), reviewer: String(body.reviewerName || rcode).slice(0, 40), code: rcode, status: 'open',
      type: String(it.type || '').slice(0, 40), text: String(it.text || '').slice(0, 2000), ctx: it.ctx || null,
      chat: (Array.isArray(it.chat) ? it.chat : []).slice(-20).map(m => ({ r: m.r === 'assistant' ? 'assistant' : 'user', t: String(m.t || '').slice(0, 4000) })),
      proposal: String(it.proposal || '').slice(0, 6000), lesson: String(it.lesson || '').slice(0, 400) };
    const s = JSON.stringify(rec);
    if (s.length > 60000) return err('התיקון ארוך מדי', 400, origin);
    await env.LIMITS.put('fb:' + id, s);
    let github = false;
    if (env.GITHUB_TOKEN) {
      try { const r = await gh(env, `inbox/${id}.json`, { method: 'PUT', body: JSON.stringify({ message: `תיקון חדש מ${rec.reviewer}: ${rec.type}`, content: b64(JSON.stringify(rec, null, 2)) }) }); github = r.ok; } catch {}
    }
    return json({ ok: true, id, github }, 200, origin);
  }
  if (a === 'fb_mine') {
    if (!reviewers.includes(rcode)) return err('REVIEWER_CODE', 401, origin);
    const items = (await allItems(env)).filter(i => i.code === rcode).slice(0, 50)
      .map(i => ({ id: i.id, ts: i.ts, type: i.type, where: i.ctx && i.ctx.where, q: i.ctx && i.ctx.text ? i.ctx.text.slice(0, 80) : '', status: i.status, fix: i.fix || '' }));
    return json({ items }, 200, origin);
  }
  if (a === 'fb_list') {
    if (!isAdmin) return err('ADMIN_CODE', 401, origin);
    return json({ items: await allItems(env) }, 200, origin);
  }
  if (a === 'fb_update') {
    if (!isAdmin) return err('ADMIN_CODE', 401, origin);
    const k = 'fb:' + String(body.id || ''); const v = await env.LIMITS.get(k);
    if (!v) return err('לא נמצא', 404, origin);
    const rec = JSON.parse(v);
    if (['open', 'doing', 'fixed', 'rejected'].includes(body.status)) rec.status = body.status;
    if (typeof body.lesson === 'string') rec.lesson = body.lesson.slice(0, 400);
    await env.LIMITS.put(k, JSON.stringify(rec));
    return json({ ok: true }, 200, origin);
  }
  return err('unknown action', 400, origin);
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors(origin) });
    if (req.method !== 'POST') return err('Method not allowed', 405, origin);
    if (!ALLOWED_ORIGINS.includes(origin)) return err('Forbidden', 403, origin);

    let body;
    try { body = await req.json(); } catch { return err('bad json', 400, origin); }

    if (body.action) return feedback(body, env, origin);

    // קוד כיתה + כינוי (קוד סוקר מתקבל גם הוא)
    const reviewers = list(env.REVIEWER_CODES);
    const codes = [...list(env.CLASS_CODES), ...reviewers];
    const code = String(body.classCode || '').trim().toUpperCase();
    const student = String(body.student || '').trim().slice(0, 40);
    if (!codes.includes(code)) return err('NO_CLASS_CODE', 401, origin);
    if (!student) return err('NO_STUDENT', 401, origin);
    const isReviewer = reviewers.includes(code);

    // מכסות יומיות
    if (env.LIMITS) {
      const day = new Date().toISOString().slice(0, 10);
      if (!await bump(env, `c:${code}:${day}`, DAILY_PER_CLASS)) return err('הכיתה הגיעה למכסה היומית של שאלות ל-AI. נסו שוב מחר.', 429, origin);
      // הערכה מעצבת וסוקרים לא נספרים במכסה של התלמיד – רק במכסה של הכיתה
      if (!isReviewer && body.purpose !== 'feedback' && !await bump(env, `s:${code}:${student}:${day}`, DAILY_PER_STUDENT)) return err(`הגעת למכסה היומית (${DAILY_PER_STUDENT} שאלות). נסה שוב מחר.`, 429, origin);
      if (!isReviewer && body.purpose === 'drawing' && !await bump(env, `d:${code}:${student}:${day}`, DAILY_DRAWINGS_PER_STUDENT)) return err(`הגעת למכסה היומית של ניתוחי ציור (${DAILY_DRAWINGS_PER_STUDENT}). נסה שוב מחר.`, 429, origin);
    }

    let messages = Array.isArray(body.messages) ? body.messages.slice(-16) : [];
    while (messages.length && messages[0].role !== 'user') messages.shift();   // ה-API דורש שהראשונה תהיה של המשתמש
    if (!messages.length) return err('empty', 400, origin);

    // תמונות: רק בניתוח ציור, רק בהודעה האחרונה, אחת בלבד ובגודל סביר. בהודעות קודמות התמונה מוחלפת בטקסט.
    let images = 0;
    try { for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (!Array.isArray(m.content)) continue;
      const last = i === messages.length - 1;
      m.content = m.content.map(b => {
        if (!b || b.type !== 'image') return b;
        if (!last || body.purpose !== 'drawing') return { type: 'text', text: '[תמונה]' };
        images++;
        const src = b.source || {};
        if (src.type !== 'base64' || !IMAGE_TYPES.includes(src.media_type) || typeof src.data !== 'string') throw new Error('IMAGE_BAD');
        if (src.data.length > MAX_IMAGE_B64) throw new Error('IMAGE_BIG');
        return { type: 'image', source: { type: 'base64', media_type: src.media_type, data: src.data } };
      });
    } } catch (e) { return err(e.message === 'IMAGE_BIG' ? 'התמונה גדולה מדי. צלם שוב.' : 'התמונה לא תקינה. צלם שוב.', 400, origin); }
    if (images > 1) return err('אפשר לשלוח תמונה אחת בכל פעם.', 400, origin);

    const precise = body.purpose === 'grade' || body.purpose === 'drawing' || (body.purpose === 'review' && isReviewer);
    // prompt caching: ההנחיות הקבועות נשמרות אצל Anthropic לכמה דקות, וקריאה חוזרת שלהן זולה בהרבה
    const system = [{ type: 'text', text: String(body.system || '').slice(0, 30000), cache_control: { type: 'ephemeral' } }];
    const payload = {
      model: precise ? MODEL_GRADE : MODEL_CHAT,
      max_tokens: Math.min(body.max_tokens || 800, MAX_TOKENS),
      system,
      messages
    };
    // ניקוי רווחים, ירידות שורה ומירכאות שנכנסו בטעות בהדבקת המפתח
    const key = String(env.ANTHROPIC_API_KEY || '').replace(/[\s"'`]/g, '');
    if (!key) return err('KEY_MISSING: לא הוגדר מפתח בשרת', 500, origin);
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify(payload)
    });
    if (r.status === 401) return err(`KEY_BAD: המפתח לא תקין (אורך ${key.length}, מתחיל ב-${key.slice(0, 7)})`, 500, origin);
    return new Response(await r.text(), { status: r.status, headers: { ...cors(origin), 'Content-Type': 'application/json' } });
  }
};
