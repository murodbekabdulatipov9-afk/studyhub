/* ==========================================================================
   StudyHub — talaba imtihon API'si va admin natijalari testlari
   --------------------------------------------------------------------------
   Ishga tushirish:  bun run sites/test-student-api.mjs
   D1 mock: Bun ichidagi haqiqiy SQLite (bun:sqlite) — CHECK, UNIQUE, FK va
   ON CONFLICT xatti-harakati haqiqiy SQL bilan sinaladi.
   Bu fayl deploy manifestida yo'q (faqat worker.js va public/ yuboriladi).
   ========================================================================== */

import { Database } from 'bun:sqlite';
import worker from './worker.js';

const BASE = 'https://site.test';
const TOKEN = 'b'.repeat(64);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/* ------------------------------- Mock D1 -------------------------------- */

const sqlite = new Database(':memory:');
sqlite.run('PRAGMA foreign_keys = ON');

const D1 = {
  prepare(sql) {
    const statement = {
      _args: [],
      bind(...args) {
        this._args = args;
        return this;
      },
      async first() {
        return sqlite.query(sql).get(...statement._args) ?? null;
      },
      async all() {
        return { success: true, results: sqlite.query(sql).all(...statement._args), meta: {} };
      },
      async run() {
        const info = sqlite.query(sql).run(...statement._args);
        return {
          success: true,
          meta: { last_row_id: Number(info.lastInsertRowid), changes: Number(info.changes) },
        };
      },
    };
    return statement;
  },
  async batch(statements) {
    const out = [];
    for (const statement of statements) out.push(await statement.run());
    return out;
  },
};

const bucket = new Map();

const FILES = {
  async get(key) {
    if (!bucket.has(key)) return null;
    const value = bucket.get(key);
    return { async text() { return value; } };
  },
  async put(key, value) { bucket.set(key, typeof value === 'string' ? value : String(value)); },
  async delete(key) { bucket.delete(key); },
};

const ASSETS = { async fetch() { return new Response('', { status: 404 }); } };

const env = {
  EXAMS: D1,
  FILES,
  ASSETS,
  ADMIN_USERNAME: 'admin',
  ADMIN_PASSWORD: 'test-password',
  SESSION_SECRET: 'test-session-secret',
};

bucket.set('sessions.json', JSON.stringify({ [TOKEN]: Math.floor(Date.now() / 1000) + 3600 }));

/* ------------------------------ So'rovlar -------------------------------- */

async function call(method, path, options = {}) {
  const { body, auth = true, origin = null, headers: extra = null } = options;
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (auth) headers.cookie = 'sh_session=' + TOKEN;
  if (origin !== null) {
    headers.origin = origin;
    headers.host = 'site.test';
  }
  if (extra) Object.assign(headers, extra);
  const init = { method, headers };
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
  const res = await worker.fetch(new Request(BASE + path, init), env);
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (err) { json = null; }
  return { status: res.status, json, text, headers: res.headers };
}

// Talaba so'rovlari: admin cookie YO'Q, faqat attempt token (URL'da).
const student = (method, path, body) => call(method, path, { body, auth: false, origin: BASE });

/* ------------------------------- Hisobot --------------------------------- */

let passed = 0;
let failed = 0;

function check(name, ok, info) {
  if (ok) {
    passed++;
    console.log('PASS  ' + name);
  } else {
    failed++;
    console.log('FAIL  ' + name + (info === undefined ? '' : '  ->  ' + JSON.stringify(info)));
  }
}

function leaksKey(obj) {
  return JSON.stringify(obj) === undefined ? false : JSON.stringify(obj).indexOf('correct_index') !== -1;
}

/* ------------------------------ Tayyorgarlik ----------------------------- */

const init = await call('POST', '/api/exam/admin/init');
check('init: sxema yaratildi', init.status === 200, init.json);

async function newExam(title, duration = 45) {
  const res = await call('POST', '/api/exam/admin/exams', { body: { title, duration_minutes: duration } });
  return res.json.exam;
}

async function addQuestion(examId, prompt, options, correctIndex, points = 1) {
  const res = await call('POST', '/api/exam/admin/exams/' + examId + '/questions', {
    body: { prompt, options, correct_index: correctIndex, points },
  });
  return res.json && res.json.question;
}

async function publish(examId) {
  return await call('PUT', '/api/exam/admin/exams/' + examId, { body: { status: 'published' } });
}

const exam = await newExam('Anatomiya testi', 30);
const q1 = await addQuestion(exam.id, 'Yurak nechta kamera?', ['2', '3', '4', '5'], 2, 2);
const q2 = await addQuestion(exam.id, 'Qon aylanish doirasi?', ['Katta', 'Kichik'], 0, 1);
const q3 = await addQuestion(exam.id, 'Eng katta arteriya?', ['Aorta', 'Vena', 'Kapillyar'], 0, 3);
check('tayyorgarlik: 3 savol qo`shildi', Boolean(q1 && q2 && q3));

/* ---- 1. Nashr qilinmagan imtihonlar talabaga yopiq --------------------- */

const draftInfo = await student('GET', '/api/exam/student/exams/' + exam.id);
check('draft: GET exam info -> 403', draftInfo.status === 403 && draftInfo.json.error, draftInfo.json);

const draftStart = await student('POST', '/api/exam/student/attempts', {
  exam_id: exam.id, first_name: 'Ali', last_name: 'Valiyev', group: '101',
});
check('draft: start -> 403', draftStart.status === 403, draftStart.json);

const published = await publish(exam.id);
check('publish: 200', published.status === 200 && published.json.exam.status === 'published', published.json);

/* ---- 2. Published imtihon ma'lumoti (kalitsiz) ------------------------- */

const info = await student('GET', '/api/exam/student/exams/' + exam.id);
check('published: GET exam info -> 200', info.status === 200, info.json);
check('published: savol kaliti yo`q', !leaksKey(info.json), info.json);
check('published: question_count 3', info.json.exam.question_count === 3, info.json.exam);
check('published: max_score 6', info.json.exam.max_score === 6, info.json.exam);

const missing = await student('GET', '/api/exam/student/exams/999999');
check('mavjud emas: 404', missing.status === 404, missing.status);

/* ---- 3. Imtihonni boshlash va bir martalik urinish --------------------- */

const badStart = await student('POST', '/api/exam/student/attempts', {
  exam_id: exam.id, first_name: 'A', last_name: '', group: '',
});
check('start: bo`sh maydonlar -> 400', badStart.status === 400 && badStart.json.fields, badStart.json);

const start = await student('POST', '/api/exam/student/attempts', {
  exam_id: exam.id, first_name: '  Ali ', last_name: 'Valiyev', group: ' 101-A ',
});
const token = start.json && start.json.token;
check('start: 201', start.status === 201, start.json);
check('start: token 64 hex', /^[0-9a-f]{64}$/.test(String(token)), token);
check('start: savol kaliti javobda yo`q', !leaksKey(start.json), start.text.slice(0, 200));
check('start: 3 savol qaytdi', start.json.questions.length === 3, start.json.questions.length);
check('start: javoblar bo`sh', start.json.questions.every((q) => q.chosen_index === null));
check('start: deadline 30 daqiqa', start.json.attempt.remaining_seconds > 1700 && start.json.attempt.remaining_seconds <= 1800, start.json.attempt);

const dupStart = await student('POST', '/api/exam/student/attempts', {
  exam_id: exam.id, first_name: 'ali', last_name: 'VALIYEV', group: '101-a',
});
check('start: takroriy urinish (katta/kichik harf, trim) -> 409', dupStart.status === 409, dupStart.json);

const otherStart = await student('POST', '/api/exam/student/attempts', {
  exam_id: exam.id, first_name: 'Dilnoza', last_name: 'Karimova', group: '101-A',
});
const otherToken = otherStart.json && otherStart.json.token;
check('start: boshqa talaba -> 201', otherStart.status === 201, otherStart.json);

const foreignOrigin = await call('POST', '/api/exam/student/attempts', {
  body: { exam_id: exam.id, first_name: 'Begona', last_name: 'Sayt', group: '9' },
  auth: false,
  origin: 'https://evil.example',
});
check('start: begona Origin -> 403', foreignOrigin.status === 403, foreignOrigin.json);

/* ---- 4. Urinishni olish / javob saqlash -------------------------------- */

const loaded = await student('GET', '/api/exam/student/attempts/' + token);
check('attempt: GET -> 200', loaded.status === 200, loaded.json);
check('attempt: 3 savol', loaded.json.questions.length === 3, loaded.json.questions.length);
check('attempt: kalit yo`q', !leaksKey(loaded.json), loaded.text.slice(0, 200));

const unknown = await student('GET', '/api/exam/student/attempts/' + 'f'.repeat(64));
check('attempt: notanish token -> 404', unknown.status === 404, unknown.status);

const save1 = await student('PUT', '/api/exam/student/attempts/' + token + '/answers/' + q1.id, { chosen_index: 2 });
check('answer: to`g`ri javob saqlandi -> 200', save1.status === 200 && save1.json.ok, save1.json);
check('answer: javobda is_correct/kalit yo`q', !('is_correct' in save1.json) && !leaksKey(save1.json), save1.json);

const save1again = await student('PUT', '/api/exam/student/attempts/' + token + '/answers/' + q1.id, { chosen_index: 3 });
check('answer: qayta saqlash (upsert) -> 200', save1again.status === 200, save1again.json);
const answerRows = sqlite.query('SELECT COUNT(*) AS n FROM exam_answers WHERE attempt_id = (SELECT id FROM exam_attempts WHERE token = ?)').get(token);
check('answer: bitta yozuv (dublikat yo`q)', Number(answerRows.n) === 1, answerRows);

const badIndex = await student('PUT', '/api/exam/student/attempts/' + token + '/answers/' + q2.id, { chosen_index: 99 });
check('answer: mavjud bo`lmagan variant -> 400', badIndex.status === 400 && badIndex.json.fields.chosen_index, badIndex.json);

const foreignQuestion = await student('PUT', '/api/exam/student/attempts/' + token + '/answers/999999', { chosen_index: 0 });
check('answer: begona savol -> 404', foreignQuestion.status === 404, foreignQuestion.status);

// Boshqa talabaning tokeni bilan A ning javobi ko'rinmaydi.
const otherLoaded = await student('GET', '/api/exam/student/attempts/' + otherToken);
check('isolation: boshqa urinish javoblari ko`rinmaydi', otherLoaded.json.questions.every((q) => q.chosen_index === null), otherLoaded.json.questions.map((q) => q.chosen_index));

const reloaded = await student('GET', '/api/exam/student/attempts/' + token);
check('attempt: saqlangan javob qaytdi', reloaded.json.questions[0].chosen_index === 3, reloaded.json.questions[0]);

/* ---- 5. Yakunlash va server-side baholash ------------------------------ */

await student('PUT', '/api/exam/student/attempts/' + token + '/answers/' + q2.id, { chosen_index: 0 });   // to'g'ri, 1 ball
await student('PUT', '/api/exam/student/attempts/' + token + '/answers/' + q3.id, { chosen_index: 1 });   // noto'g'ri, 3 ball

const earlyResult = await student('GET', '/api/exam/student/attempts/' + token + '/result');
check('result: yakunlanmagan -> 409', earlyResult.status === 409, earlyResult.json);

const submit = await student('POST', '/api/exam/student/attempts/' + token + '/submit');
check('submit: 200', submit.status === 200, submit.json);
check('submit: status submitted', submit.json.attempt.status === 'submitted', submit.json.attempt);
// q1 oxirgi javob 3 (noto'g'ri, 2 ball), q2 to'g'ri (1), q3 noto'g'ri (3) -> 1/6
check('grade: ball 1 / 6', submit.json.attempt.score === 1 && submit.json.attempt.max_score === 6, submit.json.attempt);
check('grade: q1 noto`g`ri', submit.json.questions[0].is_correct === false, submit.json.questions[0]);
check('grade: q2 to`g`ri', submit.json.questions[1].is_correct === true, submit.json.questions[1]);
check('result: javob kaliti yo`q', !leaksKey(submit.json), submit.text.slice(0, 300));

const submitAgain = await student('POST', '/api/exam/student/attempts/' + token + '/submit');
check('submit: takroriy so`rov -> 200, ball o`zgarmadi', submitAgain.status === 200 && submitAgain.json.attempt.score === 1, submitAgain.json.attempt);

const saveAfterSubmit = await student('PUT', '/api/exam/student/attempts/' + token + '/answers/' + q3.id, { chosen_index: 0 });
check('answer: yakunlangandan keyin -> 409', saveAfterSubmit.status === 409, saveAfterSubmit.json);

const result = await student('GET', '/api/exam/student/attempts/' + token + '/result');
check('result: 200 va submitted', result.status === 200 && result.json.attempt.status === 'submitted', result.json.attempt);
check('result: kalit yo`q', !leaksKey(result.json), result.text.slice(0, 300));

/* ---- 6. Vaqt tugashi (server tomonda) ---------------------------------- */

const shortExam = await newExam('Tez imtihon', 1);
await addQuestion(shortExam.id, 'Savol?', ['A', 'B'], 0, 5);
await publish(shortExam.id);

const shortStart = await student('POST', '/api/exam/student/attempts', {
  exam_id: shortExam.id, first_name: 'Timer', last_name: 'Test', group: 'T-1',
});
const shortToken = shortStart.json.token;
check('timer: start 201', shortStart.status === 201, shortStart.json);

sqlite.query("UPDATE exam_attempts SET deadline_at = ? WHERE token = ?")
  .run(new Date(Date.now() - 1000).toISOString(), shortToken);

const expiredGet = await student('GET', '/api/exam/student/attempts/' + shortToken);
check('timer: muddat o`tgach avtomatik yakunlandi', expiredGet.json.attempt.status === 'expired', expiredGet.json.attempt);
check('timer: remaining_seconds 0', expiredGet.json.attempt.remaining_seconds === 0, expiredGet.json.attempt);

const lateSave = await student('PUT', '/api/exam/student/attempts/' + shortToken + '/answers/' + q1.id, { chosen_index: 0 });
check('timer: muddatdan keyin javob saqlash -> 409', lateSave.status === 409, lateSave.json);

const expiredResult = await student('GET', '/api/exam/student/attempts/' + shortToken + '/result');
check('timer: expired natija 200', expiredResult.status === 200 && expiredResult.json.attempt.status === 'expired', expiredResult.json.attempt);

/* ---- 7. Closed holati --------------------------------------------------- */

const closed = await call('PUT', '/api/exam/admin/exams/' + shortExam.id, { body: { status: 'closed' } });
check('closed: admin yopdi', closed.status === 200 && closed.json.exam.status === 'closed', closed.json);

const closedStart = await student('POST', '/api/exam/student/attempts', {
  exam_id: shortExam.id, first_name: 'Yangi', last_name: 'Talaba', group: 'T-2',
});
check('closed: yangi start -> 403', closedStart.status === 403, closedStart.json);

/* ---- 8. Admin natijalari ------------------------------------------------- */

const anonAttempts = await call('GET', '/api/exam/admin/exams/' + exam.id + '/attempts', { auth: false });
check('admin attempts: anonim -> 401', anonAttempts.status === 401, anonAttempts.status);

const attempts = await call('GET', '/api/exam/admin/exams/' + exam.id + '/attempts');
check('admin attempts: 200', attempts.status === 200, attempts.json);
check('admin attempts: 2 urinish', attempts.json.attempts.length === 2, attempts.json.attempts.length);
const ali = attempts.json.attempts.find((a) => a.first_name === 'Ali');
check('admin attempts: ism/familiya/guruh', ali && ali.last_name === 'Valiyev' && ali.group === '101-A', ali);
check('admin attempts: ball va maksimal ball', ali && ali.score === 1 && ali.max_score === 6, ali);
check('admin attempts: vaqtlar ISO', ali && ISO.test(ali.started_at) && ISO.test(ali.submitted_at), ali);

const anonDetail = await call('GET', '/api/exam/admin/attempts/' + ali.id, { auth: false });
check('admin detail: anonim -> 401', anonDetail.status === 401, anonDetail.status);

const detail = await call('GET', '/api/exam/admin/attempts/' + ali.id);
check('admin detail: 200', detail.status === 200, detail.json);
check('admin detail: admin kalitni ko`radi', detail.json.questions.every((q) => Number.isInteger(q.correct_index)), detail.json.questions);
check('admin detail: tanlangan javoblar', detail.json.questions[0].chosen_index === 3, detail.json.questions[0]);
check('admin detail: to`g`ri/noto`g`ri bayrog`i', detail.json.questions[1].is_correct === true, detail.json.questions[1]);

const detail404 = await call('GET', '/api/exam/admin/attempts/999999');
check('admin detail: mavjud emas -> 404', detail404.status === 404, detail404.status);

/* ---- 9. Admin login/materiallar regressiyasi ---------------------------- */

const session = await call('GET', '/api/session');
check('regressiya: admin sessiyasi ishlaydi', session.status === 200 && session.json.admin === true, session.json);

const materials = await call('GET', '/api/materials', { auth: false });
check('regressiya: materiallar API 200', materials.status === 200 && Array.isArray(materials.json.materials), materials.status);

const login = await call('POST', '/api/login', {
  body: { username: 'admin', password: 'test-password' }, auth: false, origin: BASE,
});
check('regressiya: login 200', login.status === 200 && login.json.ok, login.json);

/* ------------------------------- Natija ---------------------------------- */

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed > 0) process.exit(1);
