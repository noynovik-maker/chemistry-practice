// Cloudflare Worker – שרת מתווך לד"ר אטום / גלי-בוט / בדיקת בגרות / דפנה ים (פיילוט)
// ─ המפתח נשמר כ-Secret בשם ANTHROPIC_API_KEY (לא בקוד!)
// ─ קודי כיתה מורשים: משתנה סביבה CLASS_CODES, מופרדים בפסיק (למשל: KIMIA10A,KIMIA11B)
// ─ מכסות (דורש KV בשם LIMITS): לכל תלמיד ביום, ולכל כיתה ביום
// ─ ניתוח ציור (purpose: 'drawing'): תמונה אחת בכל פנייה, מוקטנת בטלפון, לא נשמרת בשרת. מכסה נפרדת לתלמיד ביום.
// ─ דפנה ים: REVIEWER_CODES (קודי סוקרים), ADMIN_CODE (קוד מורה לעמוד התיקונים),
//   GITHUB_TOKEN (Secret, לא חובה) – כל תיקון נשמר גם כקובץ במאגר הפרטי FEEDBACK_REPO, ומשם הוא מתוקן אוטומטית
const ALLOWED_ORIGINS = ['https://app.noviqedu.com', 'https://noynovik-maker.github.io'];   // הכתובת של הלומדה, והכתובת הישנה
const MODEL_CHAT  = 'claude-haiku-5-5';    // ד"ר אטום וגלי-בוט – זול ומהיר
const MODEL_GRADE = 'claude-sonnet-5-5';   // בדיקת שאלות פתוחות ודפנה ים – מדויק יותר
const MAX_TOKENS = 1500;     // אורך התשובה עצמה
const THINK_ROOM = 3000;     // מקום נוסף לחשיבה: המודל חושב לפני שהוא עונה, והחשיבה נספרת באותה מגבלה. בלי זה התשובה נחתכת באמצע
const DAILY_PER_STUDENT = 25;
const DAILY_PER_CLASS = 600;
const DAILY_DRAWINGS_PER_STUDENT = 10;   // ניתוחי ציור לתלמיד ביום (בנוסף, נספרים גם במכסה הרגילה)
const MAX_IMAGE_B64 = 1600000;           // כ־1.2MB – הטלפון שולח בדרך כלל פחות מ־400KB
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
// העלאת עבודות של מורים: הקובץ מגיע בחלקים, וכל חלק נשמר כקובץ במאגר הפרטי בתיקייה uploads/<id>/
const UP_EXT = ['pdf', 'docx', 'doc', 'pptx', 'jpg'];
const UP_MAX_FILES = 8, UP_MAX_PARTS = 24, UP_MAX_PART_B64 = 1250000;
const UP_PER_DAY = 60;                   // העלאות ביום, לכל המורים יחד
const ADMIN_TRIES = 10;                  // קודים שגויים לשעה מאותו חיבור
const DECISION_TYPE = 'החלטה של נוי';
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
function b64(s){ return b64bytes(new TextEncoder().encode(s)); }
function b64bytes(u){ let bin = ''; for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(bin); }
function gh(env, path, init = {}){
  const repo = env.FEEDBACK_REPO || DEFAULT_FEEDBACK_REPO;
  return fetch(`https://api.github.com/repos/${repo}/contents/${path}`, { ...init, headers: { 'Authorization': 'Bearer ' + String(env.GITHUB_TOKEN).trim(), 'User-Agent': 'chem-proxy', 'Accept': 'application/vnd.github+json', ...(init.headers || {}) } });
}
// שמירת קובץ חדש. שני מורים ששומרים באותו רגע מקבלים מ-GitHub 409, ולכן מנסים שוב. content כבר מקודד ב-base64
async function ghPut(env, path, message, content){
  for (let i = 0; i < 4; i++) {
    const r = await gh(env, path, { method: 'PUT', body: JSON.stringify({ message, content }) });
    if (r.ok) return true;
    const t = await r.text();
    if (r.status === 422 && t.includes('sha')) return true;   // הקובץ כבר נשמר בניסיון קודם שהתשובה עליו אבדה
    if (r.status !== 409 && r.status < 500) return false;
    await new Promise(z => setTimeout(z, 300 * (i + 1) + Math.random() * 300));
  }
  return false;
}
// status.json במאגר הפרטי – שם נרשם מה תוקן בכל פריט (מתעדכן אחרי כל סבב תיקון)
async function ghStatus(env){
  if (!env.GITHUB_TOKEN) return {};
  const cached = await env.LIMITS.get('cache:status');
  if (cached) { try { return JSON.parse(cached); } catch {} }
  let st = {};
  try { const r = await gh(env, 'status.json', { headers: { 'Accept': 'application/vnd.github.raw+json' } }); if (r.ok) st = await r.json(); } catch {}
  try { await env.LIMITS.put('cache:status', JSON.stringify(st), { expirationTtl: 120 }); } catch {}   // שמירה זמנית בלבד, כישלון שלה לא עוצר את התשובה
  return st;
}
// ops.json במאגר הפרטי – נתוני מסך התפעול: כיסוי הבדיקה ומה מחכה להחלטה. מוחזר רק עם קוד המנהל
async function ghOps(env){
  if (!env.GITHUB_TOKEN) return null;
  try { const r = await gh(env, 'ops.json', { headers: { 'Accept': 'application/vnd.github.raw+json' } }); return r.ok ? await r.json() : null; } catch { return null; }
}
// דוחות PDF של נוי, מהתיקייה reports/ במאגר הפרטי. השם הוא אותיות באנגלית בלבד, ולכן אי אפשר להגיע דרכו לקובץ אחר
async function ghDoc(env, name){
  if (!env.GITHUB_TOKEN || !/^[a-z]{1,30}$/.test(name)) return null;
  const r = await gh(env, `reports/${name}.pdf`, { headers: { 'Accept': 'application/vnd.github.raw+json' } });
  return r.ok ? b64bytes(new Uint8Array(await r.arrayBuffer())) : null;
}
// המייל שמלווה דוח: reports/<שם>-mail.json במאגר הפרטי – subject, html, text, images
async function ghMail(env, name){
  const r = await gh(env, `reports/${name}-mail.json`, { headers: { 'Accept': 'application/vnd.github.raw+json' } });
  return r.ok ? await r.json() : null;
}
// שליחת דוח במייל מה־Gmail של נוי, דרך סקריפט בחשבון שלו (MAIL_URL, Secret). הכתובת נלקחת מ־ops.json ולא מהבקשה, והסקריפט שולח רק לכתובות שרשומות בו
async function mailDoc(env, body, origin){
  const name = String(body.doc || ''), id = String(body.id || '');
  if (!/^https:\/\/script\.google\.com\//.test(String(env.MAIL_URL || '').trim())) return err('השליחה הישירה עוד לא הוגדרה בשרת.', 500, origin);
  if (!/^[a-z0-9]{8,40}$/.test(id)) return err('בקשה לא תקינה.', 400, origin);
  const ops = await ghOps(env), l = ((ops && ops.links) || []).find(x => x.doc === name && x.to && x.to.email);
  if (!l) return err('לדוח הזה אין נמען.', 404, origin);
  const [pdf, mail] = await Promise.all([ghDoc(env, name), ghMail(env, name)]);
  if (!pdf || !mail) return err('הקובץ או תוכן המייל לא נמצאו.', 404, origin);
  if (mail.at !== l.at) return err('תוכן המייל לא מעודכן לתאריך של הדוח, ולכן הוא לא נשלח.', 409, origin);
  const test = body.test === true, to = test ? l.from : l.to.email;
  let d = null;
  try {
    const r = await fetch(String(env.MAIL_URL).trim(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, to, subject: (test ? 'ניסיון: ' : '') + mail.subject, html: mail.html, text: mail.text,
      images: mail.images || [], files: [{ name: (l.file || name) + '.pdf', type: 'application/pdf', b64: pdf }] }) });
    d = JSON.parse(await r.text());
  } catch {}
  if (!d) return err('לא התקבלה תשובה מ־Gmail. לפני שמנסים שוב, כדאי לבדוק אם הגיע אליך עותק של המייל.', 502, origin);
  if (!d.ok) return err('המייל לא נשלח: ' + String(d.error || '').slice(0, 200), 502, origin);
  const sent = { to, at: Date.now() };
  if (!test) { try { await env.LIMITS.put('sent:' + name, JSON.stringify(sent)); } catch {} }   // המייל כבר יצא, כישלון ברישום לא הופך אותו לכישלון
  return json({ ok: true, sent }, 200, origin);
}
// ── מיילים מוכנים לשליחה: outbox/ במאגר הפרטי. index.json הוא הרשימה, ו־<id>.json הוא המייל המלא (עם הקבצים, עד כ־1MB) ──
// המייל עובר כטקסט בלי פענוח, כדי לא לחרוג מזמן העיבוד שמותר בשרת. מזהה של מייל לא חוזר על עצמו גם בסדרה חדשה, כי לפיו נרשם שהוא נשלח
const OUT_RAW = { headers: { 'Accept': 'application/vnd.github.raw+json' } };
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
async function outbox(a, body, env, origin){
  if (!env.GITHUB_TOKEN) return err('החיבור למאגר לא פעיל.', 500, origin);
  const r = await gh(env, 'outbox/index.json', OUT_RAW);
  if (r.status === 404 && a === 'out_list') return json({ mails: [] }, 200, origin);
  if (!r.ok) return err('רשימת המיילים לא נטענה.', 502, origin);
  const mails = await r.json();
  if (a === 'out_list') {
    const sent = {}; for (const k of (await env.LIMITS.list({ prefix: 'out:' })).keys) sent[k.name.slice(4)] = (k.metadata || {}).at || 1;
    return json({ mails: mails.map(m => ({ ...m, sent: sent[m.id] || 0, locked: !!m.notBefore && today() < m.notBefore })) }, 200, origin);
  }
  const m = mails.find(x => x.id === body.id);
  if (!m || !/^[a-z0-9-]{1,40}$/.test(m.id)) return err('המייל לא נמצא.', 404, origin);
  const test = body.test === true;
  if (a === 'out_send') {
    if (!/^https:\/\/script\.google\.com\//.test(String(env.MAIL_URL || '').trim())) return err('השליחה הישירה עוד לא הוגדרה בשרת.', 500, origin);
    if (!test && m.notBefore && today() < m.notBefore) return err('המייל הזה נעול עד ' + m.notBefore.split('-').reverse().map(Number).join('.') + '.', 409, origin);
    if (!test && await env.LIMITS.get('out:' + m.id)) return err('המייל הזה כבר נשלח, ולכן הוא לא נשלח שוב.', 409, origin);
  }
  const f = await gh(env, `outbox/${m.id}.json`, OUT_RAW);
  if (!f.ok) return err('תוכן המייל לא נטען.', 502, origin);
  if (a === 'out_get') return new Response(f.body, { headers: { ...cors(origin), 'Content-Type': 'application/json' } });
  let to = m.to, subject = m.subject, id = 'out-' + m.id;   // מזהה קבוע: גם אם התשובה אבדה, לחיצה נוספת לא שולחת פעמיים
  if (test) {
    const ops = await ghOps(env); to = (((ops && ops.links) || []).find(l => l.from) || {}).from;
    if (!to) return err('לא נמצאה הכתובת שלך.', 500, origin);
    subject = 'ניסיון: ' + subject; id = 'test-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }
  const t = (await f.text()).trimEnd();
  let d = null;
  try {
    const s = await fetch(String(env.MAIL_URL).trim(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: t.slice(0, -1) + ',' + JSON.stringify({ id, to, subject }).slice(1) });   // השדות האחרונים גוברים על אלה שבקובץ
    d = JSON.parse(await s.text());
  } catch {}
  if (!d) return err('לא התקבלה תשובה מ־Gmail. ' + (test ? 'כדאי לבדוק אם המייל הגיע.' : 'כדאי לבדוק אם הגיע אליך עותק. אם לא, אפשר ללחוץ שוב.'), 502, origin);
  if (!d.ok) return err('המייל לא נשלח: ' + String(d.error || '').slice(0, 200), 502, origin);
  const at = Date.now();
  if (!test) {
    try { await env.LIMITS.put('out:' + m.id, String(at), { metadata: { at } }); } catch {}
    try { await ghPut(env, `outbox/sent/${m.id}.json`, 'מייל נשלח: ' + m.id, b64(JSON.stringify({ id: m.id, at: new Date(at).toISOString() }))); } catch {}
  }
  return json({ ok: true, at }, 200, origin);
}
async function allItems(env){
  const out = []; let cursor;
  do { const l = await env.LIMITS.list({ prefix: 'fb:', cursor }); for (const k of l.keys) { const v = await env.LIMITS.get(k.name); if (v) { try { out.push(JSON.parse(v)); } catch {} } } cursor = l.list_complete ? null : l.cursor; } while (cursor);
  const st = await ghStatus(env);
  for (const it of out) { const s = st[it.id]; if (s) { if (s.status) it.status = s.status; if (s.fix) it.fix = s.fix; if (s.lesson) it.lesson = s.lesson; if (s.date) it.fixedAt = s.date; } }
  return out.sort((a, b) => b.ts - a.ts);
}

// ── העלאת עבודות של מורים ──
async function upload(a, body, env, origin, rcode){
  if (a === 'up_info') return json({ on: !!env.GITHUB_TOKEN }, 200, origin);
  if (!env.GITHUB_TOKEN) return err('UP_OFF: העלאת קבצים לא פעילה.', 500, origin);
  const who = String(body.reviewerName || rcode).slice(0, 40);
  if (a === 'up_start') {
    if (!await bump(env, 'up:n:' + new Date().toISOString().slice(0, 10), UP_PER_DAY)) return err('UP_LIMIT: הגענו למספר ההעלאות היומי. אפשר לנסות מחר.', 429, origin);
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    await env.LIMITS.put('up:' + id, JSON.stringify({ code: rcode, who }), { expirationTtl: 86400 });
    return json({ id }, 200, origin);
  }
  const id = String(body.id || '');
  const open = /^[a-z0-9]{8,20}$/.test(id) ? await env.LIMITS.get('up:' + id, 'json') : null;
  if (!open || open.code !== rcode || open.who !== who) return err('UP_ID: ההעלאה לא נמצאה.', 404, origin);
  if (open.done) return json({ ok: true, id }, 200, origin);
  const pad = n => String(n).padStart(2, '0');
  const int = (v, max) => Number.isInteger(v) && v >= 1 && v <= max;
  if (a === 'up_part') {
    const data = body.data;
    if (!int(body.file, UP_MAX_FILES) || !int(body.part, UP_MAX_PARTS) || !UP_EXT.includes(body.ext)) return err('UP_BAD: הקובץ לא נתמך.', 400, origin);
    if (typeof data !== 'string' || !data || data.length > UP_MAX_PART_B64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return err('UP_BAD: הקובץ לא תקין.', 400, origin);
    const ok = await ghPut(env, `uploads/${id}/${body.file}.${body.ext}.part${pad(body.part)}`, `חומר מ${who}: קובץ ${body.file}, חלק ${body.part}`, data);
    return ok ? json({ ok: true }, 200, origin) : err('השמירה נכשלה.', 502, origin);
  }
  // up_done: בודקים שכל החלקים הגיעו בגודל הנכון, ורק אז רושמים את הפריט לסבב
  const files = (Array.isArray(body.files) ? body.files : []).slice(0, UP_MAX_FILES).map(f => ({ name: String(f && f.name || '').slice(0, 120), ext: String(f && f.ext || ''), parts: f && f.parts, size: f && f.size }));
  if (!files.length || !files.every(f => UP_EXT.includes(f.ext) && int(f.parts, UP_MAX_PARTS))) return err('UP_BAD: רשימת הקבצים לא תקינה.', 400, origin);
  const dir = await gh(env, `uploads/${id}`);
  if (!dir.ok) return err('הקבצים עוד לא נשמרו.', 502, origin);
  const saved = Object.fromEntries((await dir.json()).map(x => [x.name, x.size]));
  for (let n = 0; n < files.length; n++) {
    let size = 0;
    for (let p = 1; p <= files[n].parts; p++) size += saved[`${n + 1}.${files[n].ext}.part${pad(p)}`] ?? NaN;
    if (size !== files[n].size) return err('חלק מהקבצים לא הגיעו.', 502, origin);
  }
  const rec = { id, ts: Date.now(), reviewer: who, code: rcode, status: 'open', type: 'חומר מהמורה', text: String(body.note || '').slice(0, 1500),
    ctx: { where: 'חומר מהמורה', id: '', text: files.map(f => f.name).join(', ') }, chat: [], proposal: '', lesson: '',
    upload: { dir: `uploads/${id}`, source: String(body.source || '').slice(0, 60), files } };
  if (!await ghPut(env, `inbox/${id}.json`, `חומר חדש מ${who}`, b64(JSON.stringify(rec, null, 2)))) return err('השמירה נכשלה.', 502, origin);
  await env.LIMITS.put('fb:' + id, JSON.stringify(rec));
  await env.LIMITS.put('up:' + id, JSON.stringify({ ...open, done: true }), { expirationTtl: 86400 });
  return json({ ok: true, id }, 200, origin);
}

// ── מה כל מורה בודק: דפנה ים מכוונת את המורה לפי השם שבקישור ──
// מחזיר רק את השיבוץ של מי ששאל. לא מחזיר הצעות (plan), החלטות פתוחות או שמות של מורים אחרים
const nameKey = v => [...new Set(String(v || '').normalize('NFKD').replace(/[\u0591-\u05C7'"`´׳״’‘“”.]/g, '').replace(/[-־–_]/g, ' ').toLowerCase().replace(/וו+/g, 'ו').replace(/יי+/g, 'י').split(/\s+/).filter(Boolean))];
function myTask(ops, who){
  const split = v => (Array.isArray(v) ? v : String(v || '').split(',')).map(s => String(s).trim()).filter(Boolean);
  const topics = Object.entries(ops.topics || {}), tools = ops.tools || [];
  const all = new Map();   // כל השמות המוכרים, גם מההצעה, כדי לדעת מתי שם פרטי מתאים ליותר ממורה אחד
  for (const n of [...topics.flatMap(([, t]) => [...split(t.by), ...split(t.plan)]), ...tools.flatMap(t => split(t.by))]) all.set([...nameKey(n)].sort().join(' '), nameKey(n));
  const me = nameKey(who), has = (a, b) => b.every(x => a.includes(x));
  if (!me.length) return { found: false, many: false };
  const exact = [...me].sort().join(' ');
  // שם מלא זהה, ואם אין: שם חלקי (רק פרטי, או עם שם משפחה שלא רשום אצלנו) שמתאים למורה אחד בלבד
  const hit = all.has(exact) ? [exact] : [...all].filter(([, k]) => has(me, k) || has(k, me)).map(([k]) => k);
  if (hit.length !== 1) return { found: false, many: hit.length > 1 };
  const mine = v => split(v).some(n => [...nameKey(n)].sort().join(' ') === hit[0]);
  return { found: true, topics: topics.filter(([, t]) => mine(t.by)).map(([id]) => id), tools: tools.filter(t => mine(t.by)).map(t => String(t.name)) };
}

async function feedback(body, env, origin, ip){
  const a = body.action;
  if (!env.LIMITS) return err('חסר KV בשם LIMITS', 500, origin);
  const reviewers = list(env.REVIEWER_CODES);
  const rcode = String(body.reviewerCode || '').trim().toUpperCase();
  const isAdmin = env.ADMIN_CODE && String(body.adminCode || '').trim() === String(env.ADMIN_CODE).trim();

  // הגנה מניחוש הקוד של נוי: אחרי 10 קודים שגויים מאותו חיבור, חסימה של שעה (גם לקוד נכון)
  if (a === 'fb_list' || a === 'fb_update' || a === 'ops_answer' || a === 'ops_doc' || a === 'ops_mail' || String(a).startsWith('out_')) {
    const k = 'adm:' + ip, bad = parseInt(await env.LIMITS.get(k) || '0', 10);
    if (bad >= ADMIN_TRIES) return err('TRY_LATER: יותר מדי ניסיונות. אפשר לנסות שוב בעוד שעה.', 429, origin);
    if (!isAdmin && body.adminCode) await env.LIMITS.put(k, String(bad + 1), { expirationTtl: 3600 });
  }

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
      try { github = await ghPut(env, `inbox/${id}.json`, `תיקון חדש מ${rec.reviewer}: ${rec.type}`, b64(JSON.stringify(rec, null, 2))); } catch {}
    }
    return json({ ok: true, id, github }, 200, origin);
  }
  if (a === 'up_info' || a === 'up_start' || a === 'up_part' || a === 'up_done') {
    if (!reviewers.includes(rcode)) return err('REVIEWER_CODE', 401, origin);
    return upload(a, body, env, origin, rcode);
  }
  if (a === 'my_task') {
    if (!reviewers.includes(rcode)) return err('REVIEWER_CODE', 401, origin);
    const ops = await ghOps(env);
    return json(ops ? myTask(ops, String(body.reviewerName || '').slice(0, 60)) : { off: true }, 200, origin);
  }
  if (a === 'fb_mine') {
    if (!reviewers.includes(rcode)) return err('REVIEWER_CODE', 401, origin);
    const items = (await allItems(env)).filter(i => i.code === rcode).slice(0, 50)
      .map(i => ({ id: i.id, ts: i.ts, type: i.type, where: i.ctx && i.ctx.where, q: i.ctx && i.ctx.text ? i.ctx.text.slice(0, 80) : '', status: i.status, fix: i.fix || '', mine: i.reviewer === String(body.reviewerName || rcode).slice(0, 40) }));
    return json({ items }, 200, origin);
  }
  if (a === 'fb_list') {
    if (!isAdmin) return err('ADMIN_CODE', 401, origin);
    const [items, ops] = await Promise.all([allItems(env), ghOps(env)]);
    return json({ items, ops, canAnswer: !!env.GITHUB_TOKEN, canDoc: !!env.GITHUB_TOKEN, canOut: !!env.MAIL_URL }, 200, origin);
  }
  if (a === 'ops_doc') {
    if (!isAdmin) return err('ADMIN_CODE', 401, origin);
    const name = String(body.doc || ''), pdf = await ghDoc(env, name);
    if (!pdf) return err('הקובץ לא נמצא.', 404, origin);
    let mail = null, sent = null;
    if (env.MAIL_URL) { try { mail = await ghMail(env, name); sent = JSON.parse(await env.LIMITS.get('sent:' + name)); } catch {} }
    return json({ pdf, mail, sent }, 200, origin);
  }
  if (a === 'out_list' || a === 'out_get' || a === 'out_send') {
    if (!isAdmin) return err('ADMIN_CODE', 401, origin);
    return outbox(a, body, env, origin);
  }
  if (a === 'ops_mail') {
    if (!isAdmin) return err('ADMIN_CODE', 401, origin);
    return mailDoc(env, body, origin);
  }
  // תשובה של נוי להחלטה שמחכה לו. admin:true נכתב רק כאן, אחרי בדיקת הקוד, ולפיו הסבב יודע שזו באמת החלטה של נוי
  if (a === 'ops_answer') {
    if (!isAdmin) return err('ADMIN_CODE', 401, origin);
    if (!env.GITHUB_TOKEN) return err('השמירה במאגר לא פעילה.', 500, origin);
    const s = (v, n) => String(v || '').trim().slice(0, n);
    const choice = s(body.choice, 120), note = s(body.note, 2000), key = s(body.key, 120);
    if (!key || (!choice && !note)) return err('חסרה תשובה.', 400, origin);
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const rec = { id, ts: Date.now(), reviewer: 'נוי', code: '', admin: true, status: 'open', type: DECISION_TYPE, text: note,
      choice, does: choice ? s(body.does, 400) : '', ctx: { where: 'החלטה', id: key, text: s(body.title, 200) + '\n' + s(body.text, 1500) }, chat: [], proposal: '', lesson: '' };
    if (!await ghPut(env, `inbox/${id}.json`, 'החלטה של נוי', b64(JSON.stringify(rec, null, 2)))) return err('התשובה לא נשמרה. אפשר לשלוח שוב.', 502, origin);
    try { await env.LIMITS.put('fb:' + id, JSON.stringify(rec)); } catch {}   // כבר נשמר במאגר, והסבב קורא משם
    return json({ ok: true, item: rec }, 200, origin);
  }
  if (a === 'fb_update') {
    if (!isAdmin) return err('ADMIN_CODE', 401, origin);
    const k = 'fb:' + String(body.id || ''); const v = await env.LIMITS.get(k);
    if (!v) return err('לא נמצא', 404, origin);
    const rec = JSON.parse(v);
    if (['open', 'doing', 'ask', 'fixed', 'rejected'].includes(body.status)) rec.status = body.status;
    if (typeof body.lesson === 'string') rec.lesson = body.lesson.slice(0, 400);
    await env.LIMITS.put(k, JSON.stringify(rec));
    return json({ ok: true }, 200, origin);
  }
  return err('unknown action', 400, origin);
}

// כל תקלה לא צפויה חוזרת כהודעה שהאפליקציה יכולה להציג. בלי זה הדפדפן רואה "אין תשובה מהשרת"
export default {
  async fetch(req, env) {
    try { return await handle(req, env); }
    catch (e) { console.error(e); return err('SERVER_ERROR: תקלה בשרת: ' + String(e && e.message || e).slice(0, 200), 500, req.headers.get('Origin') || ''); }
  }
};

async function handle(req, env) {
    // noviqedu.com עצמו שמור לעמוד של נוי. עד שיהיה כזה, מי שנכנס אליו עובר ללומדה
    const url = new URL(req.url);
    if (url.hostname === 'noviqedu.com' || url.hostname === 'www.noviqedu.com') return Response.redirect('https://app.noviqedu.com/' + url.search, 302);
    const origin = req.headers.get('Origin') || '';
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors(origin) });
    if (req.method !== 'POST') return err('Method not allowed', 405, origin);
    if (!ALLOWED_ORIGINS.includes(origin)) return err('Forbidden', 403, origin);

    let body;
    try { body = await req.json(); } catch { return err('bad json', 400, origin); }

    if (body.action) return feedback(body, env, origin, req.headers.get('CF-Connecting-IP') || '');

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
      max_tokens: Math.min(body.max_tokens || 800, MAX_TOKENS) + THINK_ROOM,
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
