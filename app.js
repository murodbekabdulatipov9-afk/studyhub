/* ==========================================================================
   StudyHub — SAYT MANTIGʻI
   --------------------------------------------------------------------------
   1) Materiallar serverdan olinadi (/api/materials).
   2) Server ishlamasa (masalan, sayt oddiy hostingda ochilsa) —
      avtomatik ravishda data.js dagi namuna materiallarga qaytadi.
   3) Qidiruv, kategoriya filtri va sahifa havolasi (hash) avvalgidek ishlaydi.
   ========================================================================== */

(function () {
  "use strict";

  /* ----------------------------- HOLAT -------------------------------- */
  // state — sahifa oʻzgaruvchilari. filter:"hammasi" — barcha fanlar tanlangan.
  // page — ochiq tafsilotlar sahifasidagi material idsi ("0" — tafsilot ochiq emas).
  var state = {
    materials: [],
    categories: [],
    query: "",     // qidiruv maydonidagi matn
    filter: "hammasi", // tanlangan kategoriya (yoki "hammasi")
    page: "0"
  };

  /* ------------------------- YORDAMCHI FUNKSIYALAR --------------------- */

  // Berilgan stringdagi maxsus belgilar (html metamaʼlumotlari) xavfsiz matnga aylantiriladi
  function esc(text) {
    return String(text == null ? "" : text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // Matnni koʻrsatish uchun qisqartiradi (N ta belgidan oshsa, oxiriga "…" qoʻyadi)
  function clip(text, max) {
    var s = String(text || "");
    return s.length > max ? s.slice(0, max - 1) + "…" : s;
  }

  // Kategoriyani id boʻyicha topadi, topilmasa null qaytaradi
  function categoryById(id) {
    for (var i = 0; i < state.categories.length; i++) {
      if (state.categories[i].id === id) return state.categories[i];
    }
    return null;
  }

  function categorySelectValue() {
    var el = document.getElementById("category-select");
    return el && el.value ? el.value : "hammasi";
  }

  function materialById(id) {
    for (var i = 0; i < state.materials.length; i++) {
      if (String(state.materials[i].id) === String(id)) return state.materials[i];
    }
    return null;
  }

  // "aria-current" — aynan ochiq boʻlgan sahifani bildiradi (faqat bitta boʻlishi mumkin)
  function markActiveLinks() {
    var links = document.querySelectorAll("[data-page]");
    var active = null;
    if (state.page !== "0") active = "material";
    else if (state.query || state.filter !== "hammasi") active = "index";
    else active = (location.pathname.split("/").pop() || "index.html");
    if (active === "") active = "index.html";
    Array.prototype.forEach.call(links, function (a) {
      var target = a.getAttribute("href").split("/").pop() || "index.html";
      if (target === active) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
  }

  /* ------------------------- SAHIFALASH (HASH) ------------------------- */

  // Brauzer manzilidagi #12 — ochiq material idsi. "0" — hech narsa ochiq emas.
  function readHash() {
    var raw = location.hash.replace(/^#/, "");
    if (!raw || !/^\d+$/.test(raw)) return "0";
    return raw;
  }

  function writeHash(id) {
    var next = "#" + id;
    if (location.hash !== next) {
      history.pushState(null, "", next);
    }
  }

  function route() {
    state.page = readHash();
    render();
  }

  window.addEventListener("hashchange", route);
  window.addEventListener("popstate", route);

  /* ------------------------- DATA YUKLASH (API) ------------------------ */

  // Serverdan materiallarni olish; muvaffaqiyatsiz boʻlsa — data.js namunalari
  function loadMaterials() {
    return fetch("/api/materials")
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (data && Array.isArray(data.materials)) state.materials = data.materials;
      })
      .catch(function () { /* server yoʻq — fallback quyida */ })
      .then(function () {
        if (!state.materials.length && typeof STUDYHUB_MATERIALS !== "undefined" &&
            Array.isArray(STUDYHUB_MATERIALS)) {
          state.materials = STUDYHUB_MATERIALS;
        }
      });
  }

  /* ---------------------------- KARTALAR ------------------------------- */

  // Bitta material kartasini HTML koʻrinishida qaytaradi
  function materialCard(m) {
    var cat = categoryById(m.category);
    var sampleBadge = m.sample !== false
      ? '<span class="badge-sample">Namuna</span>'
      : '<span class="badge-sample badge-added">Qoʻshilgan</span>';
    var cardMeta = esc(m.format || "");
    if (m.pdf) cardMeta += (cardMeta ? " · " : "") + "PDF";

    return (
      '<article class="card">' +
        '<div class="card-top">' +
          '<span class="card-cat">' + esc(cat ? cat.name : m.category) + "</span>" +
          sampleBadge +
        "</div>" +
        "<h3>" + esc(clip(m.title, 80)) + "</h3>" +
        '<p class="card-desc">' + esc(clip(m.description, 140)) + "</p>" +
        '<div class="card-meta">' +
          '<span class="card-format">' + cardMeta + "</span>" +
          (m.type ? '<span class="card-type">' + esc(m.type) + "</span>" : "") +
        "</div>" +
        '<a class="btn btn-outline" href="#' + esc(m.id) + '" data-detail="' + esc(m.id) + '">Batafsil</a>' +
      "</article>"
    );
  }

  // Materiallar roʻyxatini (qidiruv + filtr bilan) chiqaradi
  function renderGrid() {
    var grid = document.getElementById("material-grid");
    if (!grid) return;

    var q = state.query.trim().toLowerCase();
    var found = state.materials.filter(function (m) {
      var okCat = state.filter === "hammasi" || m.category === state.filter;
      if (!okCat) return false;
      if (!q) return true;
      var hay = [m.title, m.description, m.type, m.category]
        .concat(m.topics || [])
        .join(" ").toLowerCase();
      return hay.indexOf(q) !== -1;
    });

    var countEl = document.getElementById("results-count");
    if (countEl) {
      if (q || state.filter !== "hammasi") {
        countEl.textContent = found.length + " ta material topildi";
      } else {
        countEl.textContent = state.materials.length + " ta material mavjud";
      }
    }

    if (!found.length) {
      grid.innerHTML =
        '<div class="empty-state">' +
          "<p><strong>Hech narsa topilmadi.</strong></p>" +
          "<p>Boshqa soʻz bilan qidiring yoki boshqa fan tanlang.</p>" +
        "</div>";
      return;
    }

    grid.innerHTML = found.map(materialCard).join("");
  }

  /* ------------------------- KATEGORIYA KARTALARI ---------------------- */

  function countIn(catId) {
    return state.materials.filter(function (m) { return m.category === catId; }).length;
  }

  function renderCategories() {
    var grid = document.getElementById("category-grid");
    if (!grid) return;

    grid.innerHTML = state.categories.map(function (c) {
      return (
        '<button class="card card-cat" type="button" data-cat="' + esc(c.id) + '">' +
          '<span class="cat-icon" aria-hidden="true">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
              iconPaths(c.icon) +
            "</svg>" +
          "</span>" +
          "<h3>" + esc(c.name) + "</h3>" +
          '<p class="cat-short">' + esc(c.short || c.description) + "</p>" +
          '<span class="cat-count">' + countIn(c.id) + " ta material</span>" +
        "</button>"
      );
    }).join("");

    Array.prototype.forEach.call(grid.querySelectorAll("[data-cat]"), function (btn) {
      btn.addEventListener("click", function () {
        var id = btn.getAttribute("data-cat");
        state.filter = id;
        state.page = "0";
        // Boʻlim tanlanganda qidiruv matni tozalanadi — aks holda roʻyxat
        // kutilmaganda boʻsh koʻrinishi mumkin.
        state.query = "";
        var inputEl = document.getElementById("search-input");
        if (inputEl) inputEl.value = "";
        var sel = document.getElementById("category-select");
        if (sel) sel.value = id;
        writeHash("0");
        render();
        var results = document.getElementById("materials");
        if (results) results.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
  }

  function iconPaths(name) {
    switch (name) {
      case "cross":   return '<path d="M12 3v18M3 12h18"/>';
      case "leaf":    return '<path d="M11 20A7 7 0 0 1 4 13c0-6 7-9 16-9 0 9-4 16-9 16Z"/><path d="M4 20c3-6 7-9 12-11"/>';
      case "flask":   return '<path d="M9 3h6M10 3v6L4.5 18a2 2 0 0 0 1.8 3h11.4a2 2 0 0 0 1.8-3L14 9V3"/><path d="M7.5 15h9"/>';
      case "chat":    return '<path d="M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5Z"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01"/>';
      case "book":    return '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z"/>';
      default:        return '<circle cx="12" cy="12" r="9"/>';
    }
  }

  /* -------------------------- TAFSILOTLAR SAHIFASI -------------------- */

  // Material haqida toʻliq maʼlumot blokini chiqaradi.
  // backHref berilsa — «orqaga» oddiy havola boʻladi (material.html uchun).
  function detailHtml(m, backHref) {
    var back = backHref
      ? '<div class="back-row"><a class="back-link" href="' + esc(backHref) + '">← Materiallarga qaytish</a></div>'
      : '<div class="back-row"><a class="back-link" href="#" data-back>← Orqaga qaytish</a></div>';
    var cat = categoryById(m.category);
    var sampleStatus = m.sample
      ? "Namuna (misol) maʼlumot — tekshirilmagan."
      : "Admin panel orqali qoʻshilgan maʼlumot.";
    var topics = (m.topics && m.topics.length)
      ? '<h3>Qamrov</h3><ul class="detail-topics">' +
        m.topics.map(function (t) { return "<li>" + esc(t) + "</li>"; }).join("") + "</ul>"
      : "";
    var specRows = [
      ["Fan", cat ? cat.name : m.category],
      ["Turi", m.type || "—"],
      ["Format", m.format || "—"],
      ["Holat", sampleStatus]
    ];
    var pdfBtn = m.pdf && m.pdf.url
      ? '<a class="btn" href="' + esc(m.pdf.url) + '" target="_blank" rel="noopener">PDF ochish</a>'
      : "";
    var note = m.pdf ? "" :
      "<p class=\"detail-note\">Bu material uchun PDF fayl hali yuklanmagan.</p>";

    return (
      back +
      '<article class="detail">' +
        '<div class="detail-badges">' +
          '<span class="card-cat">' + esc(cat ? cat.name : m.category) + "</span>" +
          '<span class="badge-sample' + (m.sample === false ? ' badge-added' : '') + '">' + (m.sample === false ? "Qoʻshilgan" : "Namuna") + "</span>" +
          (m.type ? '<span class="badge-type">' + esc(m.type) + "</span>" : "") +
        "</div>" +
        "<h1>" + esc(m.title) + "</h1>" +
        (m.description ? '<p class="detail-lead">' + esc(m.description) + "</p>" : "") +
        '<div class="detail-body">' +
          (m.details ? '<h3>Tavsif</h3><p>' + esc(m.details) + "</p>" : "") +
          topics +
        "</div>" +
        '<table class="detail-spec"><tbody>' +
          specRows.map(function (r) {
            return "<tr><th>" + esc(r[0]) + "</th><td>" + esc(r[1]) + "</td></tr>";
          }).join("") +
        "</tbody></table>" +
        '<div class="detail-actions">' +
          pdfBtn +
          '<a class="btn btn-outline" href="request.html">Talab qoldirish</a>' +
        "</div>" +
        note +
      "</article>"
    );
  }

  // material.html (?id=5) — alohida tafsilotlar sahifasi
  function renderMaterialPage() {
    var wrap = document.getElementById("material-detail");
    if (!wrap) return false;
    var m = (location.search.match(/[?&]id=([^&#]+)/) || [])[1];
    var found = m ? materialById(decodeURIComponent(m)) : null;
    if (found) {
      wrap.innerHTML = detailHtml(found, "index.html#materiallar");
      document.title = found.title + " — StudyHub";
    } else {
      wrap.innerHTML =
        '<div class="empty"><h3>Material topilmadi</h3>' +
        "<p>Bunday idli material yoʻq yoki u oʻchirilgan boʻlishi mumkin.</p>" +
        '<a class="btn btn-primary" href="index.html#materiallar">Materiallarga qaytish</a></div>';
    }
    return true;
  }

  /* ----------------------------- RENDER -------------------------------- */

  // Butun sahifani holatga qarab yangilaydi
  function render() {
    // 0) material.html — shu sahifa faqat bitta materialni koʻrsatadi
    if (renderMaterialPage()) return;

    var grid = document.getElementById("material-grid");
    var detailWrap = document.getElementById("detail-wrap");
    var resultsSection = document.getElementById("materials");
    var detailSection = document.getElementById("detail-section");

    // 1) Agar #id boʻlsa — tafsilotlar sahifasini koʻrsatamiz
    if (state.page !== "0") {
      var m = materialById(state.page);
      if (m && detailWrap) {
        detailWrap.innerHTML = detailHtml(m);
        if (detailSection) detailSection.hidden = false;
        if (grid) grid.hidden = true;
        if (resultsSection) resultsSection.hidden = true;
        markActiveLinks();
        return;
      }
      // Material topilmadi → tafsilotlarni yopib, roʻyxatga qaytamiz
      state.page = "0";
      if (detailWrap) detailWrap.innerHTML = "";
    }

    if (detailSection) detailSection.hidden = true;
    if (grid) grid.hidden = false;
    if (resultsSection) resultsSection.hidden = false;

    renderGrid();
    renderCategories();
    markActiveLinks();

    var hint = document.getElementById("search-hint");
    if (hint) {
      hint.textContent = state.materials.length
        ? state.materials.length + " ta material mavjud"
        : "Materiallar yoʻq";
    }
  }

  /* --------------------------- TADBILAR ------------------------------- */

  function bind() {
    // Qidiruv formasi: Enter yoki «Qidirish» sahifani qayta yuklamasligi kerak
    var form = document.getElementById("search-form");
    if (form) {
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        var input = document.getElementById("search-input");
        state.query = input ? input.value : "";
        state.page = "0";
        render();
        var results = document.getElementById("materials");
        if (results) results.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }

    // Qidiruv maydoni
    var search = document.getElementById("search-input");
    if (search) {
      search.addEventListener("input", function () {
        state.query = search.value;
        state.page = "0";
        if (detailWrapClear) detailWrapClear();
        render();
      });
    }

    // Kategoriya tanlash (select)
    var sel = document.getElementById("category-select");
    if (sel) {
      sel.addEventListener("change", function () {
        state.filter = sel.value;
        state.page = "0";
        if (detailWrapClear) detailWrapClear();
        render();
      });
    }

    // Batafsil tugmasi — hash orqali ochadi (default hash almashishiga yoʻl qoʻyamiz)
    document.addEventListener("click", function (e) {
      var a = e.target.closest ? e.target.closest("[data-detail]") : null;
      if (a) {
        // hashchange render() chaqiradi
        return;
      }
      var back = e.target.closest ? e.target.closest("[data-back]") : null;
      if (back) {
        e.preventDefault();
        history.pushState(null, "", location.pathname + location.search);
        state.page = "0";
        render();
        var top = document.getElementById("materials");
        if (top) top.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });

    // "Hammasi" tugmasi
    var reset = document.getElementById("reset-filter");
    if (reset) {
      reset.addEventListener("click", function () {
        state.filter = "hammasi";
        state.query = "";
        var s = document.getElementById("search-input");
        if (s) s.value = "";
        var s2 = document.getElementById("category-select");
        if (s2) s2.value = "hammasi";
        render();
      });
    }

    // Mobil menyu
    var header = document.getElementById("site-header");
    var toggle = document.getElementById("nav-toggle");
    if (header && toggle) {
      toggle.addEventListener("click", function () {
        var open = header.classList.toggle("is-open");
        toggle.setAttribute("aria-expanded", open ? "true" : "false");
      });
    }

    // Joriy yil (footer)
    var year = document.getElementById("year");
    if (year) year.textContent = String(new Date().getFullYear());
  }

  var detailWrapClear = function () {
    var wrap = document.getElementById("detail-wrap");
    if (wrap) wrap.innerHTML = "";
    if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  };

  /* ----------------------------- ISHGA TUSHIRISH ----------------------- */

  document.addEventListener("DOMContentLoaded", function () {
    if (typeof STUDYHUB_CATEGORIES !== "undefined" && Array.isArray(STUDYHUB_CATEGORIES)) {
      state.categories = STUDYHUB_CATEGORIES;
    }
    state.page = readHash();
    bind();

    loadMaterials().then(function () {
      render();
    });
  });
})();
