/* ==========================================================================
   StudyHub — Cloudflare Worker (server.pl porti)
   --------------------------------------------------------------------------
   server.pl, lib/Auth.pm va lib/Store.pm mantig'ini xuddi shu tarzda
   ko'chiradi, shuning uchun frontend (app.js, admin.js) O'ZGARMAYDI:

     * /api/...   — JSON API (parol tekshiruvi, sessiya, materiallar CRUD)
     * /files/... — yuklangan PDF fayllar (faqat ruxsat etilgan nomlar)
     * /admin     — admin.html; qolganlari — statik fayllar (public/)

   Saqlash (R2, binding: FILES) — private/ papkasining bulutdagi o'rniga mos:
     materials.json   — materiallar ro'yxati (birinchi marta data.js dan seed)
     sessions.json    — faol sessiya tokenlari (8 soat)
     failures.json    — login urinishlari (5 xato -> 10 daqiqa taqiq)
     uploads/*.pdf    — yuklangan fayllar (tasodifiy 32 belgili nom)

   Maxfiy kalitlar (Serverda, hech qachon brauzerga yuborilmaydi):
     ADMIN_USERNAME, ADMIN_PASSWORD, SESSION_SECRET

   Imtihon moduli (D1, binding: EXAMS) — R2 dan butunlay alohida:
     schema_meta, exams, exam_questions, exam_attempts, exam_answers
     Sxema `ensureSchema()` bilan idempotent yaratiladi (SCHEMA_VERSION).
     To'g'ri javoblar (`correct_index`) faqat D1 da qoladi — talaba API'siga
     hech qachon qaytarilmaydi.
   ========================================================================== */

const COOKIE_NAME = 'sh_session';
const TTL = 8 * 3600;              // sessiya muddati: 8 soat (Auth.pm)
const MAX_FAIL = 5;                // 5 xato urinishdan keyin ...
const BLOCK_SECS = 600;            // ... 10 daqiqa kirish taqiqlanadi
const MAX_PDF_SIZE = 10 * 1024 * 1024;   // 10 MB (Store.pm)
const MAX_BODY = 20 * 1024 * 1024;       // 20 MB dan ortiq so'rov yo'q

const K_MATERIALS = 'materials.json';
const K_SESSIONS = 'sessions.json';
const K_FAILS = 'failures.json';
const K_UPLOADS = 'uploads/';

// Ochiq statik fayllar faqat shu kengaytmalar bilan (server.pl %OPEN_EXT)
const OPEN_EXT = new Set(['html', 'css', 'js', 'svg', 'png', 'jpg', 'webp', 'gif', 'ico', 'txt']);

const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
};

// --- D1 (EXAMS) konstantalari ----------------------------------------------
const SCHEMA_VERSION = 1;              // schema_meta dagi kutilgan versiya
const SCHEMA_RETRY_ATTEMPTS = 3;       // vaqtinchalik D1 xatolarida qayta urinish
const D1_TABLES = [
  'schema_meta', 'exams', 'exam_questions', 'exam_attempts', 'exam_answers',
];

/* ------------------------------- Javoblar -------------------------------- */

function withSec(headers) {
  return Object.assign({}, headers, SEC_HEADERS);
}

function textRes(status, body, type) {
  return new Response(body, {
    status: status,
    headers: withSec({
      'Content-Type': type || 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    }),
  });
}

function jsonRes(status, data, extra) {
  return new Response(JSON.stringify(data), {
    status: status,
    headers: withSec(Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    }, extra || {})),
  });
}

/* ------------------------------ Yordamchilar ----------------------------- */

function hexOf(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

function randomHex(byteCount) {
  return hexOf(crypto.getRandomValues(new Uint8Array(byteCount)));
}

// Timing-safe matn solishtirish (Auth.pm::_same)
function sameText(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmacHex(message, secret) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return hexOf(new Uint8Array(sig));
}

function nowStamp() {
  return new Date().toISOString().slice(0, 19);   // "YYYY-MM-DDTHH:MM:SS"
}

function nowSecs() {
  return Math.floor(Date.now() / 1000);
}

/* ==========================================================================
   D1 (EXAMS) — imtihon sxemasi
   --------------------------------------------------------------------------
   Platformada SQL console yo'q: baza bilan ishlashning yagona yo'li —
   Worker kodi. Shuning uchun sxema `CREATE TABLE IF NOT EXISTS` bilan
   idempotent yaratiladi, versiya esa `schema_meta` jadvalida saqlanadi.
   Kesh HAR BIR binding uchun alohida (WeakMap); bir vaqtda kelgan so'rovlar
   bitta promise'ni bo'lishadi, xatolikdan keyin kesh tozalanadi.
   Versiya AYNAN SCHEMA_VERSION ga teng bo'lishi shart: yangiroq yoki noma'lum
   versiyada init rad etiladi (eski kod yangi bazani buzmasligi uchun).
   Buzilgan schema_meta (butun son bo'lmagan versiya) — SCHEMA_CORRUPT:
   init 500 qaytaradi, health `schema_corrupt` deb tasniflaydi.
   ========================================================================== */

// Har bir D1 binding uchun alohida kesh: bir nechta muhit/binding bilan
// ishlaganda promise'lar aralashmaydi. WeakMap — binding yo'qolsa, yozuv ham
// yo'qoladi (modul darajasidagi global holat qolmaydi).
const schemaCache = new WeakMap();

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS schema_meta (
     version    INTEGER PRIMARY KEY,
     applied_at TEXT NOT NULL
   )`,

  `CREATE TABLE IF NOT EXISTS exams (
     id               INTEGER PRIMARY KEY AUTOINCREMENT,
     title            TEXT    NOT NULL,
     description      TEXT    NOT NULL DEFAULT '',
     status           TEXT    NOT NULL DEFAULT 'draft'
                      CHECK (status IN ('draft', 'published', 'closed')),
     duration_minutes INTEGER NOT NULL DEFAULT 30
                      CHECK (duration_minutes BETWEEN 1 AND 480),
     created_at       TEXT    NOT NULL,
     updated_at       TEXT    NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_exams_status ON exams (status)`,

  /* SAVOL SAQLASH SHARTNOMASI (kelajakdagi admin API uchun MAJBURIY) —
     D1 bularning bir qismini majburlay olmaydi, shuning uchun tekshiruv
     server kodida bo'lishi shart:
       1. options_json — JSON massiv, 2..10 element; har element trim'dan
          keyin bo'sh bo'lmagan matn (<= 500 belgi). Bu shart bajarilmasa
          savol saqlanmaydi (422).
       2. correct_index — butun son, 0 <= correct_index < options.length.
          Chegaradan tashqari indeks rad etiladi (DDL faqat >= 0 ni biladi).
       3. correct_index HECH QACHON brauzerdan qabul qilinmaydi va hech
          qanday talaba javobiga qaytarilmaydi: u faqat serverda, savol
          yaratilganda/tahrirlanganda yoziladi.
       4. DDL'da `json_valid()` kabi JSON CHECK'lari ATAYLAB ishlatilmadi:
          bu muhitda runtime tekshiruv imkoni yo'q va noto'g'ri funksiya
          butun init'ni yiqitishi mumkin. Shu sababli to'liq moslik
          server-side validatsiyada, DDL esa faqat asosiy chegaralarni beradi. */
  `CREATE TABLE IF NOT EXISTS exam_questions (
     id            INTEGER PRIMARY KEY AUTOINCREMENT,
     exam_id       INTEGER NOT NULL REFERENCES exams (id) ON DELETE CASCADE,
     position      INTEGER NOT NULL CHECK (position >= 1),
     prompt        TEXT    NOT NULL,
     options_json  TEXT    NOT NULL,
     correct_index INTEGER NOT NULL CHECK (correct_index >= 0),
     points        INTEGER NOT NULL DEFAULT 1 CHECK (points BETWEEN 1 AND 100),
     UNIQUE (exam_id, position)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_exam_questions_exam ON exam_questions (exam_id)`,

  // student_surname / student_group — o'quvchini admin ro'yxatida aniqlash uchun.
  // deadline_at — urinish boshida hisoblanadi (exam.duration_minutes keyin
  // o'zgarsa ham muddat siljimaydi); kech topshirishni server shu bo'yicha rad etadi.
  `CREATE TABLE IF NOT EXISTS exam_attempts (
     id              INTEGER PRIMARY KEY AUTOINCREMENT,
     exam_id         INTEGER NOT NULL REFERENCES exams (id) ON DELETE CASCADE,
     student_name    TEXT    NOT NULL,
     student_surname TEXT    NOT NULL DEFAULT '',
     student_group   TEXT    NOT NULL DEFAULT '',
     token           TEXT    NOT NULL UNIQUE,
     status          TEXT    NOT NULL DEFAULT 'in_progress'
                     CHECK (status IN ('in_progress', 'submitted', 'expired')),
     score           INTEGER CHECK (score IS NULL OR score >= 0),
     max_score       INTEGER CHECK (max_score IS NULL OR max_score >= 0),
     started_at      TEXT    NOT NULL,
     deadline_at     TEXT,
     submitted_at    TEXT,
     CHECK (score IS NULL OR max_score IS NULL OR score <= max_score)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_exam_attempts_exam ON exam_attempts (exam_id, status)`,

  `CREATE TABLE IF NOT EXISTS exam_answers (
     id           INTEGER PRIMARY KEY AUTOINCREMENT,
     attempt_id   INTEGER NOT NULL REFERENCES exam_attempts (id) ON DELETE CASCADE,
     question_id  INTEGER NOT NULL REFERENCES exam_questions (id) ON DELETE CASCADE,
     chosen_index INTEGER CHECK (chosen_index IS NULL OR chosen_index >= 0),
     is_correct   INTEGER NOT NULL DEFAULT 0 CHECK (is_correct IN (0, 1)),
     answered_at  TEXT    NOT NULL,
     UNIQUE (attempt_id, question_id)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_exam_answers_attempt ON exam_answers (attempt_id)`,
];

function errText(err) {
  return err && err.message ? String(err.message) : String(err);
}

// Xato turlarini ajratish uchun kodlar: D1_MISSING, SCHEMA_VERSION_MISMATCH,
// SCHEMA_CORRUPT, SCHEMA_INIT_FAILED.
function schemaError(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

// schema_meta mavjud, lekin versiya qiymati ishonchsiz (butun son emas):
// bu "eski" ham, "yangi" ham emas — admin aralashuvi kerak.
function schemaCorrupt(detail) {
  return schemaError(
    'SCHEMA_CORRUPT',
    detail || 'Sxema holati buzilgan (schema_meta versiyasi)'
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Jadvallar ro'yxati (faqat o'qish).
async function listTables(binding) {
  const res = await binding
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all();
  const rows = (res && res.results) || [];
  return rows.map((row) => String(row.name));
}

// schema_meta holati — to'rt xil, hech qachon `null` bilan aralashtirilmaydi:
//   absent  — jadval yo'q (oddiy bo'sh baza)
//   empty   — jadval bor, yozuv yo'q (yarim qolgan init)
//   ok      — versiya butun son
//   corrupt — versiya qiymati o'qilmaydi yoki butun son emas
async function readSchemaState(binding, names) {
  if (names.indexOf('schema_meta') === -1) return { state: 'absent', version: null };

  const row = await binding
    .prepare('SELECT MAX(version) AS version FROM schema_meta')
    .first();

  if (!row || row.version === null || row.version === undefined) {
    return { state: 'empty', version: 0 };
  }

  const version = Number(row.version);
  if (!Number.isInteger(version) || version < 0) {
    return { state: 'corrupt', version: null };
  }

  return { state: 'ok', version: version };
}

// Sxemani yaratish: har bir DDL alohida bajariladi (qaysi biri yiqilganini
// bilish uchun), vaqtinchalik xatoda kichik kutish bilan qayta uriniladi.
async function bootstrapSchema(binding) {
  let lastErr = null;

  for (let attempt = 1; attempt <= SCHEMA_RETRY_ATTEMPTS; attempt++) {
    try {
      // 1) Oldindan tekshiruv: buzuq yoki yangiroq sxemaga HECH NARSA yozmaymiz.
      //    Bu eski kodning yangi bazani buzishining oldini oladi.
      const before = await readSchemaState(binding, await listTables(binding));

      if (before.state === 'corrupt') {
        throw schemaCorrupt(
          "schema_meta dagi versiya butun son emas — baza holati qo'lda tekshirilishi kerak"
        );
      }
      if (before.state === 'ok' && before.version > SCHEMA_VERSION) {
        throw schemaError(
          'SCHEMA_VERSION_MISMATCH',
          'Baza sxemasi yangiroq: ' + before.version + ' > ' + SCHEMA_VERSION
        );
      }

      // 2) Faqat qo'shuvchi DDL (IF NOT EXISTS) — mavjud jadval/larni o'zgartirmaydi.
      for (const statement of SCHEMA_STATEMENTS) {
        await binding.prepare(statement).run();
      }

      // 3) Versiya yozuvi faqat bir marta qo'shiladi (parallel izolyatlarga chidamli)
      await binding
        .prepare('INSERT OR IGNORE INTO schema_meta (version, applied_at) VALUES (?, ?)')
        .bind(SCHEMA_VERSION, nowStamp())
        .run();

      // 4) Yakuniy tekshiruv: holat 'ok' va versiya AYNAN SCHEMA_VERSION bo'lishi shart.
      const after = await readSchemaState(binding, await listTables(binding));

      if (after.state !== 'ok') {
        throw schemaCorrupt(
          'Yozuvdan keyin schema_meta holati kutilganidek emas: ' + after.state
        );
      }
      if (after.version > SCHEMA_VERSION) {
        throw schemaError(
          'SCHEMA_VERSION_MISMATCH',
          'Sxema versiyasi mos emas: ' + after.version + ' != ' + SCHEMA_VERSION
        );
      }
      if (after.version < SCHEMA_VERSION) {
        throw schemaCorrupt(
          'Versiya yozuvdan keyin ham eski: ' + after.version + ' < ' + SCHEMA_VERSION
        );
      }
      return after.version;
    } catch (err) {
      lastErr = err;
      // Buzuq sxema yoki versiya nomuvofiqligida takroriy urinish foydasiz.
      if (err && (err.code === 'SCHEMA_VERSION_MISMATCH' || err.code === 'SCHEMA_CORRUPT')) {
        throw err;
      }
      if (attempt < SCHEMA_RETRY_ATTEMPTS) await sleep(150 * attempt);
    }
  }

  throw lastErr || schemaError('SCHEMA_INIT_FAILED', 'Sxema tayyorlanmadi');
}

// Binding'ni tekshirib olish: yo'q bo'lsa aniq D1_MISSING xatosi.
function schemaBinding(env) {
  const binding = env ? env.EXAMS : null;
  if (!binding || typeof binding !== 'object') {
    throw schemaError('D1_MISSING', 'Imtihon bazasi (D1 EXAMS) ulanmagan');
  }
  return binding;
}

// Shu binding uchun promise keshi: parallel so'rovlar bitta ishni kutadi,
// xatolikdan keyin yozuv o'chiriladi — keyingi so'rov yangidan urinadi.
async function ensureSchema(env) {
  const binding = schemaBinding(env);

  let pending = schemaCache.get(binding);
  if (!pending) {
    pending = bootstrapSchema(binding).catch((err) => {
      schemaCache.delete(binding);
      throw err;
    });
    schemaCache.set(binding, pending);
  }
  return pending;
}

// Diagnostika (faqat o'qish — hech narsa yozmaydi). `status` qiymatlari:
//   ready            — jadvallar to'liq, versiya AYNAN SCHEMA_VERSION
//   needs_init       — ayrim jadvallar yo'q (init yordam beradi)
//   needs_upgrade    — versiya eski (init qo'shimcha obyektlar qo'shadi)
//   version_mismatch — baza yangiroq/noma'lum: init RAD ETILADI (409)
//   schema_corrupt   — schema_meta versiyasi butun son emas: init RAD ETILADI (500)
async function examHealth(env) {
  if (!env || !env.EXAMS) {
    return jsonRes(503, {
      ok: false,
      d1: false,
      status: 'd1_missing',
      error: 'Imtihon bazasi (D1 EXAMS) ulanmagan',
    });
  }

  try {
    const names = await listTables(env.EXAMS);

    const present = D1_TABLES.filter((t) => names.indexOf(t) !== -1);
    const missing = D1_TABLES.filter((t) => names.indexOf(t) === -1);
    const schema = await readSchemaState(env.EXAMS, names);

    // Tartib muhim: corrupt > version_mismatch > needs_init > needs_upgrade > ready.
    let status = 'ready';
    if (schema.state === 'corrupt') status = 'schema_corrupt';
    else if (schema.state === 'ok' && schema.version > SCHEMA_VERSION) status = 'version_mismatch';
    else if (missing.length > 0 || schema.state === 'absent' || schema.state === 'empty') status = 'needs_init';
    else if (schema.version < SCHEMA_VERSION) status = 'needs_upgrade';

    const body = {
      ok: status === 'ready',
      d1: true,
      status: status,
      schemaState: schema.state,
      schemaVersion: schema.state === 'ok' ? schema.version : null,
      expectedVersion: SCHEMA_VERSION,
      tables: present,
      missing: missing,
      // Init FAQAT shu ikki holatda yordam beradi; corrupt va mismatch da yo'q.
      needsInit: status === 'needs_init' || status === 'needs_upgrade',
    };

    if (status === 'schema_corrupt') {
      body.error = 'Sxema holati buzilgan (schema_meta) — init uni tuzatmaydi';
      body.detail = "schema_meta dagi versiya butun son emas yoki o'qilmadi; qo'lda tekshirish kerak";
    }

    return jsonRes(200, body);
  } catch (err) {
    return jsonRes(503, {
      ok: false,
      d1: true,
      status: 'error',
      error: 'D1 javob bermadi',
      detail: errText(err),
    });
  }
}

/* ==========================================================================
   IMTIHON ADMIN CRUD (D1 EXAMS)
   --------------------------------------------------------------------------
   Faqat admin sessiyasi (sh_session) bilan ishlaydi:
     * GET yo'llari uchun admin tekshiruvi handleApi ichida (health kabi);
     * POST/PUT/DELETE uchun umumiy Origin (CSRF) + admin guard'i ishlaydi.
   SQL faqat parametrli binding bilan yoziladi: foydalanuvchi qiymati hech
   qachon so'rov matniga qo'shilmaydi. `correct_index` (to'g'ri javob) faqat
   shu admin API'sida qaytariladi — talaba API'siga hech qachon chiqmaydi.
   Xatoliklarda faqat tayyor xabar qaytariladi (stack trace emas).
   ========================================================================== */

const EXAM_STATUSES = new Set(['draft', 'published', 'closed']);
const EXAM_TITLE_MIN = 3;
const EXAM_TITLE_MAX = 200;
const EXAM_DESC_MAX = 2000;
const EXAM_DURATION_MIN = 1;
const EXAM_DURATION_MAX = 480;
const QUESTION_PROMPT_MAX = 2000;
const QUESTION_OPTIONS_MIN = 2;
const QUESTION_OPTIONS_MAX = 10;
const QUESTION_OPTION_MAX = 500;
const QUESTION_POINTS_MIN = 1;
const QUESTION_POINTS_MAX = 100;

// Serverda yaratilgan ISO vaqt (created_at / updated_at)
function nowIso() {
  return new Date().toISOString();
}

function textLen(value) {
  return Array.from(value).length;
}

// HTML teglarini olib tashlaymiz (admin panel matnni innerHTML bilan chizadi).
function stripTags(value) {
  return String(value).replace(/<[^>]*>/g, '');
}

// Butun sonni qabul qilamiz (JSON number yoki raqamli matn). Boshqa hollarda null.
function intOrNull(value) {
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value === 'string' && /^-?\d{1,9}$/.test(value.trim())) return Number(value.trim());
  return null;
}

function hasField(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function examDb(env) {
  const db = env ? env.EXAMS : null;
  return db && typeof db.prepare === 'function' ? db : null;
}

function d1Missing() {
  return jsonRes(503, { ok: false, error: 'Imtihon bazasi (D1 EXAMS) ulanmagan' });
}

function badFields(errors) {
  return jsonRes(400, { error: "Ma'lumotlar noto'g'ri", fields: errors });
}

function noContent() {
  return new Response(null, { status: 204, headers: withSec({ 'Cache-Control': 'no-store' }) });
}

/* ---------------------------- Qator -> obyekt ---------------------------- */

function examRecord(row) {
  return {
    id: Number(row.id),
    title: String(row.title),
    description: row.description === null || row.description === undefined ? '' : String(row.description),
    status: String(row.status),
    duration_minutes: Number(row.duration_minutes),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

// Admin ko'rinishi: `correct_index` shu yerda (faqat admin uchun).
function questionRecord(row) {
  let options = [];
  try {
    const parsed = JSON.parse(String(row.options_json));
    if (Array.isArray(parsed)) options = parsed.map((v) => String(v));
  } catch (err) {
    options = [];
  }
  return {
    id: Number(row.id),
    exam_id: Number(row.exam_id),
    position: Number(row.position),
    prompt: String(row.prompt),
    options: options,
    correct_index: Number(row.correct_index),
    points: Number(row.points),
  };
}

function questionRecords(rows) {
  return (rows || []).map(questionRecord);
}

// Talaba ko'rinishi: FAQAT oq ro'yxat maydonlar. `correct_index` (javob kaliti)
// bu yerga hech qachon qo'shilmaydi — talaba API'si faqat shu serializerdan
// foydalanishi shart. Maydonlar ataylab birma-bir sanab o'tilgan: yangi maydon
// `questionRecord()` ga qo'shilsa ham u o'z-o'zidan talabaga oqib chiqmaydi.
function studentQuestionRecord(row) {
  const admin = questionRecord(row);
  return {
    id: admin.id,
    position: admin.position,
    prompt: admin.prompt,
    options: admin.options,
    points: admin.points,
  };
}

/* ------------------------------ Validatsiya ------------------------------ */

// partial=false — yaratish (majburiy maydonlar + standart qiymatlar)
// partial=true  — tahrirlash (faqat yuborilgan maydonlar)
function parseExamInput(body, partial) {
  const errors = {};
  const fields = {};

  if (!partial || hasField(body, 'title')) {
    const title = typeof body.title === 'string' ? stripTags(body.title).trim() : '';
    if (textLen(title) < EXAM_TITLE_MIN) {
      errors.title = 'Sarlavha kamida 3 belgidan iborat bo\'lishi kerak';
    } else if (textLen(title) > EXAM_TITLE_MAX) {
      errors.title = 'Sarlavha 200 belgidan oshmasligi kerak';
    } else {
      fields.title = title;
    }
  }

  if (!partial || hasField(body, 'description')) {
    if (body.description === null || body.description === undefined) {
      if (!partial) fields.description = '';
    } else if (typeof body.description !== 'string') {
      errors.description = 'Tavsif matn bo\'lishi kerak';
    } else {
      const description = stripTags(body.description).trim();
      if (textLen(description) > EXAM_DESC_MAX) {
        errors.description = 'Tavsif 2000 belgidan oshmasligi kerak';
      } else {
        fields.description = description;
      }
    }
  }

  if (!partial || hasField(body, 'duration_minutes')) {
    if (body.duration_minutes === null || body.duration_minutes === undefined) {
      if (!partial) fields.duration_minutes = 30;      // schema_meta standart qiymati
    } else {
      const duration = intOrNull(body.duration_minutes);
      if (duration === null || duration < EXAM_DURATION_MIN || duration > EXAM_DURATION_MAX) {
        errors.duration_minutes = "Davomiylik 1–480 daqiqa oralig'idagi butun son bo'lishi kerak";
      } else {
        fields.duration_minutes = duration;
      }
    }
  }

  if (hasField(body, 'status')) {
    const status = typeof body.status === 'string' ? body.status.trim() : '';
    if (!EXAM_STATUSES.has(status)) {
      errors.status = "Holat faqat draft, published yoki closed bo'lishi mumkin";
    } else {
      fields.status = status;
    }
  } else if (!partial) {
    fields.status = 'draft';
  }

  return { fields: fields, errors: errors };
}

function parseQuestionInput(body, partial) {
  const errors = {};
  const fields = {};

  if (!partial || hasField(body, 'prompt')) {
    const prompt = typeof body.prompt === 'string' ? stripTags(body.prompt).trim() : '';
    if (!prompt) {
      errors.prompt = 'Savol matni kiritilmadi';
    } else if (textLen(prompt) > QUESTION_PROMPT_MAX) {
      errors.prompt = 'Savol matni 2000 belgidan oshmasligi kerak';
    } else {
      fields.prompt = prompt;
    }
  }

  if (!partial || hasField(body, 'options')) {
    const raw = body.options;
    if (!Array.isArray(raw)) {
      errors.options = 'Variantlar massivi yuborilmadi';
    } else if (raw.length < QUESTION_OPTIONS_MIN || raw.length > QUESTION_OPTIONS_MAX) {
      errors.options = "2 dan 10 tagacha variant bo'lishi kerak";
    } else {
      const options = [];
      let bad = false;
      for (const item of raw) {
        if (typeof item !== 'string') { bad = true; break; }
        const value = stripTags(item).trim();
        if (!value || textLen(value) > QUESTION_OPTION_MAX) { bad = true; break; }
        options.push(value);
      }
      if (bad) errors.options = "Har bir variant 1–500 belgi matn bo'lishi kerak";
      else fields.options = options;
    }
  }

  if (!partial || hasField(body, 'correct_index')) {
    const index = intOrNull(body.correct_index);
    if (index === null || index < 0) {
      errors.correct_index = "To'g'ri javob indeksi 0 dan boshlangan butun son bo'lishi kerak";
    } else if (fields.options && index >= fields.options.length) {
      errors.correct_index = "To'g'ri javob indeksi variantlar sonidan kichik bo'lishi kerak";
    } else {
      fields.correct_index = index;     // yuqori chegara handlerda tekshiriladi
    }
  }

  if (!partial || hasField(body, 'points')) {
    if (body.points === null || body.points === undefined) {
      if (!partial) fields.points = 1;
    } else {
      const points = intOrNull(body.points);
      if (points === null || points < QUESTION_POINTS_MIN || points > QUESTION_POINTS_MAX) {
        errors.points = "Ball 1–100 oralig'idagi butun son bo'lishi kerak";
      } else {
        fields.points = points;
      }
    }
  }

  if (hasField(body, 'position')) {
    const position = intOrNull(body.position);
    if (position === null || position < 1) {
      errors.position = "Tartib 1 yoki undan katta butun son bo'lishi kerak";
    } else {
      fields.position = position;
    }
  }

  return { fields: fields, errors: errors };
}

/* ------------------------------ DB yordamchi ----------------------------- */

const EXAM_COLUMNS = 'id, title, description, status, duration_minutes, created_at, updated_at';
const QUESTION_COLUMNS = 'id, exam_id, position, prompt, options_json, correct_index, points';

async function findExam(db, id) {
  return await db.prepare('SELECT ' + EXAM_COLUMNS + ' FROM exams WHERE id = ?').bind(id).first();
}

async function findQuestion(db, id) {
  return await db.prepare('SELECT ' + QUESTION_COLUMNS + ' FROM exam_questions WHERE id = ?').bind(id).first();
}

async function touchExam(db, examId, stamp) {
  await db.prepare('UPDATE exams SET updated_at = ? WHERE id = ?').bind(stamp, examId).run();
}

function lockedExamMessage() {
  return "E'lon qilingan yoki yopilgan imtihon savollarini o'zgartirib bo'lmaydi";
}

/* ------------------------------- Imtihonlar ----------------------------- */

async function examList(env) {
  const db = examDb(env);
  if (!db) return d1Missing();

  const res = await db.prepare(
    'SELECT e.id, e.title, e.description, e.status, e.duration_minutes, e.created_at, e.updated_at, ' +
    '(SELECT COUNT(*) FROM exam_questions q WHERE q.exam_id = e.id) AS question_count ' +
    'FROM exams e ORDER BY e.id DESC'
  ).all();

  const exams = ((res && res.results) || []).map((row) => {
    const item = examRecord(row);
    item.question_count = Number(row.question_count) || 0;
    return item;
  });

  return jsonRes(200, { exams: exams });
}

async function examDetail(env, id) {
  const db = examDb(env);
  if (!db) return d1Missing();

  const exam = await findExam(db, id);
  if (!exam) return jsonRes(404, { error: 'Imtihon topilmadi' });

  const res = await db.prepare(
    'SELECT ' + QUESTION_COLUMNS + ' FROM exam_questions WHERE exam_id = ? ORDER BY position ASC, id ASC'
  ).bind(id).all();

  return jsonRes(200, { exam: examRecord(exam), questions: questionRecords(res && res.results) });
}

async function examCreate(env, body) {
  const db = examDb(env);
  if (!db) return d1Missing();

  const parsed = parseExamInput(body, false);
  if (Object.keys(parsed.errors).length) return badFields(parsed.errors);

  // Yangi imtihonda hali savol yo'q -> darhol published qilib bo'lmaydi.
  if (parsed.fields.status !== 'draft') {
    return jsonRes(409, {
      error: "Yangi imtihon faqat draft holatida yaratiladi. Savol qo'shgandan so'ng uni published qiling.",
    });
  }

  const stamp = nowIso();
  const inserted = await db.prepare(
    'INSERT INTO exams (title, description, status, duration_minutes, created_at, updated_at) ' +
    'VALUES (?, ?, ?, ?, ?, ?)'
  ).bind(
    parsed.fields.title,
    parsed.fields.description,
    'draft',
    parsed.fields.duration_minutes,
    stamp,
    stamp
  ).run();

  const id = Number(inserted && inserted.meta ? inserted.meta.last_row_id : 0);
  const exam = id ? await findExam(db, id) : null;
  if (!exam) return jsonRes(500, { error: 'Imtihon saqlanmadi' });

  return jsonRes(201, { exam: examRecord(exam) });
}

async function examUpdate(env, id, body) {
  const db = examDb(env);
  if (!db) return d1Missing();

  const exam = await findExam(db, id);
  if (!exam) return jsonRes(404, { error: 'Imtihon topilmadi' });

  const parsed = parseExamInput(body, true);
  if (Object.keys(parsed.errors).length) return badFields(parsed.errors);
  const fields = parsed.fields;
  const from = String(exam.status);
  const target = hasField(fields, 'status') ? fields.status : null;
  const switching = Boolean(target && target !== from);

  // Holat o'tishlari: draft -> published/closed, published -> closed.
  // Yopilgan imtihon qulflanadi; e'lon qilingan imtihonni draft'ga qaytarish
  // savollarni tahrirlash eshigini ochardi — shuning uchun rad etiladi.
  if (switching) {
    if (from === 'closed') {
      return jsonRes(409, { error: "Yopilgan imtihon holatini o'zgartirib bo'lmaydi" });
    }
    if (from === 'published' && target === 'draft') {
      return jsonRes(409, {
        error: "E'lon qilingan imtihonni draft holatiga qaytarib bo'lmaydi — uni yoping (closed)",
      });
    }
  }

  const stamp = nowIso();

  if (switching && target === 'published') {
    // ATOMAR publish: savol borligi va holat bitta UPDATE shartida tekshiriladi.
    // Shu bilan "savol soni tekshirildi -> keyin savol o'chirildi -> savolsiz
    // published" poygasi yo'qoladi (D1 bayonotlarni ketma-ket bajaradi).
    const changed = await db.prepare(
      'UPDATE exams SET status = ?, updated_at = ? ' +
      'WHERE id = ? AND status = ? ' +
      'AND EXISTS (SELECT 1 FROM exam_questions WHERE exam_id = ?)'
    ).bind('published', stamp, id, from, id).run();

    if (Number(changed && changed.meta ? changed.meta.changes : 0) < 1) {
      const current = await findExam(db, id);
      if (!current) return jsonRes(404, { error: 'Imtihon topilmadi' });
      if (String(current.status) !== from) {
        return jsonRes(409, {
          error: "Imtihon holati parallel ravishda o'zgargan — qayta yuklab, qaytadan urinib ko'ring",
        });
      }
      return jsonRes(409, {
        error: "Kamida bitta savol qo'shilmasa imtihonni e'lon qilib bo'lmaydi",
      });
    }
  } else if (switching) {
    // draft -> closed (savol talab qilinmaydi). Boshqa o'tishlar yuqorida rad etilgan.
    await db.prepare(
      'UPDATE exams SET status = ?, updated_at = ? WHERE id = ? AND status = ?'
    ).bind(target, stamp, id, from).run();
  }

  const otherKeys = ['title', 'description', 'duration_minutes'].filter((k) => hasField(fields, k));
  if (otherKeys.length) {
    const values = otherKeys.map((k) => fields[k]);
    values.push(stamp);
    values.push(id);
    await db.prepare(
      'UPDATE exams SET ' + otherKeys.map((k) => k + ' = ?').join(', ') + ', updated_at = ? WHERE id = ?'
    ).bind(...values).run();
  }

  const updated = await findExam(db, id);
  if (!updated) return jsonRes(404, { error: 'Imtihon topilmadi' });
  return jsonRes(200, { exam: examRecord(updated) });
}

async function examDelete(env, id) {
  const db = examDb(env);
  if (!db) return d1Missing();

  const exam = await findExam(db, id);
  if (!exam) return jsonRes(404, { error: 'Imtihon topilmadi' });

  // ATOMAR o'chirish: urinishlar yo'qligi alohida COUNT'da emas, DELETE'ning
  // shartida tekshiriladi. COUNT -> DELETE oralig'idagi poyga yo'qoladi:
  // D1 bayonotni ketma-ket bajaradi, shuning uchun ayni paytda yaratilgan
  // urinish yo o'chirishdan oldin (o'chirish rad etiladi), yo keyin paydo
  // bo'ladi (u holda imtihon yo'q -> FK xatosi, ma'lumot yo'qolmaydi).
  // `exam_attempts.exam_id` FK CASCADE bo'lgani uchun DB o'zi to'sqinlik
  // qilmaydi — himoya shu shartning o'zida.
  const [removed] = await db.batch([
    db.prepare(
      'DELETE FROM exams WHERE id = ? ' +
      'AND NOT EXISTS (SELECT 1 FROM exam_attempts WHERE exam_id = ?)'
    ).bind(id, id),
    // FK CASCADE ishlamay qolgan muhit uchun zaxira: savollar faqat imtihon
    // haqiqatan o'chgan bo'lsa tozalanadi (urinishlar sababli rad etilganda
    // imtihon joyida qoladi va bu bayonot hech narsa qilmaydi).
    db.prepare(
      'DELETE FROM exam_questions WHERE exam_id = ? ' +
      'AND NOT EXISTS (SELECT 1 FROM exams WHERE id = ?)'
    ).bind(id, id),
  ]);

  const changes = Number(removed && removed.meta ? removed.meta.changes : 0);
  if (changes < 1) {
    // Nega o'chmadi: urinishlar bormi yoki imtihon parallel o'chirilganmi?
    const still = await findExam(db, id);
    if (!still) return jsonRes(404, { error: 'Imtihon topilmadi' });
    return jsonRes(409, {
      error: "Bu imtihonda talabalar urinishlari mavjud. Tarixni yo'qotmaslik uchun o'chirish rad etildi — imtihonni 'closed' holatiga o'tkazing.",
    });
  }

  return noContent();
}

/* -------------------------------- Savollar ------------------------------- */

async function questionCreate(env, examId, body) {
  const db = examDb(env);
  if (!db) return d1Missing();

  const exam = await findExam(db, examId);
  if (!exam) return jsonRes(404, { error: 'Imtihon topilmadi' });
  if (String(exam.status) !== 'draft') return jsonRes(409, { error: lockedExamMessage() });

  const parsed = parseQuestionInput(body, false);
  if (Object.keys(parsed.errors).length) return badFields(parsed.errors);
  const fields = parsed.fields;

  if (fields.correct_index >= fields.options.length) {
    return badFields({ correct_index: "To'g'ri javob indeksi variantlar sonidan kichik bo'lishi kerak" });
  }

  let position = fields.position;
  if (!position) {
    const row = await db.prepare(
      'SELECT COALESCE(MAX(position), 0) AS n FROM exam_questions WHERE exam_id = ?'
    ).bind(examId).first();
    position = (Number(row && row.n ? row.n : 0)) + 1;
  } else {
    const clash = await db.prepare(
      'SELECT id FROM exam_questions WHERE exam_id = ? AND position = ?'
    ).bind(examId, position).first();
    if (clash) return jsonRes(409, { error: 'Bu tartibda savol allaqachon mavjud' });
  }

  let inserted;
  try {
    inserted = await db.prepare(
      'INSERT INTO exam_questions (exam_id, position, prompt, options_json, correct_index, points) ' +
      'VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(
      examId,
      position,
      fields.prompt,
      JSON.stringify(fields.options),
      fields.correct_index,
      fields.points
    ).run();
  } catch (err) {
    // Parallel so'rov orasida `position` band bo'lib qolgan bo'lishi mumkin:
    // UNIQUE (exam_id, position) buziladi. Xato matniga tayanmaymiz — holatni
    // qayta o'qib, aynan takroriy tartib ekaniga ishonch hosil qilamiz.
    const taken = await db.prepare(
      'SELECT id FROM exam_questions WHERE exam_id = ? AND position = ?'
    ).bind(examId, position).first();
    if (taken) return jsonRes(409, { error: 'Bu tartibda savol allaqachon mavjud' });
    throw err;      // boshqa DB xatosi -> 500 (safeExamRoute)
  }

  const id = Number(inserted && inserted.meta ? inserted.meta.last_row_id : 0);
  await touchExam(db, examId, nowIso());

  const question = id ? await findQuestion(db, id) : null;
  if (!question) return jsonRes(500, { error: 'Savol saqlanmadi' });

  return jsonRes(201, { question: questionRecord(question) });
}

async function questionUpdate(env, questionId, body) {
  const db = examDb(env);
  if (!db) return d1Missing();

  const question = await findQuestion(db, questionId);
  if (!question) return jsonRes(404, { error: 'Savol topilmadi' });

  const examId = Number(question.exam_id);
  const exam = await findExam(db, examId);
  if (!exam) return jsonRes(404, { error: 'Imtihon topilmadi' });
  if (String(exam.status) !== 'draft') return jsonRes(409, { error: lockedExamMessage() });

  const parsed = parseQuestionInput(body, true);
  if (Object.keys(parsed.errors).length) return badFields(parsed.errors);
  const fields = parsed.fields;

  // correct_index chegarasi: yangi variantlar bo'lmasa — mavjudlari bo'yicha.
  if (hasField(fields, 'correct_index')) {
    const limit = hasField(fields, 'options')
      ? fields.options.length
      : questionRecord(question).options.length;
    if (fields.correct_index >= limit) {
      return badFields({ correct_index: "To'g'ri javob indeksi variantlar sonidan kichik bo'lishi kerak" });
    }
  } else if (hasField(fields, 'options') && Number(question.correct_index) >= fields.options.length) {
    // Variantlar qisqartirildi, lekin correct_index yuborilmadi: eski indeks
    // endi chegaradan tashqarida qolardi — saqlashni rad etamiz.
    return badFields({
      correct_index: "Yangi variantlar soni mavjud to'g'ri javob indeksidan kichik — correct_index ni ham yuboring",
    });
  }

  if (hasField(fields, 'position') && fields.position !== Number(question.position)) {
    const clash = await db.prepare(
      'SELECT id FROM exam_questions WHERE exam_id = ? AND position = ? AND id <> ?'
    ).bind(examId, fields.position, questionId).first();
    if (clash) return jsonRes(409, { error: 'Bu tartibda boshqa savol mavjud' });
  }

  const keys = ['prompt', 'options', 'correct_index', 'points', 'position'].filter((k) => hasField(fields, k));
  if (!keys.length) return jsonRes(200, { question: questionRecord(question) });

  const values = keys.map((k) => (k === 'options' ? JSON.stringify(fields.options) : fields[k]));
  values.push(questionId);

  try {
    await db.prepare(
      'UPDATE exam_questions SET ' +
      keys.map((k) => (k === 'options' ? 'options_json' : k) + ' = ?').join(', ') +
      ' WHERE id = ?'
    ).bind(...values).run();
  } catch (err) {
    // `position` parallel ravishda band qilingan bo'lsa UNIQUE buziladi -> 409.
    if (hasField(fields, 'position')) {
      const taken = await db.prepare(
        'SELECT id FROM exam_questions WHERE exam_id = ? AND position = ? AND id <> ?'
      ).bind(examId, fields.position, questionId).first();
      if (taken) return jsonRes(409, { error: 'Bu tartibda boshqa savol mavjud' });
    }
    throw err;      // boshqa DB xatosi -> 500 (safeExamRoute)
  }

  await touchExam(db, examId, nowIso());

  const updated = await findQuestion(db, questionId);
  return jsonRes(200, { question: questionRecord(updated) });
}

async function questionDelete(env, questionId) {
  const db = examDb(env);
  if (!db) return d1Missing();

  const question = await findQuestion(db, questionId);
  if (!question) return jsonRes(404, { error: 'Savol topilmadi' });

  const examId = Number(question.exam_id);
  const exam = await findExam(db, examId);
  if (!exam) return jsonRes(404, { error: 'Imtihon topilmadi' });
  if (String(exam.status) !== 'draft') return jsonRes(409, { error: lockedExamMessage() });

  // ATOMAR o'chirish: javoblar yo'qligi DELETE shartining o'zida tekshiriladi
  // (`exam_answers.question_id` FK CASCADE bo'lgani uchun DB to'smaydi).
  const removed = await db.prepare(
    'DELETE FROM exam_questions WHERE id = ? ' +
    'AND NOT EXISTS (SELECT 1 FROM exam_answers WHERE question_id = ?)'
  ).bind(questionId, questionId).run();

  const changes = Number(removed && removed.meta ? removed.meta.changes : 0);
  if (changes < 1) {
    const still = await findQuestion(db, questionId);
    if (!still) return jsonRes(404, { error: 'Savol topilmadi' });
    return jsonRes(409, {
      error: "Bu savolga talabalar javob bergan — o'chirish rad etildi (javoblar tarixi saqlanadi)",
    });
  }

  await touchExam(db, examId, nowIso());

  return noContent();
}

/* ==========================================================================
   IMTIHON — TALABA API (faqat published imtihonlar)
   --------------------------------------------------------------------------
   Talaba autentifikatsiyasi `sh_session` cookie'si EMAS: har bir urinish
   o'zining tasodifiy `token`i (32 bayt = 64 hex) bilan yuritiladi. Token
   faqat imtihonni boshlaganda BIR MARTA qaytariladi va shundan keyin
   `X-Attempt-Token` o'rniga URL yo'lida ishlatiladi.

   Xavfsizlik qoidalari:
     * `correct_index` bu API'da HECH QACHON qaytarilmaydi — savollar
       `studentQuestionRecord()` orqali, javoblar esa faqat `is_correct`
       bayrog'i bilan beriladi (kalit emas).
     * Baholash faqat serverda: `is_correct` javob saqlanayotganda serverda
       hisoblanadi, yakuniy ball esa SQL yig'indi bilan aniqlanadi.
     * Vaqt serverda: har bir so'rov `deadline_at` bilan solishtiriladi va
       muddat o'tgan bo'lsa urinish avtomatik yakunlanadi.
     * Bir talaba — bitta urinish: tekshiruv INSERT'ning O'ZIDA
       (`WHERE NOT EXISTS`), shuning uchun parallel so'rovlar ham ikkita
       urinish yarata olmaydi.
     * Javob saqlash/yakunlash idempotent: qayta yuborilgan so'rov yangi
       yozuv yaratmaydi (UNIQUE + ON CONFLICT, yakunlashda `status` sharti).
     * Boshqa talabaning urinishi faqat uning tokeni bilan ochiladi.
   ========================================================================== */

const STUDENT_NAME_MIN = 2;
const STUDENT_NAME_MAX = 80;
const STUDENT_GROUP_MAX = 60;

function cleanPerson(value) {
  return stripTags(String(value === null || value === undefined ? '' : value))
    .replace(/\s+/g, ' ')
    .trim();
}

function parseOptionsJson(json) {
  try {
    const parsed = JSON.parse(String(json));
    return Array.isArray(parsed) ? parsed.map((v) => String(v)) : [];
  } catch (err) {
    return [];
  }
}

function remainingSecs(deadlineAt) {
  const ms = Date.parse(String(deadlineAt || ''));
  if (!Number.isFinite(ms)) return 0;
  return Math.max(0, Math.floor((ms - Date.now()) / 1000));
}

function deadlinePassed(deadlineAt) {
  const ms = Date.parse(String(deadlineAt || ''));
  return Number.isFinite(ms) && Date.now() >= ms;
}

// Talabaga ko'rinadigan imtihon maydonlari (javob kaliti yo'q).
function studentExamRecord(row) {
  return {
    id: Number(row.id),
    title: String(row.title),
    description: row.description === null || row.description === undefined ? '' : String(row.description),
    duration_minutes: Number(row.duration_minutes),
    question_count: row.question_count === undefined ? undefined : Number(row.question_count),
    max_score: row.max_score === undefined ? undefined : Number(row.max_score),
  };
}

function attemptPublic(row) {
  return {
    status: String(row.status),
    score: row.score === null || row.score === undefined ? null : Number(row.score),
    max_score: row.max_score === null || row.max_score === undefined ? null : Number(row.max_score),
    started_at: String(row.started_at),
    deadline_at: row.deadline_at ? String(row.deadline_at) : null,
    submitted_at: row.submitted_at ? String(row.submitted_at) : null,
    remaining_seconds: String(row.status) === 'in_progress' ? remainingSecs(row.deadline_at) : 0,
  };
}

async function loadStudentExam(db, examId) {
  return await db.prepare(
    'SELECT e.id, e.title, e.description, e.status, e.duration_minutes, ' +
    '(SELECT COUNT(*) FROM exam_questions q WHERE q.exam_id = e.id) AS question_count, ' +
    '(SELECT COALESCE(SUM(q.points), 0) FROM exam_questions q WHERE q.exam_id = e.id) AS max_score ' +
    'FROM exams e WHERE e.id = ?'
  ).bind(examId).first();
}

async function findAttemptByToken(db, token) {
  return await db.prepare('SELECT * FROM exam_attempts WHERE token = ?').bind(token).first();
}

async function findAttemptById(db, id) {
  return await db.prepare('SELECT * FROM exam_attempts WHERE id = ?').bind(id).first();
}

// Urinish savollari: javoblar LEFT JOIN bilan qo'shiladi.
// withGrading=false — talaba imtihon davomida ko'radigan ko'rinish (is_correct yo'q).
// withGrading=true  — yakunlangan urinish natijasi (is_correct bor, kalit yo'q).
async function attemptQuestions(db, examId, attemptId, withGrading) {
  const res = await db.prepare(
    'SELECT q.id, q.position, q.prompt, q.options_json, q.points, ' +
    'a.chosen_index, a.is_correct, a.answered_at ' +
    'FROM exam_questions q ' +
    'LEFT JOIN exam_answers a ON a.question_id = q.id AND a.attempt_id = ? ' +
    'WHERE q.exam_id = ? ORDER BY q.position ASC, q.id ASC'
  ).bind(attemptId, examId).all();

  return (res.results || []).map((row) => {
    const item = {
      id: Number(row.id),
      position: Number(row.position),
      prompt: String(row.prompt),
      options: parseOptionsJson(row.options_json),
      points: Number(row.points),
      chosen_index: row.chosen_index === null || row.chosen_index === undefined ? null : Number(row.chosen_index),
      answered_at: row.answered_at ? String(row.answered_at) : null,
    };
    if (withGrading) item.is_correct = Number(row.is_correct) === 1;
    return item;
  });
}

// Urinishni yakunlash: ballar FAQAT serverda, SQL yig'indi bilan hisoblanadi.
// Idempotent: `status = 'in_progress'` sharti tufayli ikkinchi chaqiruv hech
// narsani o'zgartirmaydi (parallel submit ham bitta natija beradi).
async function finalizeAttemptRow(db, row) {
  if (String(row.status) !== 'in_progress') return row;

  const totals = await db.prepare(
    'SELECT (SELECT COALESCE(SUM(points), 0) FROM exam_questions WHERE exam_id = ?1) AS max_score, ' +
    '(SELECT COALESCE(SUM(q.points), 0) FROM exam_answers a ' +
    ' JOIN exam_questions q ON q.id = a.question_id ' +
    ' WHERE a.attempt_id = ?2 AND a.is_correct = 1) AS score'
  ).bind(Number(row.exam_id), Number(row.id)).first();

  const score = totals && totals.score !== null ? Number(totals.score) : 0;
  const maxScore = totals && totals.max_score !== null ? Number(totals.max_score) : 0;
  const late = deadlinePassed(row.deadline_at);

  await db.prepare(
    "UPDATE exam_attempts SET status = ?, score = ?, max_score = ?, submitted_at = ? " +
    "WHERE id = ? AND status = 'in_progress'"
  ).bind(late ? 'expired' : 'submitted', score, maxScore, nowIso(), Number(row.id)).run();

  return await findAttemptById(db, Number(row.id));
}

async function attemptResultPayload(db, attempt) {
  const exam = await db.prepare(
    'SELECT id, title, description, duration_minutes FROM exams WHERE id = ?'
  ).bind(Number(attempt.exam_id)).first();

  return {
    attempt: attemptPublic(attempt),
    exam: exam ? studentExamRecord(exam) : null,
    questions: await attemptQuestions(db, Number(attempt.exam_id), Number(attempt.id), true),
  };
}

async function studentExamInfo(env, examId) {
  const db = examDb(env);
  if (!db) return d1Missing();

  const exam = await loadStudentExam(db, examId);
  if (!exam) return jsonRes(404, { error: 'Imtihon topilmadi' });
  if (String(exam.status) !== 'published') {
    return jsonRes(403, { error: 'Bu imtihon talabalar uchun ochiq emas' });
  }
  if (Number(exam.question_count) < 1) {
    return jsonRes(409, { error: "Imtihonda savollar yo'q" });
  }

  return jsonRes(200, { exam: studentExamRecord(exam) });
}

async function studentStart(env, body) {
  const db = examDb(env);
  if (!db) return d1Missing();

  const examId = intOrNull(body.exam_id);
  if (examId === null || examId < 1) {
    return badFields({ exam_id: 'Imtihon ko‘rsatilmagan' });
  }

  const exam = await loadStudentExam(db, examId);
  if (!exam) return jsonRes(404, { error: 'Imtihon topilmadi' });
  if (String(exam.status) !== 'published') {
    return jsonRes(403, { error: 'Bu imtihon talabalar uchun ochiq emas' });
  }
  if (Number(exam.question_count) < 1) {
    return jsonRes(409, { error: "Imtihonda savollar yo'q" });
  }

  const errors = {};
  const first = cleanPerson(body.first_name);
  const last = cleanPerson(body.last_name);
  const group = cleanPerson(body.group);

  if (textLen(first) < STUDENT_NAME_MIN) {
    errors.first_name = 'Ism kamida 2 belgidan iborat bo‘lishi kerak';
  } else if (textLen(first) > STUDENT_NAME_MAX) {
    errors.first_name = 'Ism 80 belgidan oshmasligi kerak';
  }
  if (textLen(last) < STUDENT_NAME_MIN) {
    errors.last_name = 'Familiya kamida 2 belgidan iborat bo‘lishi kerak';
  } else if (textLen(last) > STUDENT_NAME_MAX) {
    errors.last_name = 'Familiya 80 belgidan oshmasligi kerak';
  }
  if (textLen(group) < 1) {
    errors.group = 'Guruhni kiriting';
  } else if (textLen(group) > STUDENT_GROUP_MAX) {
    errors.group = 'Guruh 60 belgidan oshmasligi kerak';
  }
  if (Object.keys(errors).length) return badFields(errors);

  const token = randomHex(32);
  const startedAt = nowIso();
  const deadlineAt = new Date(Date.now() + Number(exam.duration_minutes) * 60000).toISOString();
  const maxScore = Number(exam.max_score || 0);

  // Bir talaba — bitta urinish: tekshiruv AYNAN INSERT ichida bajariladi,
  // shuning uchun parallel ikkita so'rov ham ikkinchi urinish yarata olmaydi.
  const inserted = await db.prepare(
    'INSERT INTO exam_attempts ' +
    '(exam_id, student_name, student_surname, student_group, token, status, started_at, deadline_at, max_score) ' +
    "SELECT ?, ?, ?, ?, ?, 'in_progress', ?, ?, ? " +
    'WHERE NOT EXISTS (SELECT 1 FROM exam_attempts WHERE exam_id = ? ' +
    '  AND lower(trim(student_name)) = lower(trim(?)) ' +
    '  AND lower(trim(student_surname)) = lower(trim(?)) ' +
    '  AND lower(trim(student_group)) = lower(trim(?)))'
  ).bind(
    examId, first, last, group, token, startedAt, deadlineAt, maxScore,
    examId, first, last, group
  ).run();

  const changes = Number(inserted && inserted.meta ? inserted.meta.changes : 0);
  if (changes < 1) {
    return jsonRes(409, {
      error: 'Bu ism, familiya va guruh bilan imtihon allaqachon boshlangan. ' +
        'Takroriy urinish uchun o‘qituvchiga murojaat qiling.',
    });
  }

  const attempt = await findAttemptByToken(db, token);
  return jsonRes(201, {
    token: token,
    attempt: attemptPublic(attempt),
    exam: studentExamRecord(exam),
    questions: await attemptQuestions(db, examId, Number(attempt.id), false),
  });
}

async function studentAttempt(env, token) {
  const db = examDb(env);
  if (!db) return d1Missing();

  const row = await findAttemptByToken(db, token);
  if (!row) return jsonRes(404, { error: 'Urinish topilmadi yoki havola eskirgan' });

  let attempt = row;
  if (String(row.status) === 'in_progress' && deadlinePassed(row.deadline_at)) {
    attempt = await finalizeAttemptRow(db, row);
  }

  const exam = await db.prepare(
    'SELECT id, title, description, duration_minutes FROM exams WHERE id = ?'
  ).bind(Number(attempt.exam_id)).first();

  return jsonRes(200, {
    token: token,
    attempt: attemptPublic(attempt),
    exam: exam ? studentExamRecord(exam) : null,
    questions: await attemptQuestions(db, Number(attempt.exam_id), Number(attempt.id), false),
  });
}

async function studentSaveAnswer(env, token, questionId, body) {
  const db = examDb(env);
  if (!db) return d1Missing();

  const row = await findAttemptByToken(db, token);
  if (!row) return jsonRes(404, { error: 'Urinish topilmadi yoki havola eskirgan' });

  if (String(row.status) !== 'in_progress') {
    return jsonRes(409, {
      error: 'Imtihon allaqachon yakunlangan — javobni o‘zgartirib bo‘lmaydi',
      attempt: attemptPublic(row),
    });
  }

  if (deadlinePassed(row.deadline_at)) {
    const attempt = await finalizeAttemptRow(db, row);
    return jsonRes(409, { error: 'Vaqt tugadi — imtihon yakunlandi', attempt: attemptPublic(attempt) });
  }

  const chosen = intOrNull(body.chosen_index);
  if (chosen === null) return badFields({ chosen_index: 'Javob tanlanmagan' });

  const question = await db.prepare(
    'SELECT id, exam_id, options_json, correct_index FROM exam_questions WHERE id = ?'
  ).bind(questionId).first();

  if (!question || Number(question.exam_id) !== Number(row.exam_id)) {
    return jsonRes(404, { error: 'Savol topilmadi' });
  }

  const options = parseOptionsJson(question.options_json);
  if (chosen < 0 || chosen >= options.length) {
    return badFields({ chosen_index: 'Bunday variant mavjud emas' });
  }

  // Baholash faqat serverda: to'g'ri javob indeksi hech qachon javobga qo'shilmaydi.
  const isCorrect = chosen === Number(question.correct_index) ? 1 : 0;
  const at = nowIso();

  await db.prepare(
    'INSERT INTO exam_answers (attempt_id, question_id, chosen_index, is_correct, answered_at) ' +
    'VALUES (?, ?, ?, ?, ?) ' +
    'ON CONFLICT (attempt_id, question_id) DO UPDATE SET ' +
    'chosen_index = excluded.chosen_index, is_correct = excluded.is_correct, ' +
    'answered_at = excluded.answered_at'
  ).bind(Number(row.id), questionId, chosen, isCorrect, at).run();

  return jsonRes(200, {
    ok: true,
    question_id: questionId,
    chosen_index: chosen,
    answered_at: at,
    remaining_seconds: remainingSecs(row.deadline_at),
  });
}

async function studentSubmit(env, token) {
  const db = examDb(env);
  if (!db) return d1Missing();

  const row = await findAttemptByToken(db, token);
  if (!row) return jsonRes(404, { error: 'Urinish topilmadi yoki havola eskirgan' });

  const attempt = await finalizeAttemptRow(db, row);   // idempotent
  return jsonRes(200, await attemptResultPayload(db, attempt));
}

async function studentResult(env, token) {
  const db = examDb(env);
  if (!db) return d1Missing();

  const row = await findAttemptByToken(db, token);
  if (!row) return jsonRes(404, { error: 'Urinish topilmadi yoki havola eskirgan' });

  if (String(row.status) === 'in_progress') {
    if (!deadlinePassed(row.deadline_at)) {
      return jsonRes(409, { error: 'Imtihon hali yakunlanmagan' });
    }
    const attempt = await finalizeAttemptRow(db, row);
    return jsonRes(200, await attemptResultPayload(db, attempt));
  }

  return jsonRes(200, await attemptResultPayload(db, row));
}

// Talaba API'si: `sh_session` bu yerda UMUMAN o'qilmaydi — faqat attempt token.
async function studentApi(request, env, method, path) {
  let m;

  if (method === 'GET' && (m = /^\/api\/exam\/student\/exams\/(\d{1,9})$/.exec(path))) {
    return await studentExamInfo(env, Number(m[1]));
  }

  if (path === '/api/exam/student/attempts') {
    if (method !== 'POST') return jsonRes(405, { error: 'Method Not Allowed' });
    if (!originOk(request)) return jsonRes(403, { error: 'Boshqa saytdan yuborish taqiqlanadi' });
    const body = await readJsonObject(request);
    if (!body) return jsonRes(400, { error: "Noto'g'ri so'rov" });
    return await studentStart(env, body);
  }

  m = /^\/api\/exam\/student\/attempts\/([0-9a-f]{64})(?:\/answers\/(\d{1,9}))?$/.exec(path);
  if (m) {
    const token = m[1];
    if (!m[2]) {
      if (method !== 'GET') return jsonRes(405, { error: 'Method Not Allowed' });
      return await studentAttempt(env, token);
    }
    if (method !== 'PUT' && method !== 'POST') return jsonRes(405, { error: 'Method Not Allowed' });
    if (!originOk(request)) return jsonRes(403, { error: 'Boshqa saytdan yuborish taqiqlanadi' });
    const body = await readJsonObject(request);
    if (!body) return jsonRes(400, { error: "Noto'g'ri so'rov" });
    return await studentSaveAnswer(env, token, Number(m[2]), body);
  }

  m = /^\/api\/exam\/student\/attempts\/([0-9a-f]{64})\/(submit|result)$/.exec(path);
  if (m) {
    const token = m[1];
    if (m[2] === 'submit') {
      if (method !== 'POST') return jsonRes(405, { error: 'Method Not Allowed' });
      if (!originOk(request)) return jsonRes(403, { error: 'Boshqa saytdan yuborish taqiqlanadi' });
      return await studentSubmit(env, token);
    }
    if (method !== 'GET') return jsonRes(405, { error: 'Method Not Allowed' });
    return await studentResult(env, token);
  }

  return jsonRes(404, { error: "API yo'li topilmadi" });
}

/* ==========================================================================
   IMTIHON — ADMIN NATIJALARI (faqat admin sessiyasi)
   --------------------------------------------------------------------------
   Admin bu yerda `correct_index`ni ham ko'radi (baholashni tekshirish uchun),
   talaba API'si esa uni hech qachon olmaydi.
   ========================================================================== */

function attemptAdminRecord(row) {
  return {
    id: Number(row.id),
    exam_id: Number(row.exam_id),
    first_name: String(row.student_name),
    last_name: String(row.student_surname || ''),
    group: String(row.student_group || ''),
    status: String(row.status),
    score: row.score === null || row.score === undefined ? null : Number(row.score),
    max_score: row.max_score === null || row.max_score === undefined ? null : Number(row.max_score),
    started_at: String(row.started_at),
    deadline_at: row.deadline_at ? String(row.deadline_at) : null,
    submitted_at: row.submitted_at ? String(row.submitted_at) : null,
    answered_count: row.answered_count === undefined ? undefined : Number(row.answered_count),
    question_count: row.question_count === undefined ? undefined : Number(row.question_count),
  };
}

async function adminExamAttempts(env, examId) {
  const db = examDb(env);
  if (!db) return d1Missing();

  const exam = await findExam(db, examId);
  if (!exam) return jsonRes(404, { error: 'Imtihon topilmadi' });

  const res = await db.prepare(
    'SELECT a.*, ' +
    '(SELECT COUNT(*) FROM exam_answers x WHERE x.attempt_id = a.id) AS answered_count, ' +
    '(SELECT COUNT(*) FROM exam_questions q WHERE q.exam_id = a.exam_id) AS question_count ' +
    'FROM exam_attempts a WHERE a.exam_id = ? ORDER BY a.id DESC'
  ).bind(examId).all();

  const attempts = [];
  for (const row of res.results || []) {
    // Muddati o'tgan, lekin hech kim yakunlamagan urinishlar shu yerda yopiladi.
    if (String(row.status) === 'in_progress' && deadlinePassed(row.deadline_at)) {
      const closed = await finalizeAttemptRow(db, row);
      const refreshed = await db.prepare(
        'SELECT a.*, ' +
        '(SELECT COUNT(*) FROM exam_answers x WHERE x.attempt_id = a.id) AS answered_count, ' +
        '(SELECT COUNT(*) FROM exam_questions q WHERE q.exam_id = a.exam_id) AS question_count ' +
        'FROM exam_attempts a WHERE a.id = ?'
      ).bind(Number(row.id)).first();
      attempts.push(attemptAdminRecord(refreshed || closed));
      continue;
    }
    attempts.push(attemptAdminRecord(row));
  }

  return jsonRes(200, { exam: examRecord(exam), attempts: attempts });
}

async function adminAttemptDetail(env, attemptId) {
  const db = examDb(env);
  if (!db) return d1Missing();

  let attempt = await findAttemptById(db, attemptId);
  if (!attempt) return jsonRes(404, { error: 'Urinish topilmadi' });

  if (String(attempt.status) === 'in_progress' && deadlinePassed(attempt.deadline_at)) {
    attempt = await finalizeAttemptRow(db, attempt);
  }

  const exam = await findExam(db, Number(attempt.exam_id));

  const res = await db.prepare(
    'SELECT q.id, q.position, q.prompt, q.options_json, q.correct_index, q.points, ' +
    'a.chosen_index, a.is_correct, a.answered_at ' +
    'FROM exam_questions q ' +
    'LEFT JOIN exam_answers a ON a.question_id = q.id AND a.attempt_id = ? ' +
    'WHERE q.exam_id = ? ORDER BY q.position ASC, q.id ASC'
  ).bind(Number(attempt.id), Number(attempt.exam_id)).all();

  const questions = (res.results || []).map((row) => ({
    id: Number(row.id),
    position: Number(row.position),
    prompt: String(row.prompt),
    options: parseOptionsJson(row.options_json),
    correct_index: Number(row.correct_index),
    points: Number(row.points),
    chosen_index: row.chosen_index === null || row.chosen_index === undefined ? null : Number(row.chosen_index),
    is_correct: row.chosen_index === null || row.chosen_index === undefined ? null : Number(row.is_correct) === 1,
    answered_at: row.answered_at ? String(row.answered_at) : null,
  }));

  return jsonRes(200, {
    attempt: attemptAdminRecord(attempt),
    exam: exam ? examRecord(exam) : null,
    questions: questions,
  });
}

/* ------------------------------- Yo'naltirish --------------------------- */

async function examAdminGet(env, path) {
  if (path === '/api/exam/admin/exams') return await examList(env);
  let m = /^\/api\/exam\/admin\/exams\/(\d{1,9})$/.exec(path);
  if (m) return await examDetail(env, Number(m[1]));
  m = /^\/api\/exam\/admin\/exams\/(\d{1,9})\/attempts$/.exec(path);
  if (m) return await adminExamAttempts(env, Number(m[1]));
  m = /^\/api\/exam\/admin\/attempts\/(\d{1,9})$/.exec(path);
  if (m) return await adminAttemptDetail(env, Number(m[1]));
  return jsonRes(404, { error: "API yo'li topilmadi" });
}

// null qaytarsa — yo'l imtihon API'siga tegishli emas (keyingi marshrutlar sinaladi).
async function examAdminWrite(request, env, method, path) {
  const readBody = async () => await readJsonObject(request);

  if (method === 'POST' && path === '/api/exam/admin/exams') {
    const body = await readBody();
    if (!body) return jsonRes(400, { error: "Noto'g'ri so'rov" });
    return await examCreate(env, body);
  }

  let m = /^\/api\/exam\/admin\/exams\/(\d{1,9})$/.exec(path);
  if (m) {
    const id = Number(m[1]);
    if (method === 'PUT') {
      const body = await readBody();
      if (!body) return jsonRes(400, { error: "Noto'g'ri so'rov" });
      return await examUpdate(env, id, body);
    }
    if (method === 'DELETE') return await examDelete(env, id);
  }

  m = /^\/api\/exam\/admin\/exams\/(\d{1,9})\/questions$/.exec(path);
  if (m && method === 'POST') {
    const body = await readBody();
    if (!body) return jsonRes(400, { error: "Noto'g'ri so'rov" });
    return await questionCreate(env, Number(m[1]), body);
  }

  m = /^\/api\/exam\/admin\/questions\/(\d{1,9})$/.exec(path);
  if (m) {
    const questionId = Number(m[1]);
    if (method === 'PUT') {
      const body = await readBody();
      if (!body) return jsonRes(400, { error: "Noto'g'ri so'rov" });
      return await questionUpdate(env, questionId, body);
    }
    if (method === 'DELETE') return await questionDelete(env, questionId);
  }

  return null;
}

// Ichki xatolar (D1, SQL) faqat serverda log qilinadi; javobda stack trace yo'q.
async function safeExamRoute(work) {
  try {
    return await work();
  } catch (err) {
    console.error('Imtihon API xatosi:', err);
    return jsonRes(500, { error: 'Server xatosi' });
  }
}

/* --------------------------------- Cookie -------------------------------- */

function sessionCookie(token) {
  return COOKIE_NAME + '=' + token +
    '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=' + TTL;
}

function clearCookie() {
  return COOKIE_NAME + '=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0';
}

// Cookie sarlavhasidan tokenni ajratib olish (Auth.pm::session_token)
function tokenFromHeader(cookieHeader) {
  if (!cookieHeader) return null;
  const m = /(?:^|;\s*)sh_session=([^;\s]*)/.exec(cookieHeader);
  if (!m) return null;
  return /^[0-9a-f]{64}$/.test(m[1]) ? m[1] : null;
}

/* ------------------------------ R2 (ombor) ------------------------------- */

async function readJson(env, key, fallback) {
  try {
    const obj = await env.FILES.get(key);
    if (!obj) return fallback;
    const value = JSON.parse(await obj.text());
    return value === null || value === undefined ? fallback : value;
  } catch (err) {
    return fallback;
  }
}

async function writeJson(env, key, value) {
  await env.FILES.put(key, JSON.stringify(value));
}

/* ------------------------- data.js dan boshlang'ich ---------------------- */
// server.pl: Store::_seed_from_datajs — data.js JS, u JSON emas:
// yangi qatordagi larsonsiz kalitni tirnoqqa olamiz va oxirgi
// vergullarni olib tashlaymiz. data.js fayli o'zgartirilmaydi.

function parseJsArray(src, name) {
  const re = new RegExp('const\\s+' + name + '\\s*=\\s*(\\[[\\s\\S]*?\\])\\s*;');
  const m = re.exec(src);
  if (!m) return null;
  const jsonText = m[1]
    .replace(/(\n[ \t]*)([A-Za-z_][A-Za-z0-9_]*)\s*:/g, '$1"$2":')
    .replace(/,\s*([}\]])/g, '$1');
  try {
    const arr = JSON.parse(jsonText);
    return Array.isArray(arr) ? arr : null;
  } catch (err) {
    return null;
  }
}

let seedCache = null;

function loadSeedData(env) {
  if (!seedCache) {
    seedCache = (async () => {
      const res = await env.ASSETS.fetch(new Request('https://assets.local/data.js'));
      const src = res.ok ? await res.text() : '';
      return {
        categories: parseJsArray(src, 'STUDYHUB_CATEGORIES') || [],
        materials: parseJsArray(src, 'STUDYHUB_MATERIALS') || [],
      };
    })().catch((err) => {
      seedCache = null;
      throw err;
    });
  }
  return seedCache;
}

async function loadMaterials(env) {
  const stored = await readJson(env, K_MATERIALS, null);
  if (Array.isArray(stored)) return stored;
  const seed = await loadSeedData(env);
  const data = seed.materials.map((m) => Object.assign({}, m, { sample: true }));
  await env.FILES.put(K_MATERIALS, JSON.stringify(data, null, 2));
  return data;
}

async function saveMaterials(env, data) {
  await env.FILES.put(K_MATERIALS, JSON.stringify(data, null, 2));
}

/* ------------------------------ Parol tekshirish ------------------------- */

function hasAdminConfig(env) {
  return Boolean(env.ADMIN_USERNAME && env.ADMIN_PASSWORD);
}

// Faqat SERVERDA chaqiriladi (Auth.pm::check_credentials)
async function checkCredentials(env, user, pass) {
  if (!hasAdminConfig(env)) return false;
  if (typeof pass !== 'string' || !pass.length) return false;
  const secret = env.SESSION_SECRET || '';
  const given = await hmacHex(String(user === undefined || user === null ? '' : user) + '\0' + pass, secret);
  const real = await hmacHex(env.ADMIN_USERNAME + '\0' + env.ADMIN_PASSWORD, secret);
  return sameText(given, real);
}

/* ------------------------------ Sessiyalar ------------------------------- */

async function sessionValid(env, cookieHeader) {
  const token = tokenFromHeader(cookieHeader);
  if (!token) return false;
  const sessions = await readJson(env, K_SESSIONS, {});
  const exp = sessions[token];
  if (typeof exp !== 'number') return false;      // serverda yo'q -> bekor
  if (exp < nowSecs()) {                          // muddati o'tgan
    delete sessions[token];
    await writeJson(env, K_SESSIONS, sessions);
    return false;
  }
  return true;
}

async function revokeSession(env, cookieHeader) {
  const token = tokenFromHeader(cookieHeader);
  if (!token) return false;
  const sessions = await readJson(env, K_SESSIONS, {});
  if (!Object.prototype.hasOwnProperty.call(sessions, token)) return false;
  delete sessions[token];
  await writeJson(env, K_SESSIONS, sessions);
  return true;
}

/* --------------------------- Brute force himoyasi ------------------------ */

// Oxirgi 10 daqiqadagi xato urinishlar (yozmasdan, faqat o'qish)
function recentList(fails, ip) {
  const now = nowSecs();
  const list = Array.isArray(fails[ip]) ? fails[ip] : [];
  return list.filter((t) => typeof t === 'number' && now - t < BLOCK_SECS);
}

/* ------------------------- Tozalash / tekshirish ------------------------- */

function clean(value, max) {
  if (value === null || value === undefined) return null;
  let s = String(value).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  const chars = Array.from(s);
  return chars.length > max ? chars.slice(0, max).join('') : s;
}

function cleanList(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    if (out.length >= 8) break;
    const s = clean(item, 140);
    if (s) out.push(s);
  }
  return out;
}

async function validate(env, input) {
  const obj = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const seed = await loadSeedData(env);
  const allowed = new Set(seed.categories.map((c) => (c ? c.id : null)).filter(Boolean));
  const out = {};
  const errors = {};

  out.title = clean(obj.title, 200);
  if (!out.title) errors.title = 'Sarlavha kiritilmadi';

  out.description = clean(obj.description, 800);
  if (!out.description) errors.description = 'Qisqa tavsif kiritilmadi';

  out.category = clean(obj.category, 40);
  if (!out.category || !allowed.has(out.category)) errors.category = "Fan ro'yxatdan chiqdi";

  out.type = clean(obj.type, 60) || 'Hujjat';
  out.format = clean(obj.format, 60) || '';
  out.details = clean(obj.details, 4000) || '';
  out.topics = cleanList(obj.topics);

  return { fields: out, errors: errors };
}

function nextId(data) {
  let max = 0;
  for (const m of data) {
    const id = m && m.id ? m.id : 0;
    if (id > max) max = id;
  }
  return max + 1;
}

/* ------------------------------ PDF saqlash ------------------------------ */

async function deletePdf(env, pdf) {
  if (!pdf || typeof pdf !== 'object' || typeof pdf.url !== 'string') return;
  const m = /^\/files\/([a-f0-9]{32}\.pdf)$/.exec(pdf.url);
  if (m) await env.FILES.delete(K_UPLOADS + m[1]);
}

// Store::save_pdf — xuddi shu tekshiruvlar va xato xabarlari
async function savePdf(env, originalName, base64) {
  if (typeof base64 !== 'string' || !base64.length) throw new Error('Fayl uzatilmadi');
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(base64)) throw new Error('Fayl formati notogri');

  const b64 = base64.replace(/\s+/g, '');
  if (b64.length > Math.floor(MAX_PDF_SIZE * 4 / 3) + 64) {
    throw new Error('Fayl juda katta (10 MB dan oshmasligi kerak)');
  }

  let bin;
  try {
    bin = atob(b64);
  } catch (err) {
    throw new Error('Fayl formati notogri');
  }

  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

  if (bytes.length < 64) throw new Error('Fayl juda kichik');
  if (bytes.length > MAX_PDF_SIZE) throw new Error('Fayl juda katta (10 MB dan oshmasligi kerak)');
  if (bin.slice(0, 5) !== '%PDF-') throw new Error('Bu PDF fayl emas');

  // Nom tasodifiy: SHA-256(data + tasodifiy) ning ilk 32 belgisi.
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const material = new Uint8Array(bytes.length + salt.length);
  material.set(bytes, 0);
  material.set(salt, bytes.length);
  const digest = await crypto.subtle.digest('SHA-256', material);
  const stored = hexOf(new Uint8Array(digest)).slice(0, 32) + '.pdf';

  await env.FILES.put(K_UPLOADS + stored, bytes, {
    httpMetadata: { contentType: 'application/pdf' },
  });

  // Ko'rsatiladigan nomni xavfsiz qilamiz (Store.pm bilan bir xil)
  let name = originalName === null || originalName === undefined ? '' : String(originalName);
  name = name.replace(/^.*[\\/]/, '');                 // papka yo'llarini olib tashlaymiz
  name = name.replace(/[^\p{L}\p{N} .()\-]/gu, '_');
  name = Array.from(name).slice(0, 120).join('');
  if (!name) name = 'material.pdf';
  if (!/\.pdf$/i.test(name)) name += '.pdf';

  return { url: '/files/' + stored, name: name, size: bytes.length };
}

async function requireAdmin(request, env) {
  const admin = await sessionValid(env, request.headers.get('cookie'));
  return admin ? null : jsonRes(401, { error: 'Admin sifatida kiring' });
}

/* --------------------------------- API ----------------------------------- */

// Origin tekshiruvi (CSRF): mutation so'rovlar faqat shu saytdan kelishi kerak
function originOk(request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;                       // eski brauzerlar
  const host = request.headers.get('host') || '';
  const escaped = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('^https?://' + escaped + '$').test(origin);
}

async function readJsonObject(request) {
  try {
    const len = Number(request.headers.get('content-length') || '0');
    if (len > MAX_BODY) return undefined;
    const text = await request.text();
    if (text.length > MAX_BODY) return undefined;
    const data = JSON.parse(text);
    return data && typeof data === 'object' && !Array.isArray(data) ? data : undefined;
  } catch (err) {
    return undefined;
  }
}

async function handleApi(request, env, path) {
  const method = request.method;

  // --------------------- TALABA IMTIHON API'si (ochiq) ------------------
  // Admin guard'idan OLDIN turadi: talaba `sh_session` cookie'sini ishlatmaydi,
  // autentifikatsiya faqat attempt token bilan bo'ladi.
  if (path.startsWith('/api/exam/student/')) {
    return await safeExamRoute(() => studentApi(request, env, method, path));
  }

  // ------------------------- POST /api/login --------------------------
  if (method === 'POST' && path === '/api/login') {
    const ip = request.headers.get('cf-connecting-ip') || 'local';

    // Ikkala jadvalni bir vaqtda o'qiymiz (R2 kechikishini yarmiga qisqartiradi)
    const [fails, sessions] = await Promise.all([
      readJson(env, K_FAILS, {}),
      readJson(env, K_SESSIONS, {}),
    ]);

    const recent = recentList(fails, ip);
    if (recent.length >= MAX_FAIL) {
      return jsonRes(429, { error: "Juda ko'p urinish. 10 daqiqadan so'ng qayta urinib ko'ring." });
    }

    const data = await readJsonObject(request);
    if (!data) return jsonRes(400, { error: "Noto'g'ri so'rov" });

    const ok = await checkCredentials(env, data.username, data.password);
    const now = nowSecs();

    if (!ok) {
      recent.push(now);
      fails[ip] = recent;
      await writeJson(env, K_FAILS, fails);
      return jsonRes(401, { error: 'Login yoki parol noto\'g\'ri' });
    }

    delete fails[ip];                                  // muvaffaqiyatli kirish -> tozalanadi
    for (const k of Object.keys(sessions)) {
      if (sessions[k] < now) delete sessions[k];       // eskirgan sessiyalarni tozalaymiz
    }
    const token = randomHex(32);                       // 64 belgili hex
    sessions[token] = now + TTL;

    await Promise.all([
      writeJson(env, K_FAILS, fails),
      writeJson(env, K_SESSIONS, sessions),
    ]);
    return jsonRes(200, { ok: true }, { 'Set-Cookie': sessionCookie(token) });
  }

  // ------------------------ POST /api/logout --------------------------
  if (method === 'POST' && path === '/api/logout') {
    await revokeSession(env, request.headers.get('cookie'));   // serverda bekor qilamiz
    return jsonRes(200, { ok: true }, { 'Set-Cookie': clearCookie() });
  }

  // ------------------------ GET /api/session --------------------------
  if (method === 'GET' && path === '/api/session') {
    const admin = await sessionValid(env, request.headers.get('cookie'));
    return jsonRes(200, { admin: admin });
  }

  // ---------------------- GET /api/materials (ochiq) -------------------
  if (method === 'GET' && path === '/api/materials') {
    const data = await loadMaterials(env);
    return jsonRes(200, { materials: data });
  }

  // ------------------- GET /api/exam/health (faqat admin) ---------------
  // Diagnostika: D1 bormi, sxema versiyasi va jadvallar mavjudligi.
  // GET bo'lgani uchun quyidagi CSRF/admin guard'ga tushmaydi — shu sababli
  // admin sessiyasi shu yerda aniq tekshiriladi.
  if (method === 'GET' && path === '/api/exam/health') {
    const admin = await sessionValid(env, request.headers.get('cookie'));
    if (!admin) {
      return jsonRes(401, { error: 'Admin sifatida kiring' });
    }
    return await examHealth(env);
  }

  // ------------ GET /api/exam/admin/exams... (faqat admin) ---------------
  // GET bo'lgani uchun quyidagi guard'ga tushmaydi: admin sessiyasi shu
  // yerda tekshiriladi (health bilan bir xil yondashuv).
  if (method === 'GET' && path.startsWith('/api/exam/admin/')) {
    const admin = await sessionValid(env, request.headers.get('cookie'));
    if (!admin) {
      return jsonRes(401, { error: 'Admin sifatida kiring' });
    }
    return await safeExamRoute(() => examAdminGet(env, path));
  }

  // Faqat shu yerdan keyin — faqat admin (server tomonida tekshiriladi!)
  if (method !== 'GET') {
    if (!originOk(request)) {
      return jsonRes(403, { error: 'Boshqa saytdan yuborish taqiqlanadi' });
    }
    const admin = await sessionValid(env, request.headers.get('cookie'));
    if (!admin) {
      return jsonRes(401, { error: 'Admin sifatida kiring' });
    }
  }

  // --------------- POST /api/exam/admin/init (sxemani yaratish) ---------
  // Guard'dan keyin turadi: POST bo'lgani uchun CSRF + admin tekshiruvi
  // allaqachon bajarilgan. Idempotent — qayta chaqirish xavfsiz.
  if (method === 'POST' && path === '/api/exam/admin/init') {
    try {
      const version = await ensureSchema(env);
      return jsonRes(200, {
        ok: true,
        schemaVersion: version,
        expectedVersion: SCHEMA_VERSION,
        tables: D1_TABLES,
      });
    } catch (err) {
      if (err && err.code === 'D1_MISSING') {
        return jsonRes(503, { ok: false, error: 'Imtihon bazasi (D1 EXAMS) ulanmagan' });
      }
      // Buzilgan sxema (schema_meta versiyasi butun son emas): server xatosi (500).
      if (err && err.code === 'SCHEMA_CORRUPT') {
        return jsonRes(500, {
          ok: false,
          error: 'Sxema holati buzilgan (schema_meta) — init uni tuzatmaydi',
          expectedVersion: SCHEMA_VERSION,
          detail: errText(err),
          hint: "schema_meta jadvalidagi version qiymati butun son emas. Avtomatik tuzatish yo'q: jadvalni admin qo'lda tekshirishi kerak.",
        });
      }
      // Yangiroq/noma'lum sxema: init qilish taqiqlanadi (409 — 503 emas).
      if (err && err.code === 'SCHEMA_VERSION_MISMATCH') {
        return jsonRes(409, {
          ok: false,
          error: 'Baza sxemasi versiyasi mos emas',
          expectedVersion: SCHEMA_VERSION,
          detail: errText(err),
        });
      }
      return jsonRes(503, {
        ok: false,
        error: 'Sxema tayyorlanmadi',
        detail: errText(err),
      });
    }
  }

  // ------------- IMTIHON ADMIN CRUD (POST / PUT / DELETE) ---------------
  // Guard'dan keyin: Origin (CSRF) va admin sessiyasi allaqachon tekshirilgan.
  if (method === 'POST' || method === 'PUT' || method === 'DELETE') {
    const examResponse = await safeExamRoute(() => examAdminWrite(request, env, method, path));
    if (examResponse) return examResponse;
  }

  // --------------------- POST /api/materials (qo'shish) ----------------
  if (method === 'POST' && path === '/api/materials') {
    const data = await readJsonObject(request);
    if (!data) return jsonRes(400, { error: "Noto'g'ri so'rov" });

    const { fields, errors } = await validate(env, data);
    if (Object.keys(errors).length) {
      return jsonRes(422, { error: "Maydonlarni to'ldiring", fields: errors });
    }

    let pdf;
    if (typeof data.pdf_base64 === 'string' && data.pdf_base64.length) {
      try {
        pdf = await savePdf(env, data.pdf_name, data.pdf_base64);
      } catch (err) {
        return jsonRes(422, { error: 'PDF xatosi: ' + (err && err.message ? err.message : String(err)) });
      }
    }

    const all = await loadMaterials(env);
    const record = Object.assign({}, fields, {
      id: nextId(all),
      sample: false,                    // admin qo'shgan -> namuna emas
      created_at: nowStamp(),
      updated_at: nowStamp(),
    });
    if (pdf) record.pdf = pdf;
    all.push(record);
    await saveMaterials(env, all);
    return jsonRes(201, { material: record });
  }

  // ------------------ PUT /api/materials/<id> (tahrirlash) -------------
  const putMatch = /^\/api\/materials\/(\d+)$/.exec(path);
  if (method === 'PUT' && putMatch) {
    const id = Number(putMatch[1]);
    const data = await readJsonObject(request);
    if (!data) return jsonRes(400, { error: "Noto'g'ri so'rov" });

    const { fields, errors } = await validate(env, data);
    if (Object.keys(errors).length) {
      return jsonRes(422, { error: "Maydonlarni to'ldiring", fields: errors });
    }

    let pdf;
    if (typeof data.pdf_base64 === 'string' && data.pdf_base64.length) {
      try {
        pdf = await savePdf(env, data.pdf_name, data.pdf_base64);
      } catch (err) {
        return jsonRes(422, { error: 'PDF xatosi: ' + (err && err.message ? err.message : String(err)) });
      }
    }

    const all = await loadMaterials(env);
    let record = null;
    for (const m of all) {
      if ((m && m.id ? m.id : 0) !== id) continue;
      for (const key of Object.keys(fields)) m[key] = fields[key];
      if (pdf) {
        await deletePdf(env, m.pdf);      // eski faylni o'chiramiz
        m.pdf = pdf;
      }
      m.updated_at = nowStamp();
      record = m;
      break;
    }
    if (!record) return jsonRes(404, { error: 'Material topilmadi' });
    await saveMaterials(env, all);
    return jsonRes(200, { material: record });
  }

  // ----------------- DELETE /api/materials/<id> (o'chirish) -------------
  const delMatch = /^\/api\/materials\/(\d+)$/.exec(path);
  if (method === 'DELETE' && delMatch) {
    const id = Number(delMatch[1]);
    const all = await loadMaterials(env);
    const keep = [];
    let removed = false;
    for (const m of all) {
      if ((m && m.id ? m.id : 0) === id) {
        await deletePdf(env, m.pdf);
        removed = true;
        continue;
      }
      keep.push(m);
    }
    if (!removed) return jsonRes(404, { error: 'Material topilmadi' });
    await saveMaterials(env, keep);
    return jsonRes(200, { ok: true });
  }

  return jsonRes(404, { error: "API yo'li topilmadi" });
}

/* ------------------------------ PDF ochish -------------------------------- */

async function serveFile(env, name) {
  if (!/^[a-f0-9]{32}\.pdf$/.test(name)) {
    return textRes(404, '404 Not Found');
  }
  const obj = await env.FILES.get(K_UPLOADS + name);
  if (!obj) return textRes(404, '404 Not Found');

  const body = await obj.arrayBuffer();

  // Yuklab olinadigan fayl nomini bazadan topamiz
  let download = 'material.pdf';
  try {
    const materials = await loadMaterials(env);
    for (const m of materials) {
      if (m && m.pdf && m.pdf.url === '/files/' + name) {
        download = String(m.pdf.name || 'material.pdf').replace(/["\\\r\n]/g, '_');
        break;
      }
    }
  } catch (err) {
    // baza o'qilmasa — standart nom bilan davom etamiz
  }

  return new Response(body, {
    status: 200,
    headers: withSec({
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline; filename="' + download + '"',
      'Cache-Control': 'private, max-age=300',
    }),
  });
}

/* --------------------------- Statik fayllar ------------------------------- */

async function serveStatic(request, env) {
  const url = new URL(request.url);
  let path = url.pathname;

  if (path === '/' || path === '') path = '/index.html';
  else if (path === '/admin' || path === '/admin/') path = '/admin.html';

  // .env, server.pl, lib/, private/ — hech qachon ochilmaydi (whitelist)
  if (
    path.includes('..') ||
    /^\/(?:private|lib)\//.test(path) ||
    path.split('/').some((seg) => seg.startsWith('.'))
  ) {
    return textRes(403, '403 Forbidden');
  }

  const extMatch = /\.([A-Za-z0-9]+)$/.exec(path);
  const ext = extMatch ? extMatch[1].toLowerCase() : '';
  if (!OPEN_EXT.has(ext)) return textRes(403, '403 Forbidden');

  const res = await env.ASSETS.fetch(new Request(new URL(path, url), { method: request.method }));
  const headers = new Headers(res.headers);
  for (const key of Object.keys(SEC_HEADERS)) headers.set(key, SEC_HEADERS[key]);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: headers });
}

/* ================================ ASOSIY AYLANMA ========================= */

export default {
  async fetch(request, env) {
    try {
      const path = new URL(request.url).pathname;

      if (path.startsWith('/api/')) {
        return await handleApi(request, env, path);
      }

      const fileMatch = /^\/files\/(.+)$/.exec(path);
      if (fileMatch) {
        return await serveFile(env, fileMatch[1]);
      }

      const method = request.method;
      if (method !== 'GET' && method !== 'HEAD') {
        return textRes(405, '405 Method Not Allowed');
      }

      return await serveStatic(request, env);
    } catch (err) {
      console.error('StudyHub xatosi:', err);
      return textRes(500, '500 Internal Server Error');
    }
  },
};
