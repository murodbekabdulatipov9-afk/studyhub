/* ==========================================================================
   StudyHub — ADMIN PANEL MANTIGʻI
   --------------------------------------------------------------------------
   Bu fayl faqat admin.html ichida ishlaydi. U hech qanday parol saqlamaydi:
   login soʻrovi serverga yuboriladi va javobni server beradi
   (lib/Auth.pm). Agar cookie yaroqsiz boʻlsa, server har bir amalni
   401 Unauthorized bilan rad etadi — brauzerdagi tugmalarga qaramaydi.
   ========================================================================== */

(function () {
  "use strict";

  var $ = function (sel) { return document.querySelector(sel); };

  var state = {
    admin: false,       // server bergan holat
    materials: [],      // serverdagi roʻyxat
    editingId: null,    // tahrirlayotgan material (null = yangi)
    file: null          // tanlangan PDF (File obyekti)
  };

  /* ----------------------------- Yordamchilar -------------------------- */

  function show(el, on) { if (el) el.hidden = !on; }

  function setMsg(el, text, isError) {
    if (!el) return;
    el.textContent = text || "";
    el.className = isError ? "msg-error" : "msg-ok";
    el.hidden = !text;
  }

  function api(method, url, body) {
    return fetch(url, {
      method: method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          var err = new Error(data.error || "Server xatosi (" + res.status + ")");
          err.fields = data.fields;
          err.status = res.status;
          throw err;
        }
        return data;
      });
    });
  }

  function fileToBase64(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var dataUrl = String(reader.result);
        resolve(dataUrl.slice(dataUrl.indexOf(",") + 1));   // "data:...;base64," dan keyingi qism
      };
      reader.onerror = function () { reject(new Error("Faylni oʻqib boʻlmadi")); };
      reader.readAsDataURL(file);
    });
  }

  function categoryById(id) {
    var list = (typeof STUDYHUB_CATEGORIES !== "undefined") ? STUDYHUB_CATEGORIES : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return null;
  }

  function esc(text) {
    return String(text == null ? "" : text)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /* ------------------------------- Views -------------------------------- */

  function renderSession() {
    show($("#login-view"), !state.admin);
    show($("#panel-view"), state.admin);
    show($("#logout-btn"), state.admin);
  }

  function renderRows() {
    var tbody = $("#admin-rows");
    if (!tbody) return;

    $("#admin-count").textContent = state.materials.length + " ta material mavjud";

    if (!state.materials.length) {
      tbody.innerHTML =
        '<tr><td colspan="6" class="row-empty">Hozircha material yoʻq. ' +
        '«Yangi material» tugmasini bosing.</td></tr>';
      return;
    }

    tbody.innerHTML = state.materials.map(function (m) {
      var cat = categoryById(m.category);
      var status = m.sample
        ? '<span class="pill">Namuna</span>'
        : '<span class="pill pill-ok">Qoʻshilgan</span>';
      var pdf = m.pdf ? '<span class="pill pill-ok">PDF</span>' : '<span class="pill">yoʻq</span>';
      return (
        "<tr>" +
          '<td class="t-title">' + esc(m.title) + "</td>" +
          "<td>" + esc(cat ? cat.name : m.category) + "</td>" +
          "<td>" + esc(m.type || "—") + "</td>" +
          "<td>" + pdf + "</td>" +
          "<td>" + status + "</td>" +
          '<td><div class="admin-actions">' +
            '<button class="btn btn-outline btn-sm" data-edit="' + m.id + '" type="button">Tahrirlash</button>' +
            '<button class="btn btn-outline btn-sm" data-del="' + m.id + '" type="button">Oʻchirish</button>' +
          "</div></td>" +
        "</tr>"
      );
    }).join("");

    Array.prototype.forEach.call(tbody.querySelectorAll("[data-edit]"), function (btn) {
      btn.addEventListener("click", function () {
        openEditor(parseInt(btn.getAttribute("data-edit"), 10));
      });
    });
    Array.prototype.forEach.call(tbody.querySelectorAll("[data-del]"), function (btn) {
      btn.addEventListener("click", function () {
        removeMaterial(parseInt(btn.getAttribute("data-del"), 10));
      });
    });
  }

  function fillCategorySelect(selected) {
    var select = $("#m-category");
    var list = (typeof STUDYHUB_CATEGORIES !== "undefined") ? STUDYHUB_CATEGORIES : [];
    select.innerHTML = list.map(function (c) {
      var sel = c.id === selected ? " selected" : "";
      return '<option value="' + esc(c.id) + '"' + sel + ">" + esc(c.name) + "</option>";
    }).join("");
  }

  /* ------------------------------ Editor -------------------------------- */

  function openEditor(id) {
    state.editingId = id || null;
    state.file = null;

    var m = null;
    if (id) {
      for (var i = 0; i < state.materials.length; i++) {
        if (state.materials[i].id === id) { m = state.materials[i]; break; }
      }
      if (!m) return;
    }

    $("#editor-title").textContent = m ? "Materialni tahrirlash" : "Yangi material";
    $("#m-id").value = m ? m.id : "";
    $("#m-title").value = m ? m.title : "";
    $("#m-details").value = m ? (m.details || "") : "";
    $("#m-type").value = m ? (m.type || "") : "";
    $("#m-format").value = m ? (m.format || "") : "";
    $("#m-topics").value = m && m.topics ? m.topics.join("\n") : "";
    fillCategorySelect(m ? m.category : null);

    var desc = $("#m-desc");
    desc.value = m ? m.description : "";

    var fileInput = $("#m-file");
    fileInput.value = "";
    var current = $("#m-file-current");
    if (m && m.pdf) {
      current.textContent = "Hozir saqlangan PDF: " + m.pdf.name;
      current.hidden = false;
    } else {
      current.hidden = true;
    }

    setMsg($("#admin-error"), "");
    show($("#editor"), true);
    $("#editor").scrollIntoView({ behavior: "smooth", block: "start" });
    $("#m-title").focus();
  }

  function closeEditor() {
    show($("#editor"), false);
    state.editingId = null;
    state.file = null;
  }

  /* ------------------------------- CRUD --------------------------------- */

  function loadMaterials() {
    return api("GET", "/api/materials").then(function (data) {
      state.materials = data.materials || [];
      renderRows();
    }).catch(function (err) {
      setMsg($("#admin-error"), "Materiallarni yuklab boʻlmadi: " + err.message, true);
    });
  }

  function saveMaterial(e) {
    e.preventDefault();

    var payload = {
      title: $("#m-title").value,
      description: $("#m-desc").value,
      category: $("#m-category").value,
      details: $("#m-details").value,
      type: $("#m-type").value,
      format: $("#m-format").value,
      topics: $("#m-topics").value.split("\n").map(function (s) { return s.trim(); })
                .filter(Boolean)
    };

    var finish = function (base64) {
      if (base64) {
        payload.pdf_base64 = base64;
        payload.pdf_name = state.file.name;
      }
      var isEdit = !!state.editingId;
      var url = isEdit ? "/api/materials/" + state.editingId : "/api/materials";
      var method = isEdit ? "PUT" : "POST";

      $("#save-btn").disabled = true;

      api(method, url, payload).then(function () {
        setMsg($("#admin-ok"), isEdit ? "Material yangilandi." : "Material qoʻshildi.");
        closeEditor();
        return loadMaterials();
      }).catch(function (err) {
        var text = err.message;
        if (err.fields) {
          text = Object.keys(err.fields).map(function (k) { return err.fields[k]; }).join(" · ");
        }
        setMsg($("#admin-error"), text || "Saqlashda xatolik", true);
      }).then(function () {
        $("#save-btn").disabled = false;
      });
    };

    if (state.file) {
      if (state.file.size > 10 * 1024 * 1024) {
        setMsg($("#admin-error"), "PDF juda katta (10 MB dan oshmasligi kerak)", true);
        return;
      }
      if (state.file.type && state.file.type !== "application/pdf") {
        setMsg($("#admin-error"), "Faqat PDF fayl yuklash mumkin", true);
        return;
      }
      fileToBase64(state.file).then(finish).catch(function (err) {
        setMsg($("#admin-error"), err.message, true);
      });
    } else {
      finish(null);
    }
  }

  function removeMaterial(id) {
    var m = null;
    for (var i = 0; i < state.materials.length; i++) {
      if (state.materials[i].id === id) { m = state.materials[i]; break; }
    }
    var name = m ? m.title : "material";
    if (!window.confirm("«" + name + "» oʻchirilsinmi? Bu amalni ortga qaytarib boʻlmaydi.")) {
      return;
    }
    api("DELETE", "/api/materials/" + id).then(function () {
      setMsg($("#admin-ok"), "Material oʻchirildi.");
      if (state.editingId === id) closeEditor();
      return loadMaterials();
    }).catch(function (err) {
      setMsg($("#admin-error"), err.message, true);
    });
  }

  /* ------------------------------- Login -------------------------------- */

  function doLogin(e) {
    e.preventDefault();
    var user = $("#login-user").value;
    var pass = $("#login-pass").value;

    if (!user || !pass) {
      setMsg($("#login-error"), "Login va parolni kiriting", true);
      return;
    }

    $("#login-btn").disabled = true;
    api("POST", "/api/login", { username: user, password: pass }).then(function () {
      state.admin = true;
      setMsg($("#login-error"), "");
      renderSession();
      return loadMaterials();
    }).catch(function (err) {
      setMsg($("#login-error"), err.message, true);
    }).then(function () {
      $("#login-btn").disabled = false;
    });
  }

  function resetExamState() {
    examState.loaded = false;
    examState.list = [];
    examState.current = null;
    examState.results = null;
    examState.resultDetail = null;
    examState.resultsExamId = null;
    show($("#results-block"), false);
    show($("#result-detail"), false);
  }

  function doLogout() {
    api("POST", "/api/logout", {}).then(function () {
      state.admin = false;
      state.materials = [];
      closeEditor();
      resetExamState();
      show($("#questions-block"), false);
      show($("#exam-editor"), false);
      renderSession();
      $("#login-user").value = "";
      $("#login-pass").value = "";
    }).catch(function () { /* serverga ulanib boʻlmasa — sessiya baribir tugaydi */ });
  }

  /* ============================ IMTIHONLAR ==============================
     Barcha amallar serverdagi mavjud API orqali bajariladi:
       GET/POST      /api/exam/admin/exams
       GET/PUT/DELETE /api/exam/admin/exams/:id
       POST          /api/exam/admin/exams/:id/questions
       PUT/DELETE    /api/exam/admin/questions/:id
     Sessiya va CSRF server tomonida tekshiriladi; bu kod faqat ko‘rinish.
     `correct_index` bu yerda faqat admin formasida ishlatiladi.
     ====================================================================== */

  var examState = {
    loaded: false,          // ro‘yxat yuklanganmi
    list: [],               // GET /api/exam/admin/exams
    editingExamId: null,    // null = yangi imtihon
    current: null,          // { exam, questions } — ochilgan imtihon
    editingQuestionId: null,// null = yangi savol
    results: null,          // { exam, attempts } — ochilgan natijalar
    resultsExamId: null,    // natijalari ko‘rsatilayotgan imtihon
    resultDetail: null      // { attempt, exam, questions } — bitta talaba
  };

  var EXAM_STATUS_LABEL = { draft: "Qoralama", published: "E’lon qilingan", closed: "Yopilgan" };
  var OPTIONS_MIN = 2;
  var OPTIONS_MAX = 10;

  function errText(err) {
    if (err && err.fields) {
      return Object.keys(err.fields).map(function (k) { return err.fields[k]; }).join(" · ");
    }
    return (err && err.message) || "Noma’lum xatolik";
  }

  // Sessiya tugagan bo‘lsa foydalanuvchini login oynasiga qaytaramiz.
  function authExpired(err) {
    if (!err || err.status !== 401) return false;
    state.admin = false;
    examState.loaded = false;
    examState.list = [];
    examState.current = null;
    renderSession();
    setMsg($("#login-error"), "Sessiya tugagan. Qaytadan kiring.", true);
    return true;
  }

  function notify(prefix, text, isError) {
    var errEl = $("#" + prefix + "-error");
    var okEl = $("#" + prefix + "-ok");
    if (isError) {
      setMsg(okEl, "");
      setMsg(errEl, text, true);
    } else {
      setMsg(errEl, "");
      setMsg(okEl, text, false);
    }
  }

  function findExam(id) {
    for (var i = 0; i < examState.list.length; i++) {
      if (examState.list[i].id === id) return examState.list[i];
    }
    return null;
  }

  /* ----------------------------- Bo‘limlar ------------------------------ */

  function switchTab(name) {
    var isExams = name === "exams";
    show($("#materials-pane"), !isExams);
    show($("#exams-pane"), isExams);
    var mTab = $("#tab-materials"), eTab = $("#tab-exams");
    mTab.classList.toggle("is-active", !isExams);
    eTab.classList.toggle("is-active", isExams);
    mTab.setAttribute("aria-selected", isExams ? "false" : "true");
    eTab.setAttribute("aria-selected", isExams ? "true" : "false");
    if (!isExams) {
      show($("#results-block"), false);
      show($("#result-detail"), false);
    }
    if (isExams) loadExams(false);
  }

  /* ------------------------- Imtihonlar ro‘yxati ------------------------ */

  function statusPill(status) {
    var label = EXAM_STATUS_LABEL[status] || status;
    return '<span class="pill pill-' + esc(status) + '">' + esc(label) + "</span>";
  }

  function renderExams() {
    var tbody = $("#exam-rows");
    if (!tbody) return;

    $("#exam-count").textContent = examState.list.length + " ta imtihon";

    if (!examState.list.length) {
      tbody.innerHTML =
        '<tr><td colspan="5" class="row-empty">Hozircha imtihon yo‘q. ' +
        '«Yangi imtihon» tugmasini bosing.</td></tr>';
      return;
    }

    tbody.innerHTML = examState.list.map(function (x) {
      var actions =
        '<button class="btn btn-outline btn-sm" data-x-edit="' + x.id + '" type="button">Tahrirlash</button>' +
        '<button class="btn btn-outline btn-sm" data-x-questions="' + x.id + '" type="button">Savollar (' +
          (x.question_count || 0) + ')</button>';
      if (x.status === "published") {
        // Havola joriy sahifa manzilidan yasaladi — domen kodda yozilmaydi.
        actions +=
          '<button class="btn btn-outline btn-sm" data-x-copy="' + x.id + '" type="button">Havolani nusxalash</button>' +
          '<button class="btn btn-outline btn-sm" data-x-open="' + x.id + '" type="button">Imtihonni ochish</button>';
      }
      actions += '<button class="btn btn-outline btn-sm" data-x-results="' + x.id +
        '" type="button">Natijalar</button>';
      if (x.status === "draft") {
        actions += '<button class="btn btn-outline btn-sm" data-x-publish="' + x.id +
          '" type="button">Nashr etish</button>';
      }
      if (x.status !== "closed") {
        actions += '<button class="btn btn-outline btn-sm" data-x-close="' + x.id +
          '" type="button">Yopish</button>';
      }
      actions += '<button class="btn btn-outline btn-sm" data-x-del="' + x.id +
        '" type="button">O‘chirish</button>';

      return (
        "<tr>" +
          '<td class="t-title">' + esc(x.title) + "</td>" +
          "<td>" + statusPill(x.status) + "</td>" +
          "<td>" + esc(x.duration_minutes) + " daq.</td>" +
          "<td>" + esc(x.question_count || 0) + "</td>" +
          '<td><div class="admin-actions">' + actions + "</div></td>" +
        "</tr>"
      );
    }).join("");
  }

  function loadExams(force) {
    if (examState.loaded && !force) {
      renderExams();
      return Promise.resolve();
    }
    return api("GET", "/api/exam/admin/exams").then(function (data) {
      examState.list = data.exams || [];
      examState.loaded = true;
      renderExams();
    }).catch(function (err) {
      if (authExpired(err)) return;
      notify("exam", "Imtihonlarni yuklab bo‘lmadi: " + errText(err), true);
    });
  }

  function onExamRowClick(ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest("button") : null;
    if (!btn) return;

    var id = parseInt(btn.getAttribute("data-x-edit") || btn.getAttribute("data-x-questions") ||
      btn.getAttribute("data-x-publish") || btn.getAttribute("data-x-close") ||
      btn.getAttribute("data-x-del") || btn.getAttribute("data-x-copy") ||
      btn.getAttribute("data-x-open") || btn.getAttribute("data-x-results") || "", 10);
    if (!id) return;

    if (btn.hasAttribute("data-x-edit")) openExamEditor(id);
    else if (btn.hasAttribute("data-x-questions")) openQuestions(id);
    else if (btn.hasAttribute("data-x-publish")) changeExamStatus(id, "published");
    else if (btn.hasAttribute("data-x-close")) changeExamStatus(id, "closed");
    else if (btn.hasAttribute("data-x-del")) removeExam(id);
    else if (btn.hasAttribute("data-x-copy")) copyExamLink(id);
    else if (btn.hasAttribute("data-x-open")) openExamLink(id);
    else if (btn.hasAttribute("data-x-results")) openResults(id);
  }

  /* -------------------- Talaba havolasi va natijalar -------------------- */

  // Domen kodda taxmin qilinmaydi: joriy sahifa origin'i ishlatiladi.
  function examLink(id) {
    return window.location.origin + "/exam.html?id=" + id;
  }

  function copyExamLink(id) {
    var x = findExam(id);
    if (!x || x.status !== "published") {
      notify("exam", "Havola faqat e’lon qilingan imtihonlar uchun beriladi.", true);
      return;
    }
    var link = examLink(id);

    var done = function (ok) {
      if (ok) notify("exam", "Havola nusxalandi: " + link, false);
      else notify("exam", "Havolani nusxalab bo‘lmadi. Qo‘lda nusxalang: " + link, true);
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(link).then(function () { done(true); }, function () { fallbackCopy(link, done); });
      return;
    }
    fallbackCopy(link, done);
  }

  // Eski brauzer / Telegram ichki brauzeri uchun zaxira usul.
  function fallbackCopy(text, done) {
    try {
      var area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      var ok = document.execCommand("copy");
      document.body.removeChild(area);
      done(ok);
    } catch (err) {
      done(false);
    }
  }

  function openExamLink(id) {
    var x = findExam(id);
    if (!x || x.status !== "published") {
      notify("exam", "Imtihonni faqat e’lon qilingandan keyin ochish mumkin.", true);
      return;
    }
    window.open(examLink(id), "_blank", "noopener");
  }

  function openResults(id) {
    examState.resultsExamId = id;
    examState.resultDetail = null;
    notify("r", "");
    show($("#result-detail"), false);
    show($("#results-block"), true);
    $("#results-block").scrollIntoView({ behavior: "smooth", block: "start" });

    return api("GET", "/api/exam/admin/exams/" + id + "/attempts").then(function (data) {
      examState.results = { exam: data.exam, attempts: data.attempts || [] };
      renderResults();
    }).catch(function (err) {
      if (authExpired(err)) return;
      notify("r", "Natijalarni yuklab bo‘lmadi: " + errText(err), true);
    });
  }

  function fmtTime(value) {
    if (!value) return "—";
    var d = new Date(value);
    if (isNaN(d.getTime())) return String(value);
    var pad = function (n) { return String(n).padStart(2, "0"); };
    return pad(d.getDate()) + "." + pad(d.getMonth() + 1) + "." + d.getFullYear() +
      " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }

  var ATTEMPT_STATUS_LABEL = { in_progress: "Jarayonda", submitted: "Topshirilgan", expired: "Vaqti tugagan" };

  function renderResults() {
    var data = examState.results;
    if (!data) return;

    $("#r-exam-title").textContent = data.exam ? data.exam.title : "";
    $("#r-exam-note").textContent = data.attempts.length
      ? "Jami " + data.attempts.length + " ta urinish. Batafsil uchun «Batafsil» tugmasini bosing."
      : "Hozircha bu imtihonni hech kim topshirmagan.";

    var tbody = $("#result-rows");
    if (!data.attempts.length) {
      tbody.innerHTML = '<tr><td colspan="8" class="row-empty">Urinishlar yo‘q.</td></tr>';
      return;
    }

    tbody.innerHTML = data.attempts.map(function (a) {
      var status = ATTEMPT_STATUS_LABEL[a.status] || a.status;
      return "<tr>" +
        '<td class="t-title">' + esc(a.first_name) + '</td>' +
        "<td>" + esc(a.last_name) + "</td>" +
        "<td>" + esc(a.group) + "</td>" +
        "<td>" + esc(fmtTime(a.started_at)) + "</td>" +
        "<td>" + esc(fmtTime(a.submitted_at)) + "</td>" +
        '<td class="t-nowrap"><strong>' +
          (a.score === null ? "—" : esc(a.score)) + " / " +
          (a.max_score === null ? "—" : esc(a.max_score)) + "</strong></td>" +
        "<td>" + esc(status) + "</td>" +
        '<td><button class="btn btn-outline btn-sm" data-r-open="' + a.id + '" type="button">Batafsil</button></td>' +
      "</tr>";
    }).join("");
  }

  function onResultRowClick(ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest("[data-r-open]") : null;
    if (!btn) return;
    var id = parseInt(btn.getAttribute("data-r-open") || "", 10);
    if (!id) return;
    openResultDetail(id);
  }

  function openResultDetail(attemptId) {
    return api("GET", "/api/exam/admin/attempts/" + attemptId).then(function (data) {
      examState.resultDetail = data;
      renderResultDetail();
      show($("#result-detail"), true);
      $("#result-detail").scrollIntoView({ behavior: "smooth", block: "start" });
    }).catch(function (err) {
      if (authExpired(err)) return;
      notify("r", "Natijani yuklab bo‘lmadi: " + errText(err), true);
    });
  }

  function renderResultDetail() {
    var data = examState.resultDetail;
    if (!data) return;
    var a = data.attempt || {};

    $("#rd-title").textContent = (a.first_name || "") + " " + (a.last_name || "");
    $("#rd-meta").textContent =
      "Guruh: " + (a.group || "—") +
      " · Ball: " + (a.score === null ? "—" : a.score) + " / " + (a.max_score === null ? "—" : a.max_score) +
      " · Boshlangan: " + fmtTime(a.started_at) +
      " · Tugagan: " + fmtTime(a.submitted_at) +
      " · Holat: " + (ATTEMPT_STATUS_LABEL[a.status] || a.status || "—");

    var wrap = $("#rd-list");
    var questions = data.questions || [];
    if (!questions.length) {
      wrap.innerHTML = '<div class="q-empty">Savollar yo‘q.</div>';
      return;
    }

    wrap.innerHTML = questions.map(function (q, i) {
      var chosen = q.chosen_index === null || q.chosen_index === undefined
        ? null : q.options[q.chosen_index];
      var correct = q.options[q.correct_index];
      var cls = q.chosen_index === null || q.chosen_index === undefined
        ? "is-empty" : (q.is_correct ? "is-ok" : "is-bad");
      var badge = q.chosen_index === null || q.chosen_index === undefined
        ? "Javob berilmagan" : (q.is_correct ? "To‘g‘ri" : "Noto‘g‘ri");

      return '<div class="rd-item ' + cls + '">' +
        '<div class="res-head">' +
          '<span class="q-num">' + (i + 1) + '</span>' +
          '<p class="res-prompt">' + esc(q.prompt) + '</p>' +
          '<span class="res-badge">' + esc(badge) + '</span>' +
        '</div>' +
        '<p class="res-answer"><span class="exam-muted">Talaba javobi: </span><strong>' +
          esc(chosen === null || chosen === undefined ? "—" : chosen) + '</strong></p>' +
        '<p class="res-answer"><span class="exam-muted">To‘g‘ri javob: </span><strong>' +
          esc(correct === undefined ? "—" : correct) + '</strong>' +
          ' <span class="exam-pill">' + esc(q.points) + ' ball</span></p>' +
      '</div>';
    }).join("");
  }

  /* --------------------------- Imtihon formasi -------------------------- */

  function openExamEditor(id) {
    var x = null;
    if (id) {
      x = findExam(id);
      if (!x) return;
    }

    examState.editingExamId = x ? x.id : null;
    $("#exam-editor-title").textContent = x ? "Imtihonni tahrirlash" : "Yangi imtihon";
    $("#e-id").value = x ? x.id : "";
    $("#e-title").value = x ? x.title : "";
    $("#e-desc").value = x ? (x.description || "") : "";
    $("#e-duration").value = x ? x.duration_minutes : 30;
    $("#exam-save-btn").textContent = x ? "Saqlash" : "Imtihon yaratish";

    notify("exam", "");
    show($("#exam-editor"), true);
    $("#exam-editor").scrollIntoView({ behavior: "smooth", block: "start" });
    $("#e-title").focus();
  }

  function saveExam(ev) {
    ev.preventDefault();

    var payload = {
      title: $("#e-title").value.trim(),
      description: $("#e-desc").value.trim(),
      duration_minutes: parseInt($("#e-duration").value, 10)
    };

    if (payload.title.length < 3) {
      notify("exam", "Nomi kamida 3 belgidan iborat bo‘lishi kerak", true);
      return;
    }
    if (!(payload.duration_minutes >= 1 && payload.duration_minutes <= 480)) {
      notify("exam", "Davomiylik 1–480 daqiqa oralig‘ida butun son bo‘lishi kerak", true);
      return;
    }

    var isEdit = !!examState.editingExamId;
    var url = isEdit ? "/api/exam/admin/exams/" + examState.editingExamId : "/api/exam/admin/exams";

    $("#exam-save-btn").disabled = true;
    api(isEdit ? "PUT" : "POST", url, payload).then(function () {
      notify("exam", isEdit ? "Imtihon yangilandi." : "Imtihon yaratildi (qoralama).", false);
      show($("#exam-editor"), false);
      examState.editingExamId = null;
      return loadExams(true);
    }).catch(function (err) {
      if (authExpired(err)) return;
      notify("exam", errText(err), true);
    }).then(function () {
      $("#exam-save-btn").disabled = false;
    });
  }

  function changeExamStatus(id, status) {
    var x = findExam(id);
    if (!x) return;
    if (status === "closed" && !window.confirm(
      "«" + x.title + "» yopilsinmi? Yopilgandan so‘ng savollarni o‘zgartirib bo‘lmaydi.")) {
      return;
    }

    api("PUT", "/api/exam/admin/exams/" + id, { status: status }).then(function () {
      notify("exam", status === "published" ? "Imtihon e’lon qilindi." : "Imtihon yopildi.", false);
      return loadExams(true).then(function () {
        if (examState.current && examState.current.exam.id === id) return openQuestions(id, true);
      });
    }).catch(function (err) {
      if (authExpired(err)) return;
      notify("exam", errText(err), true);
    });
  }

  function removeExam(id) {
    var x = findExam(id);
    var name = x ? x.title : "imtihon";
    if (!window.confirm("«" + name + "» o‘chirilsinmi? Bu amalni ortga qaytarib bo‘lmaydi.")) {
      return;
    }

    api("DELETE", "/api/exam/admin/exams/" + id).then(function () {
      notify("exam", "Imtihon o‘chirildi.", false);
      if (examState.current && examState.current.exam.id === id) {
        examState.current = null;
        show($("#questions-block"), false);
      }
      if (examState.editingExamId === id) {
        examState.editingExamId = null;
        show($("#exam-editor"), false);
      }
      return loadExams(true);
    }).catch(function (err) {
      if (authExpired(err)) return;
      notify("exam", errText(err), true);
    });
  }

  /* ------------------------------- Savollar ----------------------------- */

  function openQuestions(id, silent) {
    return api("GET", "/api/exam/admin/exams/" + id).then(function (data) {
      examState.current = { exam: data.exam, questions: data.questions || [] };
      renderQuestions();
      if (!silent) {
        show($("#questions-block"), true);
        $("#questions-block").scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }).catch(function (err) {
      if (authExpired(err)) return;
      notify("exam", "Savollarni yuklab bo‘lmadi: " + errText(err), true);
    });
  }

  function renderQuestions() {
    var cur = examState.current;
    if (!cur) {
      show($("#questions-block"), false);
      return;
    }

    var locked = cur.exam.status !== "draft";
    $("#q-exam-title").textContent = cur.exam.title;
    $("#q-exam-note").textContent = locked
      ? "Holat: " + (EXAM_STATUS_LABEL[cur.exam.status] || cur.exam.status) +
        " — savollarni faqat qoralama holatida o‘zgartirish mumkin."
      : "Jami " + cur.questions.length + " savol. Savol qo‘shish, tahrirlash va o‘chirish mumkin.";

    show($("#q-editor"), !locked);
    resetQuestionForm(null);
    notify("q", "");

    var list = $("#q-list");
    if (!cur.questions.length) {
      list.innerHTML = '<div class="q-empty">Hozircha savol yo‘q.' +
        (locked ? "" : " O‘ng tomondagi forma orqali qo‘shing.") + "</div>";
      return;
    }

    list.innerHTML = cur.questions.map(function (q, i) {
      var options = q.options.map(function (o, oi) {
        var correct = oi === q.correct_index;
        return '<li class="q-opt' + (correct ? " is-correct" : "") + '">' +
          '<span class="tick">' + (correct ? "✓" : "•") + "</span>" +
          "<span>" + esc(o) + "</span></li>";
      }).join("");

      var actions = locked ? "" :
        '<button class="btn btn-outline btn-sm" data-q-edit="' + q.id + '" type="button">Tahrirlash</button>' +
        '<button class="btn btn-outline btn-sm" data-q-del="' + q.id + '" type="button">O‘chirish</button>';

      return '<div class="q-item">' +
        '<div class="q-item-head">' +
          '<p class="q-prompt"><span class="q-num">' + (i + 1) + '.</span> ' + esc(q.prompt) + '</p>' +
          '<div class="admin-actions">' + actions + '</div>' +
        '</div>' +
        '<ul class="q-opts">' + options + '</ul>' +
        '<div class="q-meta">' +
          '<span class="pill">' + esc(q.points) + ' ball</span>' +
          '<span class="pill">tartib: ' + esc(q.position) + '</span>' +
        '</div>' +
      '</div>';
    }).join("");
  }

  function optionRow(value, checked) {
    var row = document.createElement("div");
    row.className = "opt-row";
    row.innerHTML =
      '<input type="radio" name="q-correct" aria-label="To‘g‘ri javob">' +
      '<input type="text" maxlength="500" placeholder="Variant matni">' +
      '<button class="btn btn-outline btn-sm" type="button" data-opt-del aria-label="Variantni o‘chirish">×</button>';
    row.querySelector('input[type="text"]').value = value || "";
    row.querySelector('input[type="radio"]').checked = !!checked;
    return row;
  }

  function updateOptionControls() {
    var rows = $("#q-options").querySelectorAll(".opt-row");
    var count = rows.length;
    Array.prototype.forEach.call(rows, function (row) {
      row.querySelector("[data-opt-del]").disabled = count <= OPTIONS_MIN;
    });
    $("#q-add-option").disabled = count >= OPTIONS_MAX;
  }

  function resetQuestionForm(seed) {
    examState.editingQuestionId = seed ? seed.id : null;

    $("#q-id").value = seed ? seed.id : "";
    $("#q-prompt").value = seed ? seed.prompt : "";
    $("#q-points").value = seed ? seed.points : 1;
    $("#q-position").value = seed ? seed.position : "";
    $("#q-editor-title").textContent = seed ? "Savolni tahrirlash" : "Yangi savol";
    $("#q-save-btn").textContent = seed ? "Saqlash" : "Savol qo‘shish";
    show($("#q-cancel-btn"), !!seed);

    var wrap = $("#q-options");
    wrap.innerHTML = "";
    var options = seed ? seed.options : ["", ""];
    var correct = seed ? seed.correct_index : 0;
    options.forEach(function (o, i) {
      wrap.appendChild(optionRow(o, i === correct));
    });
    updateOptionControls();
  }

  function addOption() {
    var wrap = $("#q-options");
    if (wrap.querySelectorAll(".opt-row").length >= OPTIONS_MAX) return;
    wrap.appendChild(optionRow("", false));
    updateOptionControls();
    var inputs = wrap.querySelectorAll('input[type="text"]');
    if (inputs.length) inputs[inputs.length - 1].focus();
  }

  function onOptionClick(ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest("[data-opt-del]") : null;
    if (!btn) return;
    var row = btn.closest(".opt-row");
    var wrap = $("#q-options");
    if (!row || wrap.querySelectorAll(".opt-row").length <= OPTIONS_MIN) return;

    var wasChecked = row.querySelector('input[type="radio"]').checked;
    row.parentNode.removeChild(row);

    // To‘g‘ri javob belgilangan variant o‘chirildi — birinchisini belgilaymiz.
    if (wasChecked) {
      var first = wrap.querySelector('input[type="radio"]');
      if (first) first.checked = true;
    }
    updateOptionControls();
  }

  function saveQuestion(ev) {
    ev.preventDefault();
    var cur = examState.current;
    if (!cur) return;

    var rows = $("#q-options").querySelectorAll(".opt-row");
    var options = [];
    var correct = -1;
    Array.prototype.forEach.call(rows, function (row, i) {
      options.push(row.querySelector('input[type="text"]').value.trim());
      if (row.querySelector('input[type="radio"]').checked) correct = i;
    });

    var prompt = $("#q-prompt").value.trim();
    var points = parseInt($("#q-points").value, 10);
    var positionRaw = $("#q-position").value;
    var position = positionRaw ? parseInt(positionRaw, 10) : null;

    if (!prompt) {
      notify("q", "Savol matnini kiriting", true);
      $("#q-prompt").focus();
      return;
    }
    if (options.length < OPTIONS_MIN || options.length > OPTIONS_MAX) {
      notify("q", "2 dan 10 tagacha variant bo‘lishi kerak", true);
      return;
    }
    if (options.some(function (o) { return !o; })) {
      notify("q", "Har bir variant matni bo‘sh bo‘lmasligi kerak", true);
      return;
    }
    if (correct < 0) {
      notify("q", "To‘g‘ri javobni belgilang", true);
      return;
    }
    if (!(points >= 1 && points <= 100)) {
      notify("q", "Ball 1–100 oralig‘ida butun son bo‘lishi kerak", true);
      return;
    }

    var payload = {
      prompt: prompt,
      options: options,
      correct_index: correct,
      points: points
    };
    if (position) payload.position = position;

    var isEdit = !!examState.editingQuestionId;
    var url = isEdit
      ? "/api/exam/admin/questions/" + examState.editingQuestionId
      : "/api/exam/admin/exams/" + cur.exam.id + "/questions";

    $("#q-save-btn").disabled = true;
    api(isEdit ? "PUT" : "POST", url, payload).then(function () {
      return openQuestions(cur.exam.id, true).then(function () {
        notify("q", isEdit ? "Savol yangilandi." : "Savol qo‘shildi.", false);
        return loadExams(true);
      });
    }).catch(function (err) {
      if (authExpired(err)) return;
      notify("q", errText(err), true);
    }).then(function () {
      $("#q-save-btn").disabled = false;
    });
  }

  function onQuestionListClick(ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest("button") : null;
    if (!btn || !examState.current) return;

    var editId = btn.getAttribute("data-q-edit");
    var delId = btn.getAttribute("data-q-del");

    if (editId) {
      var id = parseInt(editId, 10);
      var q = null;
      examState.current.questions.forEach(function (item) {
        if (item.id === id) q = item;
      });
      if (q) resetQuestionForm(q);
      return;
    }

    if (delId) removeQuestion(parseInt(delId, 10));
  }

  function removeQuestion(id) {
    if (!examState.current) return;
    if (!window.confirm("Savol o‘chirilsinmi? Bu amalni ortga qaytarib bo‘lmaydi.")) return;

    var examId = examState.current.exam.id;
    api("DELETE", "/api/exam/admin/questions/" + id).then(function () {
      return openQuestions(examId, true).then(function () {
        notify("q", "Savol o‘chirildi.", false);
        return loadExams(true);
      });
    }).catch(function (err) {
      if (authExpired(err)) return;
      notify("q", errText(err), true);
    });
  }

  /* ------------------------------ Boshlash ------------------------------ */

  document.addEventListener("DOMContentLoaded", function () {
    // Mobil menyu (saytning boshqa sahifalari bilan bir xil)
    var header = $("#site-header"), toggle = $("#nav-toggle");
    if (header && toggle) {
      toggle.addEventListener("click", function () {
        var open = header.classList.toggle("is-open");
        toggle.setAttribute("aria-expanded", open ? "true" : "false");
      });
    }

    $("#login-form").addEventListener("submit", doLogin);
    $("#material-form").addEventListener("submit", saveMaterial);
    $("#new-btn").addEventListener("click", function () { openEditor(0); });
    $("#cancel-btn").addEventListener("click", closeEditor);
    $("#logout-btn").addEventListener("click", doLogout);

    $("#m-file").addEventListener("change", function () {
      state.file = this.files && this.files[0] ? this.files[0] : null;
    });

    /* ------------------------ Imtihonlar bo‘limi ----------------------- */
    $("#tab-materials").addEventListener("click", function () { switchTab("materials"); });
    $("#tab-exams").addEventListener("click", function () { switchTab("exams"); });

    $("#exam-new-btn").addEventListener("click", function () { openExamEditor(null); });
    $("#exam-form").addEventListener("submit", saveExam);
    $("#exam-cancel-btn").addEventListener("click", function () {
      show($("#exam-editor"), false);
      examState.editingExamId = null;
    });
    $("#exam-rows").addEventListener("click", onExamRowClick);

    $("#q-add-option").addEventListener("click", addOption);
    $("#q-options").addEventListener("click", onOptionClick);
    $("#q-cancel-btn").addEventListener("click", function () { resetQuestionForm(null); });
    $("#question-form").addEventListener("submit", saveQuestion);
    $("#q-list").addEventListener("click", onQuestionListClick);
    $("#q-close-btn").addEventListener("click", function () {
      examState.current = null;
      show($("#questions-block"), false);
    });

    /* ------------------------- Natijalar bo‘limi ----------------------- */
    $("#result-rows").addEventListener("click", onResultRowClick);
    $("#r-close-btn").addEventListener("click", function () {
      examState.results = null;
      examState.resultDetail = null;
      show($("#result-detail"), false);
      show($("#results-block"), false);
    });
    $("#rd-close-btn").addEventListener("click", function () {
      examState.resultDetail = null;
      show($("#result-detail"), false);
    });

    var year = $("#year");
    if (year) year.textContent = String(new Date().getFullYear());

    // Server bilan sessiya holatini aniqlaymiz: kirgan boʻlsak — panel,
    // aks holda — login formasi. Frontend faqat koʻrinishni boshqaradi;
    // haqiqiy tekshiruv serverda.
    api("GET", "/api/session").then(function (data) {
      state.admin = !!data.admin;
      renderSession();
      if (state.admin) return loadMaterials();
    }).catch(function () {
      renderSession();
    });
  });
})();
