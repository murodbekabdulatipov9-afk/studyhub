/* ==========================================================================
   StudyHub — talaba imtihon sahifasi
   --------------------------------------------------------------------------
   Bu fayl faqat ko‘rinish va taymer bilan ishlaydi:
     * javoblar serverda baholanadi (`is_correct` serverda hisoblanadi);
     * `correct_index` bu sahifaga hech qachon kelmaydi;
     * taymer serverdagi `deadline_at` dan olinadi, har saqlashda qayta
       sinxronlanadi (foydalanuvchi soatini o‘zgartirish yordam bermaydi);
     * autentifikatsiya — attempt token (URL’da yoki localStorage’da), admin
       cookie’si ishlatilmaydi.
   ========================================================================== */

(function () {
  'use strict';

  var $ = function (sel) { return document.querySelector(sel); };
  var API = '/api/exam/student';
  var TOKEN_RE = /^[0-9a-f]{64}$/;

  var params = new URLSearchParams(window.location.search);
  var examId = Number(params.get('id') || 0);
  var urlToken = params.get('t') || '';

  var state = {
    exam: null,
    token: null,
    attempt: null,
    questions: [],
    answers: {},
    deadlineMs: 0,
    timerId: null,
    submitting: false,
    pendingSaves: 0,
    result: null
  };

  var SECTIONS = ['loading', 'error', 'start', 'run', 'result'];

  /* ------------------------------ Yordamchi ------------------------------ */

  function show(name) {
    SECTIONS.forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.hidden = id !== name;
    });
    var box = $('#timer-box');
    if (box) box.hidden = name !== 'run';
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function api(method, url, body) {
    var init = { method: method, headers: { 'Accept': 'application/json' } };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    return fetch(url, init).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        return { ok: res.ok, status: res.status, data: data };
      });
    });
  }

  function errText(res) {
    var data = (res && res.data) || {};
    if (data.fields) {
      var parts = Object.keys(data.fields).map(function (k) { return data.fields[k]; });
      if (parts.length) return parts.join(' · ');
    }
    return data.error || 'Server bilan bog‘lanishda xatolik. Qayta urinib ko‘ring.';
  }

  function storageKey() {
    return 'studyhub_attempt_' + (examId || 'x');
  }

  function rememberToken(token) {
    try { window.localStorage.setItem(storageKey(), token); } catch (err) { /* private mode */ }
  }

  function forgetToken() {
    try { window.localStorage.removeItem(storageKey()); } catch (err) { /* private mode */ }
  }

  function showError(text) {
    show('error');
    $('#error-text').textContent = text;
  }

  /* -------------------------------- Taymer ------------------------------- */

  function formatTime(totalSecs) {
    var secs = Math.max(0, Math.floor(totalSecs));
    var h = Math.floor(secs / 3600);
    var m = Math.floor((secs % 3600) / 60);
    var s = secs % 60;
    var mm = (h > 0 ? String(m).padStart(2, '0') : String(m));
    return (h > 0 ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
  }

  function paintTimer() {
    var left = Math.max(0, Math.floor((state.deadlineMs - Date.now()) / 1000));
    var node = $('#timer');
    if (node) node.textContent = formatTime(left);
    var box = $('#timer-box');
    if (box) box.classList.toggle('is-low', left <= 60);
    if (left <= 0) {
      stopTimer();
      autoSubmit();
    }
  }

  function startTimer(deadlineAt) {
    var ms = Date.parse(String(deadlineAt || ''));
    state.deadlineMs = Number.isFinite(ms) ? ms : Date.now();
    stopTimer();
    paintTimer();
    state.timerId = window.setInterval(paintTimer, 1000);
  }

  function stopTimer() {
    if (state.timerId) {
      window.clearInterval(state.timerId);
      state.timerId = null;
    }
  }

  function syncRemaining(seconds) {
    if (typeof seconds !== 'number') return;
    state.deadlineMs = Date.now() + seconds * 1000;
    paintTimer();
  }

  // Fon/oynalar orasida qaytib kelganda taymerni serverga moslaymiz.
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible' || !state.token || state.submitting) return;
    if (state.attempt && state.attempt.status !== 'in_progress') return;
    api('GET', API + '/attempts/' + state.token).then(function (res) {
      if (!res.ok) return;
      if (res.data.attempt && res.data.attempt.status !== 'in_progress') {
        loadResult();
        return;
      }
      startTimer(res.data.attempt.deadline_at);
    }).catch(function () { /* tarmoq yo‘q — mavjud taymer bilan davom */ });
  });

  /* ------------------------------- Boshlash ------------------------------ */

  function renderStart(exam) {
    state.exam = exam;
    show('start');
    $('#start-title').textContent = exam.title;
    $('#start-desc').textContent = exam.description || '';
    $('#start-desc').hidden = !exam.description;

    var meta = $('#start-meta');
    meta.innerHTML = '';
    var items = [
      ['Savollar', exam.question_count + ' ta'],
      ['Davomiyligi', exam.duration_minutes + ' daqiqa'],
      ['Maksimal ball', exam.max_score + ' ball']
    ];
    items.forEach(function (pair) {
      var li = el('li');
      li.appendChild(el('span', 'exam-meta-key', pair[0]));
      li.appendChild(el('strong', null, pair[1]));
      meta.appendChild(li);
    });

    var form = $('#start-form');
    form.onsubmit = function (ev) {
      ev.preventDefault();
      doStart();
    };
  }

  function doStart() {
    var btn = $('#start-btn');
    var errEl = $('#start-error');
    errEl.hidden = true;

    var first = $('#f-first').value.trim();
    var last = $('#f-last').value.trim();
    var group = $('#f-group').value.trim();

    var problem = '';
    if (first.length < 2) problem = 'Ismni kiriting (kamida 2 belgi).';
    else if (last.length < 2) problem = 'Familiyani kiriting (kamida 2 belgi).';
    else if (!group) problem = 'Guruhni kiriting.';
    if (problem) {
      errEl.textContent = problem;
      errEl.hidden = false;
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Boshlanmoqda…';

    api('POST', API + '/attempts', {
      exam_id: examId,
      first_name: first,
      last_name: last,
      group: group
    }).then(function (res) {
      if (!res.ok) {
        errEl.textContent = errText(res) +
          (res.status === 409 ? ' Imtihonni avvalroq boshlagan bo‘lsangiz, o‘sha brauzerda qayta oching.' : '');
        errEl.hidden = false;
        return;
      }
      state.token = res.data.token;
      state.attempt = res.data.attempt;
      rememberToken(state.token);
      renderRun(res.data);
    }).catch(function () {
      errEl.textContent = 'Tarmoq xatosi. Internetni tekshirib, qayta urinib ko‘ring.';
      errEl.hidden = false;
    }).then(function () {
      btn.disabled = false;
      btn.textContent = 'Imtihonni boshlash';
    });
  }

  /* --------------------------------- Test -------------------------------- */

  function renderRun(data) {
    state.exam = data.exam;
    state.attempt = data.attempt;
    state.questions = data.questions || [];
    state.answers = {};

    state.questions.forEach(function (q) {
      if (q.chosen_index !== null && q.chosen_index !== undefined) {
        state.answers[q.id] = q.chosen_index;
      }
    });

    show('run');
    $('#run-title').textContent = (data.exam && data.exam.title) || 'Imtihon';
    $('#run-sub').textContent = state.questions.length + ' savol · har bir savolda bitta javob';
    $('#run-error').hidden = true;
    $('#save-state').textContent = '';

    renderQuestions();
    updateCounts();
    startTimer(state.attempt.deadline_at);
    window.scrollTo(0, 0);
  }

  function renderQuestions() {
    var wrap = $('#questions');
    wrap.innerHTML = '';

    state.questions.forEach(function (q, index) {
      var card = el('article', 'q-card');
      card.setAttribute('data-q', String(q.id));

      var head = el('div', 'q-head');
      head.appendChild(el('span', 'q-index', (index + 1) + '.'));
      head.appendChild(el('p', 'q-text', q.prompt));
      card.appendChild(head);

      var fieldset = el('div', 'q-opts');
      fieldset.setAttribute('role', 'radiogroup');
      fieldset.setAttribute('aria-label', 'Savol ' + (index + 1));

      (q.options || []).forEach(function (option, oi) {
        var label = el('label', 'opt');
        var input = document.createElement('input');
        input.type = 'radio';
        input.name = 'q-' + q.id;
        input.value = String(oi);
        if (state.answers[q.id] === oi) input.checked = true;
        input.addEventListener('change', function () { choose(q.id, oi); });

        label.appendChild(input);
        label.appendChild(el('span', 'opt-mark'));
        label.appendChild(el('span', 'opt-text', option));
        fieldset.appendChild(label);
      });

      card.appendChild(fieldset);

      var meta = el('div', 'q-meta-line');
      meta.appendChild(el('span', 'exam-pill', q.points + ' ball'));
      card.appendChild(meta);

      wrap.appendChild(card);
    });
  }

  function choose(questionId, index) {
    state.answers[questionId] = index;
    updateCounts();
    saveAnswer(questionId, index);
  }

  function updateCounts() {
    var answered = Object.keys(state.answers).length;
    $('#answered-count').textContent = answered;
    $('#answered-total').textContent = '/ ' + state.questions.length + ' javob berilgan';
  }

  function setSaveState(text, isError) {
    var node = $('#save-state');
    if (!node) return;
    node.textContent = text;
    node.classList.toggle('is-error', !!isError);
  }

  function saveAnswer(questionId, index) {
    if (!state.token || state.submitting) return;
    state.pendingSaves++;
    setSaveState('Saqlanmoqda…');

    var attemptSave = function (retry) {
      return api('PUT', API + '/attempts/' + state.token + '/answers/' + questionId, { chosen_index: index })
        .then(function (res) {
          if (res.ok) {
            syncRemaining(res.data.remaining_seconds);
            return true;
          }
          if (res.status === 409) {
            // Vaqt tugagan yoki imtihon yakunlangan — natijani ko‘rsatamiz.
            stopTimer();
            setSaveState('Imtihon yakunlandi', true);
            loadResult();
            return true;
          }
          if (retry) return attemptSave(false);
          setSaveState(errText(res), true);
          return false;
        })
        .catch(function () {
          if (retry) return attemptSave(false);
          setSaveState('Saqlanmadi — internetni tekshiring', true);
          return false;
        });
    };

    attemptSave(true).then(function (ok) {
      state.pendingSaves = Math.max(0, state.pendingSaves - 1);
      if (ok && state.pendingSaves === 0 && !state.submitting) {
        setSaveState('Javob saqlandi ✓');
      }
    });
  }

  /* ------------------------------- Yakunlash ----------------------------- */

  function autoSubmit() {
    if (state.submitting || !state.token) return;
    setSaveState('Vaqt tugadi — yakunlanmoqda…', true);
    doSubmit(true);
  }

  function doSubmit(auto) {
    if (state.submitting) return;
    if (!auto) {
      var answered = Object.keys(state.answers).length;
      var left = state.questions.length - answered;
      var question = left > 0
        ? 'Hali ' + left + ' savolga javob bermadingiz. Imtihonni yakunlaysizmi?'
        : 'Imtihonni yakunlaysizmi? Javoblarni o‘zgartirish mumkin bo‘lmaydi.';
      if (!window.confirm(question)) return;
    }

    state.submitting = true;
    var btn = $('#submit-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Yakunlanmoqda…'; }
    stopTimer();

    api('POST', API + '/attempts/' + state.token + '/submit').then(function (res) {
      if (!res.ok) {
        state.submitting = false;
        if (btn) { btn.disabled = false; btn.textContent = 'Imtihonni yakunlash'; }
        var errEl = $('#run-error');
        errEl.textContent = errText(res);
        errEl.hidden = false;
        return;
      }
      renderResult(res.data);
    }).catch(function () {
      state.submitting = false;
      if (btn) { btn.disabled = false; btn.textContent = 'Imtihonni yakunlash'; }
      var errEl = $('#run-error');
      errEl.textContent = 'Tarmoq xatosi — yakunlashni qayta urinib ko‘ring.';
      errEl.hidden = false;
    });
  }

  /* -------------------------------- Natija ------------------------------- */

  function loadResult() {
    if (!state.token) return;
    api('GET', API + '/attempts/' + state.token + '/result').then(function (res) {
      if (!res.ok) {
        showError(errText(res));
        return;
      }
      renderResult(res.data);
    }).catch(function () {
      showError('Natijani yuklab bo‘lmadi. Internetni tekshirib, sahifani yangilang.');
    });
  }

  function renderResult(data) {
    stopTimer();
    state.result = data;
    state.attempt = data.attempt;
    state.questions = data.questions || [];

    show('result');
    window.scrollTo(0, 0);

    var expired = data.attempt.status === 'expired';
    $('#result-eyebrow').textContent = expired ? 'Vaqt tugadi' : 'Natija';
    $('#result-title').textContent = (data.exam && data.exam.title) || 'Imtihon';

    var score = data.attempt.score === null ? 0 : Number(data.attempt.score);
    var max = data.attempt.max_score === null ? 0 : Number(data.attempt.max_score);
    $('#score-value').textContent = score;
    $('#score-max').textContent = '/ ' + max;
    $('#score-label').textContent = 'ball';

    var percent = max > 0 ? Math.round((score / max) * 100) : 0;
    $('#result-note').textContent = expired
      ? 'Vaqt tugadi — javoblaringiz avtomatik yakunlandi. Natija: ' + percent + '%.'
      : 'Imtihon yakunlandi. Natija: ' + percent + '%.';

    var list = $('#result-list');
    list.innerHTML = '';

    state.questions.forEach(function (q, index) {
      var item = el('div', 'res-item' + (q.is_correct ? ' is-ok' : ' is-bad'));

      var head = el('div', 'res-head');
      head.appendChild(el('span', 'q-index', (index + 1) + '.'));
      head.appendChild(el('p', 'res-prompt', q.prompt));
      head.appendChild(el('span', 'res-badge', q.is_correct ? 'To‘g‘ri' : 'Noto‘g‘ri'));
      item.appendChild(head);

      var chosen = q.chosen_index === null || q.chosen_index === undefined
        ? null
        : (q.options || [])[q.chosen_index];

      var line = el('p', 'res-answer');
      line.appendChild(el('span', 'exam-muted', 'Sizning javobingiz: '));
      line.appendChild(el('strong', null, chosen === null || chosen === undefined ? 'javob berilmagan' : chosen));
      item.appendChild(line);

      var points = el('p', 'exam-muted', q.is_correct ? '+' + q.points + ' ball' : '0 / ' + q.points + ' ball');
      item.appendChild(points);

      list.appendChild(item);
    });

    if (state.token) rememberToken(state.token);
  }

  /* ------------------------------- Yuklash ------------------------------- */

  function resume(token) {
    api('GET', API + '/attempts/' + token).then(function (res) {
      if (!res.ok) {
        forgetToken();
        if (examId) loadInfo();
        else showError(errText(res));
        return;
      }
      state.token = token;
      if (res.data.attempt.status === 'in_progress') {
        renderRun(res.data);
      } else {
        loadResult();
      }
    }).catch(function () {
      showError('Server bilan bog‘lanib bo‘lmadi. Internetni tekshirib, sahifani yangilang.');
    });
  }

  function loadInfo() {
    api('GET', API + '/exams/' + examId).then(function (res) {
      if (!res.ok) {
        showError(errText(res));
        return;
      }
      renderStart(res.data.exam);
    }).catch(function () {
      showError('Server bilan bog‘lanib bo‘lmadi. Internetni tekshirib, sahifani yangilang.');
    });
  }

  function boot() {
    $('#submit-btn').addEventListener('click', function () { doSubmit(false); });

    if (urlToken && TOKEN_RE.test(urlToken)) {
      state.token = urlToken;
      resume(urlToken);
      return;
    }

    if (!examId || examId < 1) {
      showError('Havolada imtihon raqami yo‘q. Admin paneldagi havoladan foydalaning.');
      return;
    }

    var saved = '';
    try { saved = window.localStorage.getItem(storageKey()) || ''; } catch (err) { saved = ''; }
    if (saved && TOKEN_RE.test(saved)) {
      state.token = saved;
      resume(saved);
      return;
    }

    loadInfo();
  }

  boot();
})();
