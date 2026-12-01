/* ==========================================================================
   StudyHub — imtihon admin CRUD testlari
   --------------------------------------------------------------------------
   Ishga tushirish:  bun run sites/test-exam-api.mjs
   D1 mock: Bun ichidagi haqiqiy SQLite (bun:sqlite) — CHECK, UNIQUE va FK
   cheklovlari hamda parametrli binding haqiqiy SQL bilan sinaladi.
   R2 (FILES) va ASSETS oddiy in-memory mock.
   Bu fayl deploy manifestida yo'q (faqat worker.js va public/ yuboriladi).
   ========================================================================== */

import { Database } from 'bun:sqlite';
import worker from './worker.js';

const BASE = 'https://site.test';
const TOKEN = 'a'.repeat(64);         // sessiya tokeni: 64 belgili hex
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/* ------------------------------- Mock D1 -------------------------------- */

const sqlite = new Database(':memory:');
sqlite.run('PRAGMA foreign_keys = ON');

// Poyga (race) simulyatori: `run()` bajarilishidan OLDIN bir marta ishlaydi.
// Shu bilan "so'rov ichida tekshiruv o'tdi, lekin DELETE paytida boshqa
// yozuv paydo bo'ldi" holatini deterministik ravishda takrorlaymiz.
let beforeRun = null;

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
        if (beforeRun) {
          const hook = beforeRun;
          beforeRun = null;
          hook(sql);
        }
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

/* ---------------------------- Mock R2 / ASSETS --------------------------- */

const bucket = new Map();

const FILES = {
  async get(key) {
    if (!bucket.has(key)) return null;
    const value = bucket.get(key);
    return { async text() { return value; } };
  },
  async put(key, value) {
    bucket.set(key, typeof value === 'string' ? value : String(value));
  },
  async delete(key) {
    bucket.delete(key);
  },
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
  const { body, auth = true, origin = null } = options;
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (auth) headers.cookie = 'sh_session=' + TOKEN;
  if (origin !== null) {
    headers.origin = origin;
    headers.host = 'site.test';
  }
  const init = { method, headers };
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
  const res = await worker.fetch(new Request(BASE + path, init), env);
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch (err) {
    json = null;
  }
  return { status: res.status, json, text, headers: res.headers };
}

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

/* --------------------------------- Testlar -------------------------------- */

// Sxema mock bazada bir marta yaratiladi (haqiqiy init marshruti orqali).
const init = await call('POST', '/api/exam/admin/init');
check('init: mock bazada sxema yaratildi (200)', init.status === 200, init.json);

/* ---- 1. Admin sessiyasiz barcha endpointlar 401 ------------------------- */

const unauthCases = [
  ['GET', '/api/exam/admin/exams', undefined],
  ['GET', '/api/exam/admin/exams/1', undefined],
  ['POST', '/api/exam/admin/exams', { title: 'Ruxsatsiz imtihon' }],
  ['PUT', '/api/exam/admin/exams/1', { title: 'Ruxsatsiz' }],
  ['DELETE', '/api/exam/admin/exams/1', undefined],
  ['POST', '/api/exam/admin/exams/1/questions', { prompt: 'x', options: ['a', 'b'], correct_index: 0 }],
  ['PUT', '/api/exam/admin/questions/1', { prompt: 'x' }],
  ['DELETE', '/api/exam/admin/questions/1', undefined],
];

for (const [method, path, body] of unauthCases) {
  const res = await call(method, path, { body, auth: false });
  check('401: ' + method + ' ' + path, res.status === 401 && res.json && res.json.error, res);
}

/* ---- CSRF: boshqa Origin 403, o'z Origin'i o'tadi ----------------------- */

const foreign = await call('POST', '/api/exam/admin/exams', {
  body: { title: 'Begona sayt so`rovi' },
  origin: 'https://evil.example',
});
check('CSRF: begona Origin -> 403', foreign.status === 403 && foreign.json.error, foreign);

const sameOrigin = await call('POST', '/api/exam/admin/exams', {
  body: { title: 'Same-origin imtihon' },
  origin: BASE,
});
check('CSRF: same-origin POST -> 201', sameOrigin.status === 201, sameOrigin);
const sameOriginId = sameOrigin.json && sameOrigin.json.exam ? sameOrigin.json.exam.id : 0;

/* ---- 2. Imtihon yaratish ------------------------------------------------ */

const created = await call('POST', '/api/exam/admin/exams', {
  body: { title: '  Matematika 1-oraliq  ', description: '  1-bob  ', duration_minutes: 45 },
});
const exam = created.json && created.json.exam ? created.json.exam : {};
check('create: 201', created.status === 201, created.json);
check('create: standart holat draft', exam.status === 'draft', exam);
check('create: sarlavha trim', exam.title === 'Matematika 1-oraliq', exam.title);
check('create: tavsif trim', exam.description === '1-bob', exam.description);
check('create: duration_minutes 45', exam.duration_minutes === 45, exam.duration_minutes);
check('create: created_at ISO', ISO.test(String(exam.created_at)), exam.created_at);
check('create: updated_at ISO', ISO.test(String(exam.updated_at)), exam.updated_at);

const examId = exam.id;

const createPublished = await call('POST', '/api/exam/admin/exams', {
  body: { title: 'Nashr qilib yaratish', status: 'published' },
});
check('create: status=published -> 409', createPublished.status === 409, createPublished.json);

const badTitle = await call('POST', '/api/exam/admin/exams', { body: { title: 'ab' } });
check('create: 2 belgili sarlavha -> 400', badTitle.status === 400 && badTitle.json.fields.title, badTitle.json);

const badDuration = await call('POST', '/api/exam/admin/exams', {
  body: { title: 'Davomiylik testi', duration_minutes: 0 },
});
check('create: duration 0 -> 400', badDuration.status === 400 && badDuration.json.fields.duration_minutes, badDuration.json);

const badStatus = await call('POST', '/api/exam/admin/exams', {
  body: { title: 'Holat testi', status: 'archived' },
});
check('create: noto`g`ri status -> 400', badStatus.status === 400 && badStatus.json.fields.status, badStatus.json);

const longDesc = await call('POST', '/api/exam/admin/exams', {
  body: { title: 'Tavsif testi', description: 'x'.repeat(2001) },
});
check('create: 2000+ tavsif -> 400', longDesc.status === 400 && longDesc.json.fields.description, longDesc.status);

/* ---- 3. Ro'yxat --------------------------------------------------------- */

const list = await call('GET', '/api/exam/admin/exams');
const listed = (list.json && list.json.exams) || [];
const listItem = listed.find((item) => item.id === examId);
check('list: 200 va exams massivi', list.status === 200 && Array.isArray(listed), list.status);
check('list: yaratilgan imtihon bor', Boolean(listItem), listed.map((i) => i.id));
check('list: question_count 0', listItem && listItem.question_count === 0, listItem);
check('list: javobda savol kalitlari yo`q', !('questions' in (listItem || {})), listItem);

/* ---- 4. Bitta imtihon --------------------------------------------------- */

const detail = await call('GET', '/api/exam/admin/exams/' + examId);
check('detail: 200', detail.status === 200, detail.status);
check('detail: savollar bo`sh massiv', Array.isArray(detail.json.questions) && detail.json.questions.length === 0, detail.json);

const missingExam = await call('GET', '/api/exam/admin/exams/999999');
check('detail: mavjud emas -> 404', missingExam.status === 404, missingExam.status);

/* ---- 5. Imtihonni tahrirlash ------------------------------------------- */

const updated = await call('PUT', '/api/exam/admin/exams/' + examId, {
  body: { title: 'Matematika 1-oraliq (yangi)', duration_minutes: 60 },
});
check('update: 200', updated.status === 200, updated.json);
check('update: sarlavha o`zgardi', updated.json.exam.title === 'Matematika 1-oraliq (yangi)', updated.json.exam);
check('update: yuborilmagan tavsif saqlandi', updated.json.exam.description === '1-bob', updated.json.exam);
check('update: duration 60', updated.json.exam.duration_minutes === 60, updated.json.exam.duration_minutes);
check('update: holat draft bo`lib qoldi', updated.json.exam.status === 'draft', updated.json.exam.status);

const badUpdate = await call('PUT', '/api/exam/admin/exams/' + examId, { body: { duration_minutes: 481 } });
check('update: 481 daqiqa -> 400', badUpdate.status === 400 && badUpdate.json.fields.duration_minutes, badUpdate.json);

/* ---- 6. Savol qo'shish -------------------------------------------------- */

const q1 = await call('POST', '/api/exam/admin/exams/' + examId + '/questions', {
  body: { prompt: '2 + 2 = ?', options: ['3', '4', '5', '6'], correct_index: 1, points: 5 },
});
const question1 = q1.json && q1.json.question ? q1.json.question : {};
check('question create: 201', q1.status === 201, q1.json);
check('question create: position 1', question1.position === 1, question1.position);
check('question create: options massiv', JSON.stringify(question1.options) === '["3","4","5","6"]', question1.options);
check('question create: correct_index 1', question1.correct_index === 1, question1.correct_index);
check('question create: points 5', question1.points === 5, question1.points);

const rawQ1 = sqlite.query('SELECT options_json, correct_index FROM exam_questions WHERE id = ?').get(question1.id);
check('question create: options D1 da JSON matn sifatida', typeof rawQ1.options_json === 'string' && JSON.parse(rawQ1.options_json).length === 4, rawQ1);

const q2 = await call('POST', '/api/exam/admin/exams/' + examId + '/questions', {
  body: { prompt: 'Poytaxt qaysi shahar?', options: ['Toshkent', 'Samarqand'], correct_index: 0 },
});
check('question create: position avtomatik 2', q2.status === 201 && q2.json.question.position === 2, q2.json);
check('question create: points standart 1', q2.json.question.points === 1, q2.json.question);

const q3 = await call('POST', '/api/exam/admin/exams/' + examId + '/questions', {
  body: { prompt: 'Aniq tartibli savol', options: ['a', 'b'], correct_index: 1, position: 5 },
});
check('question create: aniq position 5', q3.status === 201 && q3.json.question.position === 5, q3.json);

const clashPosition = await call('POST', '/api/exam/admin/exams/' + examId + '/questions', {
  body: { prompt: 'Band tartib', options: ['a', 'b'], correct_index: 1, position: 5 },
});
check('question create: band position -> 409', clashPosition.status === 409, clashPosition.json);

/* ---- 7. Savolni tahrirlash --------------------------------------------- */

const q1Updated = await call('PUT', '/api/exam/admin/questions/' + question1.id, {
  body: { prompt: '2 + 2 nechchi?', options: ['3', '4', '5'], correct_index: 2, points: 10 },
});
check('question update: 200', q1Updated.status === 200, q1Updated.json);
check('question update: prompt', q1Updated.json.question.prompt === '2 + 2 nechchi?', q1Updated.json.question.prompt);
check('question update: options 3 ta', q1Updated.json.question.options.length === 3, q1Updated.json.question.options);
check('question update: correct_index 2', q1Updated.json.question.correct_index === 2, q1Updated.json.question.correct_index);
check('question update: points 10', q1Updated.json.question.points === 10, q1Updated.json.question.points);

const q2Updated = await call('PUT', '/api/exam/admin/questions/' + q2.json.question.id, {
  body: { position: 3 },
});
check('question update: position 3', q2Updated.status === 200 && q2Updated.json.question.position === 3, q2Updated.json);

const shrinkWithoutIndex = await call('PUT', '/api/exam/admin/questions/' + question1.id, {
  body: { options: ['a', 'b'] },
});
check('question update: variantlar qisqardi, correct_index eski -> 400',
  shrinkWithoutIndex.status === 400 && shrinkWithoutIndex.json.fields.correct_index,
  shrinkWithoutIndex.json);

const shrinkWithIndex = await call('PUT', '/api/exam/admin/questions/' + question1.id, {
  body: { options: ['a', 'b'], correct_index: 1 },
});
check('question update: variantlar + correct_index birga -> 200',
  shrinkWithIndex.status === 200 && shrinkWithIndex.json.question.options.length === 2 && shrinkWithIndex.json.question.correct_index === 1,
  shrinkWithIndex.json);

// Keyingi testlar uchun savolni asl holatiga qaytaramiz.
await call('PUT', '/api/exam/admin/questions/' + question1.id, {
  body: { prompt: '2 + 2 nechchi?', options: ['3', '4', '5'], correct_index: 2, points: 10 },
});

const missingQuestion = await call('PUT', '/api/exam/admin/questions/999999', { body: { prompt: 'yo`q' } });
check('question update: mavjud emas -> 404', missingQuestion.status === 404, missingQuestion.status);

/* ---- 8. Savolni o'chirish ---------------------------------------------- */

const q3Deleted = await call('DELETE', '/api/exam/admin/questions/' + q3.json.question.id);
check('question delete: 204', q3Deleted.status === 204, q3Deleted.status);

const afterDelete = await call('GET', '/api/exam/admin/exams/' + examId);
const remaining = afterDelete.json.questions.map((q) => q.id).sort((a, b) => a - b);
check('question delete: savol ro`yxatdan chiqdi', remaining.length === 2 && !remaining.includes(q3.json.question.id), remaining);

const deleteAgain = await call('DELETE', '/api/exam/admin/questions/' + q3.json.question.id);
check('question delete: qayta -> 404', deleteAgain.status === 404, deleteAgain.status);

/* ---- 9. Noto'g'ri correct_index ---------------------------------------- */

const badIndexHigh = await call('POST', '/api/exam/admin/exams/' + examId + '/questions', {
  body: { prompt: 'Indeks testi', options: ['a', 'b'], correct_index: 2 },
});
check('correct_index: 2 (2 ta variant) -> 400', badIndexHigh.status === 400 && badIndexHigh.json.fields.correct_index, badIndexHigh.json);

const badIndexNeg = await call('POST', '/api/exam/admin/exams/' + examId + '/questions', {
  body: { prompt: 'Indeks testi', options: ['a', 'b'], correct_index: -1 },
});
check('correct_index: -1 -> 400', badIndexNeg.status === 400 && badIndexNeg.json.fields.correct_index, badIndexNeg.json);

const badIndexUpdate = await call('PUT', '/api/exam/admin/questions/' + question1.id, {
  body: { correct_index: 5 },
});
check('correct_index: mavjud 3 variantdan tashqari -> 400', badIndexUpdate.status === 400 && badIndexUpdate.json.fields.correct_index, badIndexUpdate.json);

/* ---- 10. Variantlar soni ----------------------------------------------- */

const oneOption = await call('POST', '/api/exam/admin/exams/' + examId + '/questions', {
  body: { prompt: 'Bitta variant', options: ['a'], correct_index: 0 },
});
check('options: 1 ta -> 400', oneOption.status === 400 && oneOption.json.fields.options, oneOption.json);

const elevenOptions = await call('POST', '/api/exam/admin/exams/' + examId + '/questions', {
  body: { prompt: 'O`n bir variant', options: Array.from({ length: 11 }, (_, i) => 'v' + i), correct_index: 0 },
});
check('options: 11 ta -> 400', elevenOptions.status === 400 && elevenOptions.json.fields.options, elevenOptions.json);

const emptyOption = await call('POST', '/api/exam/admin/exams/' + examId + '/questions', {
  body: { prompt: 'Bo`sh variant', options: ['a', '   '], correct_index: 0 },
});
check('options: bo`sh variant -> 400', emptyOption.status === 400 && emptyOption.json.fields.options, emptyOption.json);

const longOption = await call('POST', '/api/exam/admin/exams/' + examId + '/questions', {
  body: { prompt: 'Uzun variant', options: ['a', 'x'.repeat(501)], correct_index: 0 },
});
check('options: 500+ belgi -> 400', longOption.status === 400 && longOption.json.fields.options, longOption.json);

/* ---- 11. Published imtihon savollari qulflangan ------------------------ */

const pubCreate = await call('POST', '/api/exam/admin/exams', { body: { title: 'Nashr etiladigan imtihon' } });
const pubId = pubCreate.json.exam.id;

const pubQ = await call('POST', '/api/exam/admin/exams/' + pubId + '/questions', {
  body: { prompt: 'Nashr savoli', options: ['to`g`ri', 'noto`g`ri'], correct_index: 0 },
});

const published = await call('PUT', '/api/exam/admin/exams/' + pubId, { body: { status: 'published' } });
check('publish: savol bilan 200', published.status === 200 && published.json.exam.status === 'published', published.json);

const addToPublished = await call('POST', '/api/exam/admin/exams/' + pubId + '/questions', {
  body: { prompt: 'Kech kelgan savol', options: ['a', 'b'], correct_index: 0 },
});
check('publish: savol qo`shish -> 409', addToPublished.status === 409, addToPublished.json);

const editPublished = await call('PUT', '/api/exam/admin/questions/' + pubQ.json.question.id, {
  body: { prompt: 'O`zgartirilgan savol' },
});
check('publish: savolni tahrirlash -> 409', editPublished.status === 409, editPublished.json);

const deletePublishedQ = await call('DELETE', '/api/exam/admin/questions/' + pubQ.json.question.id);
check('publish: savolni o`chirish -> 409', deletePublishedQ.status === 409, deletePublishedQ.json);

const backToDraft = await call('PUT', '/api/exam/admin/exams/' + pubId, { body: { status: 'draft' } });
check('publish: draft`ga qaytarish -> 409', backToDraft.status === 409, backToDraft.json);

const closed = await call('PUT', '/api/exam/admin/exams/' + pubId, { body: { status: 'closed' } });
check('closed: published -> closed 200', closed.status === 200 && closed.json.exam.status === 'closed', closed.json);

const reopen = await call('PUT', '/api/exam/admin/exams/' + pubId, { body: { status: 'published' } });
check('closed: holatni o`zgartirish -> 409', reopen.status === 409, reopen.json);

/* ---- 12. Savolsiz imtihonni publish qilish ----------------------------- */

const emptyCreate = await call('POST', '/api/exam/admin/exams', { body: { title: 'Savolsiz imtihon' } });
const emptyId = emptyCreate.json.exam.id;
const publishEmpty = await call('PUT', '/api/exam/admin/exams/' + emptyId, { body: { status: 'published' } });
check('publish: savolsiz -> 409', publishEmpty.status === 409, publishEmpty.json);

/* ---- 13. To'g'ri javob oshkor bo'lmasligi ------------------------------ */

const anonDetail = await call('GET', '/api/exam/admin/exams/' + examId, { auth: false });
check('leak: admin sessiyasiz savollar javobi 401', anonDetail.status === 401 && anonDetail.json.error, anonDetail.status);
check('leak: 401 javobida correct_index yo`q', !String(anonDetail.text).includes('correct_index'), anonDetail.text);

const anonList = await call('GET', '/api/exam/admin/exams', { auth: false });
check('leak: ro`yxat ham sessiyasiz 401', anonList.status === 401, anonList.status);

const adminDetail = await call('GET', '/api/exam/admin/exams/' + examId);
check('leak: correct_index faqat admin javobida', adminDetail.status === 200 && adminDetail.json.questions.every((q) => typeof q.correct_index === 'number'), adminDetail.status);

const materialsRoutes = ['/api/materials', '/api/session'];
for (const path of materialsRoutes) {
  const res = await call('GET', path, { auth: false });
  check('leak: ' + path + ' savol ma`lumotini qaytarmaydi', res.status === 200 && !res.text.includes('correct_index'), res.status);
}

/* ---- 14. O'chirish: FK / urinishlar himoyasi --------------------------- */

const attemptExam = await call('POST', '/api/exam/admin/exams', { body: { title: 'Urinishli imtihon' } });
const attemptExamId = attemptExam.json.exam.id;
const attemptQ = await call('POST', '/api/exam/admin/exams/' + attemptExamId + '/questions', {
  body: { prompt: 'Urinish savoli', options: ['a', 'b'], correct_index: 0 },
});

sqlite.run(
  'INSERT INTO exam_attempts (exam_id, student_name, token, status, started_at) VALUES (?, ?, ?, ?, ?)',
  [attemptExamId, 'Ali', 'token-attempt-1', 'in_progress', new Date().toISOString()]
);

const deleteWithAttempts = await call('DELETE', '/api/exam/admin/exams/' + attemptExamId);
check('delete: urinishlar bor -> 409', deleteWithAttempts.status === 409, deleteWithAttempts.json);

const examStillThere = sqlite.query('SELECT COUNT(*) AS n FROM exams WHERE id = ?').get(attemptExamId);
check('delete: rad etilgach imtihon saqlanib qoldi', Number(examStillThere.n) === 1, examStillThere);

const answerQ = sqlite.query('SELECT COUNT(*) AS n FROM exam_questions WHERE id = ?').get(attemptQ.json.question.id);
check('delete: rad etilgach savollar saqlanib qoldi', Number(answerQ.n) === 1, answerQ);

sqlite.run('DELETE FROM exam_attempts WHERE exam_id = ?', [attemptExamId]);
const deleteOk = await call('DELETE', '/api/exam/admin/exams/' + attemptExamId);
check('delete: urinishlar yo`q -> 204', deleteOk.status === 204, deleteOk.status);

const goneExam = sqlite.query('SELECT COUNT(*) AS n FROM exams WHERE id = ?').get(attemptExamId);
const goneQuestions = sqlite.query('SELECT COUNT(*) AS n FROM exam_questions WHERE exam_id = ?').get(attemptExamId);
check('delete: imtihon o`chdi', Number(goneExam.n) === 0, goneExam);
check('delete: savollar ham o`chdi', Number(goneQuestions.n) === 0, goneQuestions);

const deleteMissing = await call('DELETE', '/api/exam/admin/exams/999999');
check('delete: mavjud emas -> 404', deleteMissing.status === 404, deleteMissing.status);

/* ---- 14b. Savol o'chirish: javoblar himoyasi --------------------------- */

const answerExam = await call('POST', '/api/exam/admin/exams', { body: { title: 'Javobli savol imtihoni' } });
const answerExamId = answerExam.json.exam.id;
const answerQuestion = await call('POST', '/api/exam/admin/exams/' + answerExamId + '/questions', {
  body: { prompt: 'Javob berilgan savol', options: ['a', 'b'], correct_index: 0 },
});
const answerQuestionId = answerQuestion.json.question.id;

const answerAttempt = sqlite.query(
  'INSERT INTO exam_attempts (exam_id, student_name, token, status, started_at) VALUES (?, ?, ?, ?, ?) RETURNING id'
).get(answerExamId, 'Hasan', 'token-answer-1', 'in_progress', new Date().toISOString());
sqlite.run(
  'INSERT INTO exam_answers (attempt_id, question_id, chosen_index, is_correct, answered_at) VALUES (?, ?, ?, ?, ?)',
  [answerAttempt.id, answerQuestionId, 0, 1, new Date().toISOString()]
);

const deleteAnswered = await call('DELETE', '/api/exam/admin/questions/' + answerQuestionId);
check('question delete: javoblar bor -> 409', deleteAnswered.status === 409, deleteAnswered.json);
check('question delete: rad etilgach savol joyida',
  Number(sqlite.query('SELECT COUNT(*) AS n FROM exam_questions WHERE id = ?').get(answerQuestionId).n) === 1);
check('question delete: rad etilgach javob joyida',
  Number(sqlite.query('SELECT COUNT(*) AS n FROM exam_answers WHERE question_id = ?').get(answerQuestionId).n) === 1);
check('question delete: imtihon ham joyida',
  Number(sqlite.query('SELECT COUNT(*) AS n FROM exams WHERE id = ?').get(answerExamId).n) === 1);

// Javob olib tashlangach o'chirish o'tadi.
sqlite.run('DELETE FROM exam_answers WHERE question_id = ?', [answerQuestionId]);
const deleteAnsweredOk = await call('DELETE', '/api/exam/admin/questions/' + answerQuestionId);
check('question delete: javoblar yo`q -> 204', deleteAnsweredOk.status === 204, deleteAnsweredOk.status);

// Imtihonni ham tozalaymiz (urinish bor -> avval urinishni olib tashlaymiz).
sqlite.run('DELETE FROM exam_attempts WHERE exam_id = ?', [answerExamId]);
const answerExamDelete = await call('DELETE', '/api/exam/admin/exams/' + answerExamId);
check('question delete: imtihon tozalandi -> 204', answerExamDelete.status === 204, answerExamDelete.status);

/* ---- 14c. POYGA: o'chirish paytida urinish paydo bo'lishi -------------- */

const raceExam = await call('POST', '/api/exam/admin/exams', { body: { title: 'Poyga imtihoni' } });
const raceExamId = raceExam.json.exam.id;
await call('POST', '/api/exam/admin/exams/' + raceExamId + '/questions', {
  body: { prompt: 'Poyga savoli', options: ['a', 'b'], correct_index: 0 },
});

// COUNT o'tdi, lekin DELETE bajarilishidan oldin yangi urinish yaratildi.
beforeRun = () => {
  sqlite.run(
    'INSERT INTO exam_attempts (exam_id, student_name, token, status, started_at) VALUES (?, ?, ?, ?, ?)',
    [raceExamId, 'Vali', 'race-token-1', 'in_progress', new Date().toISOString()]
  );
};
const raceDelete = await call('DELETE', '/api/exam/admin/exams/' + raceExamId);
beforeRun = null;

check('poyga: o`chirish paytida urinish paydo bo`ldi -> 409', raceDelete.status === 409, raceDelete.json);
check('poyga: yangi urinish saqlanib qoldi',
  Number(sqlite.query('SELECT COUNT(*) AS n FROM exam_attempts WHERE exam_id = ?').get(raceExamId).n) === 1);
check('poyga: imtihon saqlanib qoldi',
  Number(sqlite.query('SELECT COUNT(*) AS n FROM exams WHERE id = ?').get(raceExamId).n) === 1);
check('poyga: savollar saqlanib qoldi',
  Number(sqlite.query('SELECT COUNT(*) AS n FROM exam_questions WHERE exam_id = ?').get(raceExamId).n) === 1);

sqlite.run('DELETE FROM exam_attempts WHERE exam_id = ?', [raceExamId]);
const raceCleanup = await call('DELETE', '/api/exam/admin/exams/' + raceExamId);
check('poyga: tozalash 204', raceCleanup.status === 204, raceCleanup.status);

/* ---- 14d. POYGA: savol o'chirish paytida javob paydo bo'lishi ---------- */

const raceQExam = await call('POST', '/api/exam/admin/exams', { body: { title: 'Poyga savol imtihoni' } });
const raceQExamId = raceQExam.json.exam.id;
const raceQuestion = await call('POST', '/api/exam/admin/exams/' + raceQExamId + '/questions', {
  body: { prompt: 'Poyga savoli 2', options: ['a', 'b'], correct_index: 1 },
});
const raceQuestionId = raceQuestion.json.question.id;
const raceAttempt = sqlite.query(
  'INSERT INTO exam_attempts (exam_id, student_name, token, status, started_at) VALUES (?, ?, ?, ?, ?) RETURNING id'
).get(raceQExamId, 'Zilola', 'race-token-2', 'in_progress', new Date().toISOString());

beforeRun = () => {
  sqlite.run(
    'INSERT INTO exam_answers (attempt_id, question_id, chosen_index, is_correct, answered_at) VALUES (?, ?, ?, ?, ?)',
    [raceAttempt.id, raceQuestionId, 1, 1, new Date().toISOString()]
  );
};
const raceQuestionDelete = await call('DELETE', '/api/exam/admin/questions/' + raceQuestionId);
beforeRun = null;

check('poyga: savol o`chirish paytida javob paydo bo`ldi -> 409', raceQuestionDelete.status === 409, raceQuestionDelete.json);
check('poyga: javob saqlanib qoldi',
  Number(sqlite.query('SELECT COUNT(*) AS n FROM exam_answers WHERE question_id = ?').get(raceQuestionId).n) === 1);
check('poyga: savol saqlanib qoldi',
  Number(sqlite.query('SELECT COUNT(*) AS n FROM exam_questions WHERE id = ?').get(raceQuestionId).n) === 1);

/* ---- 14e. POYGA: publish paytida savol o'chirilishi -------------------- */

const racePublishExam = await call('POST', '/api/exam/admin/exams', { body: { title: 'Poyga publish imtihoni' } });
const racePublishId = racePublishExam.json.exam.id;
await call('POST', '/api/exam/admin/exams/' + racePublishId + '/questions', {
  body: { prompt: 'Yagona savol', options: ['a', 'b'], correct_index: 0 },
});

beforeRun = () => {
  sqlite.run('DELETE FROM exam_questions WHERE exam_id = ?', [racePublishId]);
};
const racePublish = await call('PUT', '/api/exam/admin/exams/' + racePublishId, { body: { status: 'published' } });
beforeRun = null;

check('poyga: savol o`chirildi, publish -> 409', racePublish.status === 409, racePublish.json);
const racePublishRow = sqlite.query('SELECT status FROM exams WHERE id = ?').get(racePublishId);
check('poyga: savolsiz imtihon published bo`lmadi', racePublishRow && racePublishRow.status === 'draft', racePublishRow);
check('poyga: published imtihonlar soni o`zgarmadi',
  Number(sqlite.query("SELECT COUNT(*) AS n FROM exams WHERE status = 'published' AND id = ?").get(racePublishId).n) === 0);

/* ---- 14f. POYGA: parallel savol qo'shish (UNIQUE) --------------------- */

const racePosExam = await call('POST', '/api/exam/admin/exams', { body: { title: 'Poyga tartib imtihoni' } });
const racePosId = racePosExam.json.exam.id;
await call('POST', '/api/exam/admin/exams/' + racePosId + '/questions', {
  body: { prompt: 'Birinchi savol', options: ['a', 'b'], correct_index: 0 },
});

// Tekshiruvdan keyin, INSERT paytida o'sha tartib band qilinadi.
beforeRun = () => {
  sqlite.run(
    'INSERT INTO exam_questions (exam_id, position, prompt, options_json, correct_index, points) VALUES (?, ?, ?, ?, ?, ?)',
    [racePosId, 2, 'Raqib savol', '["a","b"]', 0, 1]
  );
};
const racePos = await call('POST', '/api/exam/admin/exams/' + racePosId + '/questions', {
  body: { prompt: 'Ikkinchi savol', options: ['a', 'b'], correct_index: 0, position: 2 },
});
beforeRun = null;

check('poyga: UNIQUE buzilishi -> 409 (500 emas)', racePos.status === 409, { status: racePos.status, body: racePos.json });
check('poyga: 2-tartibda bitta savol qoldi',
  Number(sqlite.query('SELECT COUNT(*) AS n FROM exam_questions WHERE exam_id = ? AND position = 2').get(racePosId).n) === 1);

/* ---- 14g. POYGA: imtihon parallel o'chirilgan ------------------------- */

const raceGoneExam = await call('POST', '/api/exam/admin/exams', { body: { title: 'Poyga o`chgan imtihon' } });
const raceGoneId = raceGoneExam.json.exam.id;
beforeRun = () => {
  sqlite.run('DELETE FROM exams WHERE id = ?', [raceGoneId]);
};
const raceGone = await call('DELETE', '/api/exam/admin/exams/' + raceGoneId);
beforeRun = null;
check('poyga: imtihon allaqachon o`chgan -> 404', raceGone.status === 404, raceGone.status);
check('poyga: ikkinchi marta o`chirishda yozuv qolmadi',
  Number(sqlite.query('SELECT COUNT(*) AS n FROM exams WHERE id = ?').get(raceGoneId).n) === 0);

/* ---- 14h. Serializerlar: admin vs talaba ------------------------------ */

const workerSrc = await Bun.file(new URL('./worker.js', import.meta.url)).text();

function extractFunction(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start < 0) return null;
  let depth = 0;
  let opened = false;
  for (let i = start; i < src.length; i++) {
    if (src[i] === '{') {
      depth++;
      opened = true;
    } else if (src[i] === '}') {
      depth--;
      if (opened && depth === 0) return src.slice(start, i + 1);
    }
  }
  return null;
}

const adminFnSrc = extractFunction(workerSrc, 'questionRecord');
const studentFnSrc = extractFunction(workerSrc, 'studentQuestionRecord');
check('serializer: questionRecord topildi', Boolean(adminFnSrc));
check('serializer: studentQuestionRecord topildi', Boolean(studentFnSrc));
check('serializer: talaba funksiyasida correct_index so`zi yo`q',
  Boolean(studentFnSrc) && !/correct_index/.test(studentFnSrc));

const serializers = new Function(
  String(adminFnSrc) + '\n' + String(studentFnSrc) +
  '\nreturn { questionRecord: questionRecord, studentQuestionRecord: studentQuestionRecord };'
)();

const sampleRow = {
  id: 7,
  exam_id: 3,
  position: 2,
  prompt: 'Namuna savol',
  options_json: '["a","b","c"]',
  correct_index: 2,
  points: 4,
};

const adminView = serializers.questionRecord(sampleRow);
const studentView = serializers.studentQuestionRecord(sampleRow);

check('serializer: admin ko`rinishida correct_index bor', adminView.correct_index === 2, adminView);
check('serializer: admin ko`rinishida exam_id bor', adminView.exam_id === 3, adminView.exam_id);
check('serializer: talaba ko`rinishi faqat 5 maydon',
  JSON.stringify(Object.keys(studentView).sort()) === JSON.stringify(['id', 'options', 'points', 'position', 'prompt']),
  Object.keys(studentView).sort());
check('serializer: talaba ko`rinishida correct_index yo`q', !('correct_index' in studentView), studentView);
check('serializer: talaba ko`rinishida exam_id yo`q', !('exam_id' in studentView), studentView);
check('serializer: talaba ko`rinishida javob kaliti qiymati ham yo`q',
  !JSON.stringify(studentView).includes('correct'), JSON.stringify(studentView));
check('serializer: talaba ko`rinishi qiymatlari to`g`ri',
  studentView.id === 7 && studentView.position === 2 && studentView.points === 4 &&
  studentView.prompt === 'Namuna savol' && JSON.stringify(studentView.options) === '["a","b","c"]',
  studentView);

const badBody = await call('POST', '/api/exam/admin/exams', { body: '{buzuq json' });
check('validatsiya: buzuq JSON -> 400', badBody.status === 400, badBody.status);

/* ---- 15. Mavjud API'lar buzilmagan ------------------------------------ */

const session = await call('GET', '/api/session');
check('mavjud: GET /api/session 200 {admin:true}', session.status === 200 && session.json.admin === true, session.json);

const materials = await call('GET', '/api/materials', { auth: false });
check('mavjud: GET /api/materials 200', materials.status === 200 && Array.isArray(materials.json.materials), materials.status);

const login = await call('POST', '/api/login', {
  body: { username: 'admin', password: 'test-password' },
  auth: false,
});
check('mavjud: POST /api/login 200 + sh_session cookie',
  login.status === 200 && login.json.ok === true && String(login.headers.get('set-cookie')).includes('sh_session='),
  { status: login.status, cookie: login.headers.get('set-cookie') });

const logout = await call('POST', '/api/logout', { body: {} });
check('mavjud: POST /api/logout 200', logout.status === 200 && logout.json.ok === true, logout.status);

/* --------------------------------- Xulosa -------------------------------- */

console.log('\nJami: ' + (passed + failed) + ' tekshiruv — PASS ' + passed + ', FAIL ' + failed);
if (failed > 0) process.exit(1);
