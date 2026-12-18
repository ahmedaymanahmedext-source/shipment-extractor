(() => {
  const PINNED_KEY = "shipment_extractor_pinned_key_v1";
  const STATE_KEY = "shipment_extractor_saved_state_v1";
  const MODEL = "gemini-3.5-flash-lite";
  const BATCH_SIZE = 3;
  const MAX_DIM = 900;
  const QUALITY = 0.65;

  const $ = (id) => document.getElementById(id);
  const apiKeyInput = $("apiKeyInput");
  const pinKeyBtn = $("pinKeyBtn");
  const keyStatus = $("keyStatus");
  const reportDate = $("reportDate");
  const errorBox = $("errorBox");
  const noteBox = $("noteBox");
  if (reportDate && !reportDate.value) {
    reportDate.value = new Date().toISOString().slice(0, 10);
  }

  let fmFiles = [];
  let fmRowsByFile = [];
  let fmRows = [];
  let failedIndices = [];
  let activeJob = null;
  let actualRows = [];
  let dash1Rows = [];
  let dash2Rows = [];
  let saveTimer = null;

  const isBlobLike = (f) =>
    typeof Blob !== "undefined" && (f instanceof Blob || (f && typeof f.arrayBuffer === "function"));

  const isImageFile = (f) =>
    isBlobLike(f) &&
    (/^image\//i.test(f.type || "") || /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(f.name || ""));

  const safeCreateObjectUrl = (f) => {
    if (!isBlobLike(f)) return "";
    try {
      return URL.createObjectURL(f);
    } catch {
      return "";
    }
  };

  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
    );

  const setPill = (id, state, text) => {
    const el = $(id);
    if (!el) return;
    el.className = `pill ${state}`;
    el.textContent = text;
  };

  const showError = (msg) => {
    if (!errorBox) return;
    errorBox.textContent = msg;
    errorBox.style.display = "block";
    if (noteBox) noteBox.style.display = "none";
  };

  const showNote = (msg) => {
    if (!noteBox) return;
    noteBox.textContent = msg;
    noteBox.style.display = "block";
    if (errorBox) errorBox.style.display = "none";
  };

  const clearMsg = () => {
    if (errorBox) errorBox.style.display = "none";
    if (noteBox) noteBox.style.display = "none";
  };

  const getApiKey = () => (apiKeyInput?.value || localStorage.getItem(PINNED_KEY) || "").trim();

  function updateKeyStatus() {
    if (!pinKeyBtn || !keyStatus) return;
    const pinned = (localStorage.getItem(PINNED_KEY) || "").trim();
    pinKeyBtn.className = pinned ? "btn btn-ok" : "btn btn-primary";
    pinKeyBtn.textContent = pinned ? "مثبّت ✓" : "تثبيت المفتاح";
    keyStatus.textContent = pinned
      ? `المفتاح مثبّت (${pinned.slice(0, 6)}••••${pinned.slice(-4)}) • ${MODEL}`
      : `الصق مفتاح Gemini API (AIza...) واضغط تثبيت. • ${MODEL}`;
  }

  const savedKey = localStorage.getItem(PINNED_KEY) || "";
  if (apiKeyInput && savedKey) apiKeyInput.value = savedKey;
  updateKeyStatus();

  if ($("toggleKeyVisBtn") && apiKeyInput) {
    $("toggleKeyVisBtn").onclick = () => {
      const hidden = apiKeyInput.type === "password";
      apiKeyInput.type = hidden ? "text" : "password";
      $("toggleKeyVisBtn").textContent = hidden ? "إخفاء" : "إظهار";
    };
  }

  if (pinKeyBtn && apiKeyInput) {
    pinKeyBtn.onclick = () => {
      clearMsg();
      const k = apiKeyInput.value.trim();
      if (!k) return showError("اكتب المفتاح أولاً.");
      localStorage.setItem(PINNED_KEY, k);
      updateKeyStatus();
      showNote("تم تثبيت المفتاح.");
    };
  }

  if ($("clearKeyBtn")) {
    $("clearKeyBtn").onclick = () => {
      clearMsg();
      localStorage.removeItem(PINNED_KEY);
      if (apiKeyInput) apiKeyInput.value = "";
      updateKeyStatus();
      showNote("تم مسح المفتاح.");
    };
  }

  function openTab(id) {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === id));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === id));
  }
  document.querySelectorAll(".tab-btn").forEach((b) => {
    b.onclick = () => {
      openTab(b.dataset.tab);
      saveState(true);
    };
  });
  if ($("goTab2Btn")) $("goTab2Btn").onclick = () => openTab("tab2");

  function updateRetryBtn() {
    const btn = $("fmRetryFailedBtn");
    if (!btn) return;
    btn.textContent = `إعادة محاولة الفاشلة (${failedIndices.length})`;
    btn.disabled = failedIndices.length === 0;
  }

  function saveState(immediate = false) {
    const write = () => {
      try {
        localStorage.setItem(
          STATE_KEY,
          JSON.stringify({
            reportDate: reportDate?.value || "",
            activeTab: document.querySelector(".tab-btn.active")?.dataset.tab || "tab1",
            autoExtract: !!$("fmAutoExtract")?.checked,
            courierArabicPaste: $("courierArabicPaste")?.value || "",
            actualPaste: $("actualPaste")?.value || "",
            fmRows,
            failedIndices,
            actualRows,
            dash1Rows,
            dash2Rows
          })
        );
      } catch {}
    };
    clearTimeout(saveTimer);
    immediate ? write() : (saveTimer = setTimeout(write, 250));
  }

  function loadState() {
    try {
      const s = JSON.parse(localStorage.getItem(STATE_KEY) || "null");
      if (!s) return;
      if (s.reportDate && reportDate) reportDate.value = s.reportDate;
      if (typeof s.autoExtract === "boolean" && $("fmAutoExtract")) $("fmAutoExtract").checked = s.autoExtract;
      if (typeof s.courierArabicPaste === "string" && $("courierArabicPaste")) {
        $("courierArabicPaste").value = s.courierArabicPaste;
      }
      if (typeof s.actualPaste === "string" && $("actualPaste")) $("actualPaste").value = s.actualPaste;
      fmRows = Array.isArray(s.fmRows) ? s.fmRows : [];
      failedIndices = Array.isArray(s.failedIndices) ? s.failedIndices.filter((n) => Number.isInteger(n) && n >= 0) : [];
      actualRows = Array.isArray(s.actualRows) ? s.actualRows : [];
      dash1Rows = Array.isArray(s.dash1Rows) ? s.dash1Rows : [];
      dash2Rows = Array.isArray(s.dash2Rows) ? s.dash2Rows : [];
      updateRetryBtn();
      renderFm();
      renderActual();
      renderFinal();
      if (s.activeTab) openTab(s.activeTab);
    } catch {}
  }

  window.addEventListener("beforeunload", () => saveState(true));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") saveState(true);
  });

  if ($("clearSavedDataBtn")) {
    $("clearSavedDataBtn").onclick = () => {
      localStorage.removeItem(STATE_KEY);
      fmFiles = [];
      fmRowsByFile = [];
      fmRows = [];
      failedIndices = [];
      actualRows = [];
      dash1Rows = [];
      dash2Rows = [];
      if ($("courierArabicPaste")) $("courierArabicPaste").value = "";
      if ($("actualPaste")) $("actualPaste").value = "";
      if ($("fmThumbs")) $("fmThumbs").innerHTML = "";
      if ($("actFilesInfo")) $("actFilesInfo").textContent = "";
      if ($("fmCount")) $("fmCount").textContent = "0 صورة";
      updateRetryBtn();
      setPill("fmUploadStatus", "waiting", "Waiting");
      setPill("fmDashStatus", "waiting", "Waiting");
      renderFm();
      renderActual();
      renderFinal();
      showNote("تم مسح الداتا المحفوظة.");
    };
  }

  function bindUploadZone(pickId, inputId, dropId, onFiles) {
    const pick = $(pickId);
    const input = $(inputId);
    const drop = $(dropId);
    if (pick && input) {
      pick.onclick = (e) => {
        e.preventDefault();
        input.value = "";
        input.click();
      };
      input.onchange = (e) => {
        const files = Array.from(e.target.files || []);
        input.value = "";
        if (files.length) onFiles(files);
      };
    }
    if (drop) {
      ["dragenter", "dragover"].forEach((ev) =>
        drop.addEventListener(ev, (e) => {
          e.preventDefault();
          drop.classList.add("dragover");
        })
      );
      ["dragleave", "drop"].forEach((ev) =>
        drop.addEventListener(ev, (e) => {
          e.preventDefault();
          drop.classList.remove("dragover");
        })
      );
      drop.ondrop = (e) => {
        e.preventDefault();
        const files = Array.from(e.dataTransfer?.files || []);
        if (files.length) onFiles(files);
      };
    }
  }

  function addFmFiles(list) {
    const imgs = Array.from(list || []).filter(isImageFile);
    if (!imgs.length) return showError("الملف المختار مش صورة مدعومة.");
    const start = fmFiles.length;
    fmFiles.push(...imgs);
    fmRowsByFile.push(...new Array(imgs.length).fill(null));
    if ($("fmCount")) $("fmCount").textContent = `${fmFiles.length} صورة`;
    setPill("fmUploadStatus", "waiting", "Ready");

    const thumbs = $("fmThumbs");
    if (thumbs) {
      const frag = document.createDocumentFragment();
      imgs.forEach((f) => {
        const url = safeCreateObjectUrl(f);
        if (!url) return;
        const d = document.createElement("div");
        d.className = "thumb";
        const img = document.createElement("img");
        img.src = url;
        img.onload = () => URL.revokeObjectURL(url);
        img.onerror = () => URL.revokeObjectURL(url);
        d.appendChild(img);
        frag.appendChild(d);
      });
      thumbs.appendChild(frag);
    }

    if ($("fmAutoExtract")?.checked) {
      extractIndices(imgs.map((_, i) => start + i));
    }
  }

  bindUploadZone("fmPickBtn", "fmFileInput", "fmDropzone", addFmFiles);
  bindUploadZone("actPickBtn", "actFileInput", "actDropzone", async (files) => {
    if (!files.length) return;
    if ($("actFilesInfo")) $("actFilesInfo").textContent = files.map((f) => f.name).join(" ، ");
    const imgs = files.filter(isImageFile);
    if (imgs.length) addFmFiles(imgs);
    const texts = files.filter((f) => /\.(csv|tsv|txt)$/i.test(f.name || ""));
    if (texts.length && $("actualPaste")) {
      const chunks = await Promise.all(texts.map((f) => f.text()));
      $("actualPaste").value = [$("actualPaste").value, ...chunks].filter(Boolean).join("\n");
      parseActual();
    }
  });

  function readImageBase64(file) {
    return new Promise((resolve, reject) => {
      const url = safeCreateObjectUrl(file);
      if (!url) return reject(new Error("ملف صورة غير صالح (ليس Blob/File)"));
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        const ratio = Math.min(1, MAX_DIM / Math.max(img.width || 1, img.height || 1));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round((img.width || 1) * ratio));
        canvas.height = Math.max(1, Math.round((img.height || 1) * ratio));
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        const mime = file.type === "image/png" ? "image/png" : "image/jpeg";
        resolve({ mimeType: mime, data: canvas.toDataURL(mime, QUALITY).split(",")[1] });
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("تعذر قراءة الصورة"));
      };
      img.src = url;
    });
  }

  function parseJsonLoose(raw) {
    const cleaned = String(raw || "").replace(/```json|```/g, "").trim();
    try {
      return JSON.parse(cleaned);
    } catch {
      const m = cleaned.match(/(\[[\s\S]*\]|\{[\s\S]*\})/);
      if (!m) throw new Error("رد Gemini ليس JSON صالحاً.");
      return JSON.parse(m[1]);
    }
  }

  async function callGemini(parts) {
    const key = getApiKey();
    if (!key) throw new Error("ثبّت مفتاح Gemini API أولاً.");
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(key)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: { temperature: 0, responseMimeType: "application/json" }
        })
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
    return parseJsonLoose(data?.candidates?.[0]?.content?.parts?.[0]?.text || "[]");
  }

  function rebuildFm() {
    const map = new Map();
    const add = (item) => {
      const sellerName = String(item?.sellerName ?? item?.seller ?? "").trim();
      const route = String(item?.route ?? item?.zone ?? "").trim().slice(0, 60);
      const shipmentCount = Number(item?.shipmentCount ?? item?.count ?? 0) || 0;
      if (!sellerName && !shipmentCount) return;
      const k = `${sellerName.toLowerCase()}||${route.toLowerCase()}`;
      const prev = map.get(k);
      if (prev) prev.shipmentCount += shipmentCount;
      else map.set(k, { sellerName, route, shipmentCount });
    };
    if (!fmRowsByFile.length) fmRows.forEach(add);
    fmRowsByFile.forEach((list) => Array.isArray(list) && list.forEach(add));
    fmRows = Array.from(map.values());
    renderFm();
    saveState();
  }

  const fmToTsv = () =>
    ["Seller Name\tRoute\tShipment Count", ...fmRows.map((r) => `${r.sellerName}\t${r.route}\t${r.shipmentCount}`)].join("\n");

  function renderFm() {
    const tbody = $("fmTableBody");
    let sum = 0;
    const routes = new Set();
    if (tbody) {
      tbody.innerHTML = fmRows.length
        ? fmRows
            .map((r) => {
              sum += Number(r.shipmentCount || 0);
              if (r.route) routes.add(r.route);
              return `<tr><td>${esc(r.sellerName)}</td><td>${esc(r.route)}</td><td>${esc(r.shipmentCount)}</td></tr>`;
            })
            .join("")
        : `<tr><td colspan="3" class="muted" style="text-align:center;">Waiting for FM images...</td></tr>`;
    }
    if ($("fmRowsCount")) $("fmRowsCount").textContent = String(fmRows.length);
    if ($("fmSumCount")) $("fmSumCount").textContent = String(sum);
    if ($("fmRoutesCount")) $("fmRoutesCount").textContent = String(routes.size);
    if ($("fmTextView")) $("fmTextView").textContent = fmToTsv();
  }

  async function extractIndices(indices) {
    const validIndices = (indices || []).filter((i) => Number.isInteger(i) && i >= 0 && i < fmFiles.length);
    if (!validIndices.length) return showError("لا توجد صور صالحة للاستخراج (أعد رفع الصور بعد Refresh).");
    if (activeJob) {
      activeJob.queue.push(...validIndices);
      return;
    }
    clearMsg();
    activeJob = { queue: [...validIndices], errors: [], done: 0, total: validIndices.length };
    if ($("fmExtractBtn")) $("fmExtractBtn").disabled = true;
    if ($("fmRetryFailedBtn")) $("fmRetryFailedBtn").disabled = true;
    setPill("fmUploadStatus", "working", "Working");
    setPill("fmDashStatus", "working", "Working");

    const nextFailed = new Set(failedIndices.filter((i) => !validIndices.includes(i) && i < fmFiles.length));
    const prompt =
      'Extract FM rows from EACH image in order. Return ONLY JSON array of arrays: [[{"sellerName":"","route":"","shipmentCount":0}]].';

    while (activeJob.queue.length) {
      const batch = activeJob.queue.splice(0, BATCH_SIZE);
      const parts = [{ text: prompt }];
      const valid = [];
      for (const idx of batch) {
        try {
          const img = await readImageBase64(fmFiles[idx]);
          parts.push({ inlineData: img });
          valid.push(idx);
        } catch (e) {
          nextFailed.add(idx);
          activeJob.errors.push(`${fmFiles[idx]?.name || idx}: ${e.message}`);
          activeJob.done++;
        }
      }
      if (!valid.length) continue;
      try {
        const parsed = await callGemini(parts);
        if (Array.isArray(parsed) && parsed.length === valid.length && Array.isArray(parsed[0])) {
          valid.forEach((idx, i) => {
            fmRowsByFile[idx] = parsed[i] || [];
            nextFailed.delete(idx);
          });
        } else if (valid.length === 1) {
          fmRowsByFile[valid[0]] = Array.isArray(parsed) ? parsed : [];
          nextFailed.delete(valid[0]);
        } else {
          valid.forEach((idx) => nextFailed.add(idx));
          activeJob.errors.push("تنسيق رد Gemini غير مطابق.");
        }
        rebuildFm();
      } catch (e) {
        valid.forEach((idx) => nextFailed.add(idx));
        activeJob.errors.push(e.message || "فشل الاستخراج");
      } finally {
        activeJob.done += valid.length;
        if ($("fmCount")) $("fmCount").textContent = `${fmFiles.length} صورة (${activeJob.done}/${activeJob.total})`;
      }
    }

    failedIndices = Array.from(nextFailed);
    updateRetryBtn();
    rebuildFm();
    saveState(true);
    if ($("fmCount")) $("fmCount").textContent = `${fmFiles.length} صورة`;
    if ($("fmExtractBtn")) $("fmExtractBtn").disabled = false;
    setPill("fmUploadStatus", activeJob.errors.length ? "error" : "done", activeJob.errors.length ? "Failed" : "Done");
    setPill("fmDashStatus", fmRows.length ? "done" : "error", fmRows.length ? "Done" : "Error");
    activeJob.errors.length ? showError(activeJob.errors.join("\n")) : showNote(`تم استخراج ${fmRows.length} صف.`);
    activeJob = null;
  }

  if ($("fmExtractBtn")) $("fmExtractBtn").onclick = () => extractIndices(fmFiles.map((_, i) => i));
  if ($("fmRetryFailedBtn")) {
    $("fmRetryFailedBtn").onclick = () => {
      const valid = failedIndices.filter((i) => Number.isInteger(i) && i >= 0 && i < fmFiles.length);
      if (!valid.length) {
        failedIndices = [];
        updateRetryBtn();
        return showError("الصور القديمة غير موجودة في الذاكرة بعد Refresh؛ ارفعها من جديد.");
      }
      extractIndices(valid);
    };
  }
  if ($("fmCopyBtn")) {
    $("fmCopyBtn").onclick = async () => {
      await navigator.clipboard.writeText(fmToTsv());
      showNote("تم النسخ.");
    };
  }
  if ($("toggleFmTextBtn")) {
    $("toggleFmTextBtn").onclick = () => {
      const el = $("fmTextView");
      if (el) el.style.display = el.style.display === "block" ? "none" : "block";
    };
  }
  if ($("fmClearBtn")) {
    $("fmClearBtn").onclick = () => {
      fmFiles = [];
      fmRowsByFile = [];
      fmRows = [];
      failedIndices = [];
      if ($("fmThumbs")) $("fmThumbs").innerHTML = "";
      if ($("fmCount")) $("fmCount").textContent = "0 صورة";
      updateRetryBtn();
      renderFm();
      saveState(true);
      clearMsg();
    };
  }

  function parseActual() {
    const map = new Map();
    let cCount = 0;
    let rCount = 0;
    const add = (seller, qty, source) => {
      const name = String(seller || "").trim();
      const n = Number(qty) || 0;
      if (!name) return;
      const k = name.toLowerCase();
      map.has(k) ? (map.get(k).actual += n) : map.set(k, { sellerName: name, actual: n, source });
    };
    ($("courierArabicPaste")?.value || "").split(/\r?\n/).forEach((line) => {
      const t = line.trim();
      if (!t) return;
      if (/مرتجع|return|rtn/i.test(t)) {
        rCount++;
        return;
      }
      const m = t.match(/^(.+?)[\s:\-–—]+(\d+)$/);
      if (m) {
        add(m[1], m[2], "Courier");
        cCount++;
      }
    });
    ($("actualPaste")?.value || "").split(/\r?\n/).forEach((line) => {
      const cols = line.trim().split(/\t|,|;/).map((x) => x.trim());
      const qty = Number(cols[cols.length - 1]);
      if (cols.length >= 2 && !Number.isNaN(qty)) add(cols.slice(0, -1).join(" "), qty, "Sheet");
    });
    actualRows = Array.from(map.values());
    if ($("actCourierCount")) $("actCourierCount").textContent = String(cCount);
    if ($("actIgnoredReturns")) $("actIgnoredReturns").textContent = String(rCount);
    renderActual();
    saveState();
  }

  function renderActual() {
    const tbody = $("actTableBody");
    let total = 0;
    if (tbody) {
      tbody.innerHTML = actualRows.length
        ? actualRows
            .map((r) => {
              total += Number(r.actual || 0);
              return `<tr><td>${esc(r.sellerName)}</td><td>${esc(r.actual)}</td><td>${esc(r.source)}</td></tr>`;
            })
            .join("")
        : `<tr><td colspan="3" class="muted" style="text-align:center;">Waiting for data...</td></tr>`;
    }
    if ($("actTotalQty")) $("actTotalQty").textContent = String(total);
    setPill("actDashStatus", actualRows.length ? "done" : "waiting", actualRows.length ? "Done" : "Waiting");
  }

  if ($("parseActualBtn")) {
    $("parseActualBtn").onclick = () => {
      parseActual();
      saveState(true);
      showNote(`تم تحليل ${actualRows.length} صف.`);
    };
  }
  if ($("actClearBtn")) {
    $("actClearBtn").onclick = () => {
      if ($("courierArabicPaste")) $("courierArabicPaste").value = "";
      if ($("actualPaste")) $("actualPaste").value = "";
      actualRows = [];
      renderActual();
      saveState(true);
    };
  }

  function reconcile() {
    parseActual();
    const dateVal = reportDate?.value || "";
    const map = new Map(actualRows.map((r) => [r.sellerName.toLowerCase(), r]));
    const seen = new Set();
    dash1Rows = [];
    dash2Rows = [];
    fmRows.forEach((fm) => {
      const k = String(fm.sellerName || "").toLowerCase();
      const m = map.get(k);
      const act = m ? Number(m.actual || 0) : 0;
      if (m) seen.add(k);
      const row = {
        date: dateVal,
        seller: fm.sellerName,
        fmCount: Number(fm.shipmentCount || 0),
        route: fm.route || "",
        actual: act,
        variance: act - Number(fm.shipmentCount || 0),
        note: act === 0 ? "Not Collected" : ""
      };
      (act > 0 ? dash1Rows : dash2Rows).push(row);
    });
    actualRows.forEach((act) => {
      if (!seen.has(act.sellerName.toLowerCase())) {
        dash1Rows.push({
          date: dateVal,
          seller: act.sellerName,
          fmCount: 0,
          route: "Extra",
          actual: Number(act.actual || 0),
          variance: Number(act.actual || 0)
        });
      }
    });
    renderFinal();
    saveState(true);
    openTab("tab3");
  }

  function renderFinal() {
    let sum = 0;
    let extra = 0;
    if ($("dash1Body")) {
      $("dash1Body").innerHTML = dash1Rows.length
        ? dash1Rows
            .map((r) => {
              sum += r.actual;
              if (!r.fmCount) extra++;
              return `<tr><td>${esc(r.date)}</td><td>${esc(r.seller)}</td><td>${esc(r.fmCount)}</td><td>${esc(r.route)}</td><td>${esc(r.actual)}</td><td>${esc(r.variance)}</td></tr>`;
            })
            .join("")
        : `<tr><td colspan="6" class="muted" style="text-align:center;">Waiting...</td></tr>`;
    }
    if ($("dash2Body")) {
      $("dash2Body").innerHTML = dash2Rows.length
        ? dash2Rows
            .map(
              (r) =>
                `<tr><td>${esc(r.date)}</td><td>${esc(r.seller)}</td><td>${esc(r.fmCount)}</td><td>${esc(r.route)}</td><td>${esc(r.actual)}</td><td>${esc(r.variance)}</td><td>${esc(r.note)}</td></tr>`
            )
            .join("")
        : `<tr><td colspan="7" class="muted" style="text-align:center;">Waiting...</td></tr>`;
    }
    if ($("kpi1Rows")) $("kpi1Rows").textContent = String(dash1Rows.length);
    if ($("kpi1ActSum")) $("kpi1ActSum").textContent = String(sum);
    if ($("kpi1Extra")) $("kpi1Extra").textContent = String(extra);
    if ($("tab3Badge")) $("tab3Badge").textContent = `(${dash1Rows.length + dash2Rows.length})`;
    setPill("dash1Status", dash1Rows.length ? "done" : "waiting", dash1Rows.length ? "Done" : "Waiting");
    setPill("dash2Status", dash2Rows.length ? "done" : "waiting", dash2Rows.length ? "Done" : "Waiting");
    if ($("dash1TextView")) {
      $("dash1TextView").textContent = [
        "Date\tSeller\tFM\tRoute\tActual\tVariance",
        ...dash1Rows.map((r) => `${r.date}\t${r.seller}\t${r.fmCount}\t${r.route}\t${r.actual}\t${r.variance}`)
      ].join("\n");
    }
    if ($("dash2TextView")) {
      $("dash2TextView").textContent = [
        "Date\tSeller\tFM\tRoute\tActual\tVariance\tNote",
        ...dash2Rows.map((r) => `${r.date}\t${r.seller}\t${r.fmCount}\t${r.route}\t${r.actual}\t${r.variance}\t${r.note}`)
      ].join("\n");
    }
  }

  if ($("runReconcileBtn")) $("runReconcileBtn").onclick = reconcile;
  if ($("reconcileBtn")) $("reconcileBtn").onclick = reconcile;
  if ($("copyDash1Btn")) $("copyDash1Btn").onclick = () => navigator.clipboard.writeText($("dash1TextView")?.textContent || "");
  if ($("copyDash2Btn")) $("copyDash2Btn").onclick = () => navigator.clipboard.writeText($("dash2TextView")?.textContent || "");
  if ($("toggleDash1TextBtn")) {
    $("toggleDash1TextBtn").onclick = () => {
      const el = $("dash1TextView");
      if (el) el.style.display = el.style.display === "block" ? "none" : "block";
    };
  }
  if ($("toggleDash2TextBtn")) {
    $("toggleDash2TextBtn").onclick = () => {
      const el = $("dash2TextView");
      if (el) el.style.display = el.style.display === "block" ? "none" : "block";
    };
  }
  const dl = (name, txt) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\uFEFF" + String(txt || "").replace(/\t/g, ",")], { type: "text/csv;charset=utf-8;" }));
    a.download = name;
    a.click();
  };
  if ($("downloadCsv1Btn")) $("downloadCsv1Btn").onclick = () => dl("dash1.csv", $("dash1TextView")?.textContent || "");
  if ($("downloadCsv2Btn")) $("downloadCsv2Btn").onclick = () => dl("dash2.csv", $("dash2TextView")?.textContent || "");

  loadState();
})();
