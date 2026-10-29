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

  function doLogout() {
    api("POST", "/api/logout", {}).then(function () {
      state.admin = false;
      state.materials = [];
      closeEditor();
      renderSession();
      $("#login-user").value = "";
      $("#login-pass").value = "";
    }).catch(function () { /* serverga ulanib boʻlmasa — sessiya baribir tugaydi */ });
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
