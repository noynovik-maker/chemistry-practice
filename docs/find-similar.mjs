// מוצא במאגר של האפליקציה שאלות שדומות לשאלות שמורה העלה. הכלי רק מציע מועמדות; ההחלטה אם זו אותה שאלה היא של מי שקורא.
// הרצה: node docs/find-similar.mjs <questions.json> [כמה מועמדות, ברירת מחדל 8]
// כל השאלות של נושא אחד: node docs/find-similar.mjs --list <מזהה המאגר, למשל mole>
// questions.json (מחוץ למאגר): [{"n":"1","text":"נוסח השאלה","options":["..."]}]   options לא חובה
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { fileURLToPath, pathToFileURL } from 'url';
const { chromium } = createRequire(import.meta.url)('playwright');
const [,, file, k = '8'] = process.argv;
const list = file === '--list';
const input = list ? [] : JSON.parse(readFileSync(file, 'utf8'));
const browser = await chromium.launch();
const page = await browser.newPage();
await page.route(/^https?:/, r => r.abort());
await page.goto(pathToFileURL(fileURLToPath(new URL('../index.html', import.meta.url))).href, { waitUntil: 'domcontentloaded' });
const bank = await page.evaluate(() => {
  const s = h => String(h ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim(), out = [];
  const add = (id, title, qs) => qs.forEach(q => out.push({ bank: id, topic: title, id: q.id, out: !!q.out, text: s(q.text) + (q.fig ? ' ' + s(q.fig) : ''), options: (q.options || []).map(s), answer: [].concat(q.correct ?? []).map(i => s((q.options || [])[i])).join(' | ') }));
  const games = { radio: RQUESTIONS, radius: RADIUS_QUESTIONS, ion: ION_QUESTIONS, coval: COVAL_QUESTIONS, polar: POLAR_QUESTIONS };
  const name = g => { for (const c of CHAPTERS) { const t = c.topics.find(t => t.game === g); if (t) return t.title; } return g; };
  for (const [g, b] of Object.entries(GQ_BANKS)) add(g, name(g) === g ? b.title : name(g), b.questions);
  for (const [g, qs] of Object.entries(games)) add(g, name(g), qs);
  EXAM_OPEN.forEach(o => o.items.forEach(it => out.push({ bank: 'EXAM_OPEN', topic: 'בגרות בהרכבה, ' + s(o.src), id: o.id + ' / ' + (it.ref || ''), out: !!o.out, text: s(o.ctx).slice(0, 400) + ' ' + s(it.text), options: [], answer: s(it.answer).slice(0, 200) })));
  return out;
});
await browser.close();

if (list) { bank.filter(q => q.bank === k).forEach(q => console.log(`[${q.id}${q.out ? ', לא מוצגת' : ''}] ${q.text}  →  ${q.answer}`)); process.exit(0); }

const SUB = { '₀':0,'₁':1,'₂':2,'₃':3,'₄':4,'₅':5,'₆':6,'₇':7,'₈':8,'₉':9,'⁰':0,'¹':1,'²':2,'³':3,'⁴':4,'⁵':5,'⁶':6,'⁷':7,'⁸':8,'⁹':9,'⁺':'+','⁻':'-','−':'-' };
const norm = t => String(t).replace(/<[^>]+>/g, ' ').replace(/[₀-₉⁰¹²³⁴-⁹⁺⁻−]/g, c => SUB[c]).replace(/[\u0591-\u05C7\u2066-\u2069\u200e\u200f]/g, '');
const STOP = new Set('של את על עם הוא היא הם אם כי לא או גם זה זו מה מהו מהי איזה איזו אילו הבאים הבאות הבא הבאה נכון נכונה היגד יותר בין כל יש אין לפי מן כמה'.split(' '));
// אותו דבר בכתיב אחר: יחידות, וחומרים שמופיעים פעם בשם ופעם בנוסחה
const SAME = { 'גרם':'g','ג\'':'g','גר\'':'g','קלווין':'K','קלוין':'K','ליטר':'L','ליטרים':'L','מ"ל':'mL','מיליליטר':'mL','מול':'mol','מולים':'mol','מולר':'M','ק"ג':'kg','אטמוספרות':'atm','מים':'H2O','המים':'H2O','אמוניה':'NH3','מתאן':'CH4','נתרן':'Na','כלור':'Cl','מגנזיום':'Mg','אשלגן':'K+','סידן':'Ca','ברזל':'Fe','נחושת':'Cu','אבץ':'Zn','כסף':'Ag','אלומיניום':'Al','פחמן':'C','חנקן':'N','חמצן':'O','מימן':'H' };
// מילה, הגזע שלה בלי אות יחס או סיומת רבים, נוסחאות ומספרים
function toks(t) {
  const o = [];
  for (const w of norm(t).match(/[א-ת]+(?:["'׳״][א-ת]+)?|[A-Za-z][A-Za-z0-9()+\-]*|\d+(?:\.\d+)?/g) || []) {
    if (STOP.has(w)) continue;
    if (SAME[w]) { o.push(SAME[w]); continue; }
    if (/^[א-ת]/.test(w)) { let r = w; if (r.length > 4) r = r.replace(/^(?:וה|שה|מה|כש|[והבלמכש])/, ''); if (r.length > 4) r = r.replace(/(?:ים|ות|ית|יים|ה|ת)$/, ''); o.push(r); }
    else o.push(w.replace(/(^|[^+\-\d)A-Z])-$|^(°?C|K)-$/i, '$1$2'));
  }
  return o;
}
const docs = bank.map(q => ({ q, t: new Set(toks(q.text)), a: new Set(toks(q.text + ' ' + q.options.join(' '))) }));
const df = new Map(); docs.forEach(d => d.a.forEach(w => df.set(w, (df.get(w) || 0) + 1)));
const idf = w => Math.log((docs.length + 1) / ((df.get(w) || 0) + 1)) + 0.1;
const sum = s => [...s].reduce((x, w) => x + idf(w), 0);
const cos = (a, b) => { const c = sum([...a].filter(w => b.has(w))); return c / Math.sqrt((sum(a) || 1) * (sum(b) || 1)); };
const data = s => new Set([...s].filter(w => /^[A-Za-z\d]/.test(w)));
for (const inq of input) {
  const t = new Set(toks(inq.text)), a = new Set(toks(inq.text + ' ' + (inq.options || []).join(' ')));
  const top = docs.map(d => ({ d, s: Math.max(cos(t, d.t), cos(a, d.a)) })).sort((x, y) => y.s - x.s).slice(0, +k);
  console.log(`\n══ שאלה ${inq.n}: ${inq.text}`);
  for (const { d, s } of top) {
    const mine = data(t), miss = [...mine].filter(w => !d.a.has(w));
    console.log(`${s.toFixed(2)}  [${d.q.bank} ${d.q.id}${d.q.out ? ', לא מוצגת' : ''}] ${d.q.topic}\n      ${d.q.text.slice(0, 350)}\n      אפשרויות: ${d.q.options.join(' / ').slice(0, 300)}\n      תשובה: ${d.q.answer}${mine.size ? `\n      נתונים שיש רק בשאלה של המורה: ${miss.join(', ') || 'אין'}` : ''}`);
  }
}
console.log(`\nנבדקו ${bank.length} פריטים.`);
