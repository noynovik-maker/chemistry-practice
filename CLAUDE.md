# תירגול אינטרקטיבי בכימיה – הנחיות לעבודה בפרויקט

אפליקציית תרגול לכימיה 5 יח"ל, כיתות י'–י"ב, בעברית ומימין לשמאל, מותאמת לטלפון. פיתוח: נוי נוביק.
אתר: https://noynovik-maker.github.io/chemistry-practice/ (GitHub Pages מענף main, תיקייה ראשית; כל דחיפה מתפרסמת תוך כדקה).

## כללים מחייבים

המסמך המחייב לתוכן הוא עדכון התכנים של המפמ"ר לתשפ"ז: `docs/curriculum-2026-2027.pdf` (עמוד 9: חמצון־חיזור). התרגול והבגרות בהרכבה נשענים על בסיס הידע (70%) בלבד.
האפליקציה מכסה את כל הנושאים שנלמדים. נושא שירד מהבגרות מסומן "לא בבגרות תשפ"ז". שאלה מחוץ לתחום לא נמחקת: מסמנים `out:true`, והמסננים כבר קיימים בכל המסלולים (`gqStartQuiz`, `fbTagged`, `examBankQuestions`, `diagStart`, ספירת הפריטים בכרטיס הדיאגנוסטי, `diagHas`, `examCompose` דרך `EXAM_OPEN.filter(o=>!o.out)`).
קרדיט: "פיתוח: נוי נוביק". לא מזכירים שם של בית ספר. לא מוסיפים ייחוס לבינה מלאכותית בתוך מסמכים של נוי.
שאלות קצרות; במבנה וקישור בלי תיאור מיקרוסקופי כתוב; לא נותנים מסות מולריות (מחשבים מהטבלה המחזורית).
מפתח ה־API לא נכנס לקוד ולא מגיע לדפדפן. הוא קיים רק כ־Secret בשרת.
אין להפיץ את האפליקציה מעבר לפיילוט בלי אישור של נוי.

## איך לעבוד עם נוי

לכתוב בעברית, בלשון זכר, קצר וישיר, בלי שבחים. נוי לא מתכנת: להסביר כל צעד טכני בעברית פשוטה.
בתשובות בעברית לא להשתמש ברשימות תבליטים או ממוספרות, ולא לפתוח שורה באנגלית או במספר.
לא למחוק ולא לשכתב קבצים קיימים בלי לשאול (חוץ מעריכות רגילות של index.html ו־worker.js במאגר).
לבדוק את העבודה שוב ושוב, ולהסביר כל באג שנמצא: מה היה, למה, ואיך תוקן.
לא להשתמש במודל Fable, גם לא לסוכני משנה, אלא אם נוי מבקש במפורש.

## מבנה הקוד

הכול בקובץ אחד: `index.html` (HTML, CSS ו־JavaScript, כ־2.4MB). אין שלב בנייה.

מסכים: `show(id)` ו־`hide(id)` מוסיפים ומסירים את המחלקה `active`. מסכי משחק נפתחים ב־`enterGame(g)`; פרקים ב־`openChapter(id)` לפי `CHAPTERS`; חזרה הביתה ב־`goHub()` / `goHubRoot()`. רשימות ההסתרה של המסכים מתחילות ב־`['b3d-screen','radio-screen','mol-screen',...]` – מסך חדש צריך להיכנס אליהן.

צורות תלת־ממד: לכל נושא ב־`CHAPTERS` יש תמונה `icons/topics/<id>.webp`, ולכל פרק קובייה `icons/chapters/<id>.webp` (`chapterCube`). נושא חדש צריך תמונה. התמונות נוצרות ב־Blender מתוך `docs/icons-3d/render.py` (`pip install bpy`), ואז מוקטנות ל־192 פיקסלים ונשמרות כ־webp.

מנוע השאלות: המאגרים ב־`GQ_BANKS` (28 מאגרים, 8 פרקים), ושם `gqStartQuiz`, `gqRender`, `gqCheck(conf)`, `gqNext`. ערבוב בשיטת Fisher–Yates (`shuffle`). מבחנים דיאגנוסטיים: `DIAG`, `diagStart`, `diagItems`/`diagCur`. בגרות בהרכבה: `EXAM_OPEN`, `examCompose`, `EX`. מיקוד: `FOCUS`.
משחקים נפרדים: `radio`, `mol`, `radius`, `ion`, `coval`, `polar`, `galiq` (גלי־בוט).
הערכה מעצבת בסוף תרגול: `fbAnalyze`, `fbPlan`, `fbRender`, `fbAI`, נשמרת ב־localStorage במפתחות `fb_<bank>`; כפתורי "בטוח" ו"מנחש".
כיווניות: `fixPlain` מבודד נוסחאות ומספרים חתומים בתווי LRI/PDI. נוסחאות כימיות חייבות להישאר משמאל לימין.

בינה מלאכותית: `aiEndpoint`, `aiHeaders`, `aiBody(o,purpose)`, `aiClass`, `callClaude(system,messages,max_tokens,purpose)`, `aiText`. הסוגים: שיחה (Haiku), `grade` ו־`review` (Sonnet), `feedback` (לא נספר במכסת התלמיד). `aiBody` מוסיף לכל הנחיית מערכת את הלקחים מהערות המורים (`dyLessonsBlock`), מתוך `dafna-knowledge.json`.
עוזרים: ד"ר אטום (מורה, עוקב ומציע עזרה), גלי־בוט (התלמיד בונה שאלה בחמישה שלבים).

דפנה ים (מודול `dy*`): סוכנת לסוקרת התוכן דפנה ים, שעושה QA לאפליקציה בהתנדבות. נכנסים בקישור `?r=<קוד>&n=דפנה`. הסוכנת מצרפת את השאלה שעל המסך (`dyContext`), מציעה תיקון ולקח כללי, ושומרת (`fb_add`). התמונה שלה ב־`DY_PHOTO`. הזיכרון המצטבר שלה הוא `dafna-knowledge.json` (`rules` לכל העוזרים, `decisions` רק לדפנה ים, בלי שמות מורים); סבב התיקונים מעדכן אותו אחרי כל הערה. כרטיס "תיקונים של דפנה ים" במסך "אזור אישי" (`openPersonal`, כפתור `data-k="me"` בסרגל התחתון) פותח את עמוד המורה (`dyAdminOpen`, דורש קוד מורה).

קשרים בתלת־ממד (מודול `b3d*`/`B3_*`): three.js r128 מ־cdnjs, נטען רק כשנכנסים (`b3dLoadLib`). סצנות ב־`B3_SCENES`: octet, ionic, covalent (H2/O2/N2), metallic, lewis, vsepr (CH4/NH3/H2O/CO2/BF3), polar (HCl/H2O/CO2), hbond, vdw. מולקולות ב־`B3_MOLS` (נבנות ב־`b3InitMols`). כפתור "🎬 תלת־ממד" ליד נושאים לפי `B3_TOPIC`.

## השרת

`worker.js` רץ ב־Cloudflare בשם chem-proxy, בכתובת https://chem-proxy.noynovik.workers.dev. משתנים: `ANTHROPIC_API_KEY` (Secret), `CLASS_CODES`, `REVIEWER_CODES`, `ADMIN_CODE`, `GITHUB_TOKEN` (Secret), `FEEDBACK_REPO` (ברירת מחדל noynovik-maker/chemistry-feedback), ו־KV בשם `LIMITS`. הערכים לא נכתבים במאגר הציבורי.
מכסות: 25 פניות לתלמיד ו־600 לכיתה ביום. פעולות דפנה ים: `lessons`, `fb_add`, `fb_mine`, `fb_list`, `fb_update`.
עדכון השרת ידני: נוי מדביק את הקוד ב־Edit code ולוחץ Deploy. כששולחים לו קוד, שולחים קובץ טקסט שמכיל רק קוד.

## סבב התיקונים של דפנה ים

כל תיקון שדפנה שומרת נכתב גם כקובץ `inbox/<id>.json` במאגר הפרטי noynovik-maker/chemistry-feedback. משימה מתוזמנת ("תיקוני דפנה ים") רצה כל שעה בין 8:07 ל־23:07 שעון ישראל, מתקנת לפי `docs/dafna-fix-procedure.md`, דוחפת, מעדכנת `status.json` ומדווחת לנוי. ההחלטה היא של הסבב, בלי להמתין לנוי: קודם מתקנים, אחר כך מדווחים.
לפני דחיפה תמיד `git pull`, כי הסבב עשוי לדחוף שינויים במקביל.

## בדיקות

Playwright ברוחב 390×844: אין `pageerror`, בדיקת תחביר לכל בלוק `<script>`, והצגה של מה שהשתנה. את השרת מדמים ב־`page.route('https://chem-proxy.noynovik.workers.dev/**', ...)`, ואת three.js מגישים מעותק מקומי (`npm i three@0.128.0`) דרך `page.route('https://cdnjs.cloudflare.com/**', ...)`. לבדיקת WebGL: `chromium.launch({args:['--use-gl=swiftshader','--enable-webgl','--ignore-gpu-blocklist']})`.

## Git

```
git -c user.name="noynovik-maker" -c user.email="noynovik-maker@users.noreply.github.com" commit -m "<הודעה בעברית>"
```
המאגר חייב להישאר ציבורי, אחרת GitHub Pages מפסיק לעבוד.

## פתוח

ההגדרה של נוי עוד לא הושלמה: הדבקת `worker.js` המעודכן ב־Cloudflare; המשתנים `REVIEWER_CODES` ו־`ADMIN_CODE`; יצירת המאגר הפרטי chemistry-feedback; ומפתח GitHub מוגבל (Contents: Read and write) כ־`GITHUB_TOKEN`.
להזכיר לנוי כשעובדים על האפליקציה: כרטיס "קוד כיתה לעוזרי ה־AI" מוסתר בעמוד המשאבים (`display:none`, וגם ב־`openResources`). להחזיר כשתלמידים יתחילו להשתמש.
שלב ב' של התלת־ממד: להחליף את הציורים השטוחים במשחקים מבנה מולקולות, הקשר הקוולנטי וקוטביות, ובשאלות, במולקולות תלת־ממד באותו סגנון.
ממתין להחלטת נוי: הנוסח על PH₃ במשחק המולקולות ("P יותר אלקטרושלילי"); אישור ההחלטות על תחום (איזון לפי סכום מטענים ופעילות מתכות מסומנים out); בדיקה ידנית של מצגת דוידסון 2e-redox_ions_carbons.
תקלות קטנות ידועות: בכמה הסברים שמשלבים עברית ואנגלית נשארו שיבושי כיווניות; הסרגל התחתון עלול להסתיר את כפתור "הבא" עד שגוללים.
