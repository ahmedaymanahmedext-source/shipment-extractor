const PINNED_KEY_STORAGE = "shipment_extractor_pinned_key_v1";
const STATE_STORAGE_KEY = "shipment_extractor_saved_state_v1";

const TURBO_CONFIG = Object.freeze({
  model: "gemini-3.5-flash-lite",
  batchSize: 3,
  initialConcurrency: 6,
  minConcurrency: 2,
  maxImageDim: 680,
  imageQuality: 0.58,
  requestTimeoutMs: 18000,
  retriesMs: [350, 850, 1700],
  previewLimit: 200
});

const $ = (id) => document.getElementById(id);

const apiKeyInput = $("apiKeyInput");
const toggleKeyVisBtn = $("toggleKeyVisBtn");
const pinKeyBtn = $("pinKeyBtn");
const keyStatus = $("keyStatus");
const reportDate = $("reportDate");
const errorBox = $("errorBox");
const noteBox = $("noteBox");

if (reportDate) reportDate.value = new Date().toISOString().slice(0, 10);

const getActiveApiKey = () =>
  (apiKeyInput?.value || localStorage.getItem(PINNED_KEY_STORAGE) || "").trim();

function updateKeyStatus() {
  const pinned = (localStorage.getItem(PINNED_KEY_STORAGE) || "").trim();
  if (!keyStatus || !pinKeyBtn) return;

  if (pinned) {
    pinKeyBtn.className = "btn btn-ok";
    pinKeyBtn.textContent = "مثبّت ✓";
    keyStatus.textContent = `المفتاح مثبّت (${pinned.slice(0, 6)}••••${pinned.slice(-4)}) • Turbo Batch.`;
  } else {
    pinKeyBtn.className = "btn btn-primary";
    pinKeyBtn.textContent = "تثبيت المفتاح";
    keyStatus.textContent = getActiveApiKey()
      ? "مفتاح مؤقت — اضغط «تثبيت المفتاح» ليبقى بعد Refresh."
      : "الصق مفتاح Gemini API (AIza...) واضغط «تثبيت المفتاح».";
  }
}

const pinnedKey = localStorage.getItem(PINNED_KEY_STORAGE) || "";
if (pinnedKey && apiKeyInput) apiKeyInput.value = pinnedKey;
updateKeyStatus();

toggleKeyVisBtn?.addEventListener("click", () => {
  if (!apiKeyInput) return;
  const hidden = apiKeyInput.type === "password";
  apiKeyInput.type = hidden ? "text" : "password";
  toggleKeyVisBtn.textContent = hidden ? "إخفاء" : "إظهار";
});

pinKeyBtn?.addEventListener("click", () => {
  clearMessages();
  const key = apiKeyInput?.value.trim() || "";
  if (!key) return showError("الصق مفتاح Gemini API أولاً.");
  localStorage.setItem(PINNED_KEY_STORAGE, key);
  updateKeyStatus();
  showNote("تم تثبيت المفتاح.");
});

$("clearKeyBtn")?.addEventListener("click", () => {
  clearMessages();
  localStorage.removeItem(PINNED_KEY_STORAGE);
  if (apiKeyInput) apiKeyInput.value = "";
  updateKeyStatus();
  showNote("تم مسح المفتاح.");
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const escapeHtml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function setPill(id, state, text) {
  const el = $(id);
  if (!el) return;
  el.className = `pill ${state}`;
  el.textContent = text;
}

function showMsg(box, other, msg) {
  if (!box || !other) return;
  box.style.display = "block";
  box.textContent = msg;
  other.style.display = "none";
}
const showError = (msg) => showMsg(errorBox, noteBox, msg);
const showNote = (msg) => showMsg(noteBox, errorBox, msg);
function clearMessages() {
  if (errorBox) errorBox.style.display = "none";
  if (noteBox) noteBox.style.display = "none";
}

function cleanRouteValue(route) {
  const r = String(route ?? "").trim();
  if (!r || /^(ش|شارع|متفرع|الدور|عماره|عمارة|برج|ناصيه|ناصية|امام|بجوار|فوق)\b/i.test(r)) return "";
  return r.slice(0, 60).trim();
}

let fmFiles = [];
let fmRowsByFile = [];
let fmRows = [];
let failedFileIndices = [];
let activeExtractJob = null;
let renderScheduled = false;
let actualRows = [];
let dash1Rows = [];
let dash2Rows = [];
let saveTimer = null;

const fmFileInput = $("fmFileInput");
const fmDropzone = $("fmDropzone");
const fmThumbs = $("fmThumbs");
const fmCount = $("fmCount");
const fmRetryFailedBtn = $("fmRetryFailedBtn");

function updateRetryFailedBtn() {
  if (!fmRetryFailedBtn) return;
  const n = failedFileIndices.length;
  fmRetryFailedBtn.textContent = `إعادة محاولة الفاشلة (${n})`;
  fmRetryFailedBtn.disabled = n === 0;
}

function savePersistentState(immediate = false) {
  const write = () => {
    const snapshot = {
      updatedAt: Date.now(),
      reportDate: reportDate?.value || "",
      activeTab: document.querySelector(".tab-btn.active")?.dataset.tab || "tab1",
      autoExtract: Boolean($("fmAutoExtract")?.checked),
      courierArabicPaste: $("courierArabicPaste")?.value || "",
      actualPaste: $("actualPaste")?.value || "",
      fmRows,
      failedFileIndices,
      actualRows,
      dash1Rows,
      dash2Rows
    };
    try {
      localStorage.setItem(STATE_STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      try {
        localStorage.setItem(STATE_STORAGE_KEY, JSON.stringify({
          reportDate: snapshot.reportDate,
          activeTab: snapshot.activeTab,
          fmRows,
          actualRows,
          dash1Rows,
          dash2Rows
        }));
      } catch {}
    }
  };

  clearTimeout(saveTimer);
  if (immediate) write();
  else saveTimer = setTimeout(write, 250);
}

function loadPersistentState() {
  try {
    const raw = localStorage.getItem(STATE_STORAGE_KEY);
    if (!raw) return;
    const s = JSON.parse(raw);
    if (s.reportDate && reportDate) reportDate.value = s.reportDate;
    if (typeof s.autoExtract === "boolean" && $("fmAutoExtract")) $("fmAutoExtract").checked = s.autoExtract;
    if (typeof s.courierArabicPaste === "string" && $("courierArabicPaste")) $("courierArabicPaste").value = s.courierArabicPaste;
    if (typeof s.actualPaste === "string" && $("actualPaste")) $("actualPaste").value = s.actualPaste;
    if (Array.isArray(s.failedFileIndices)) {
      failedFileIndices = s.failedFileIndices.filter((n) => Number.isInteger(n) && n >= 0);
      updateRetryFailedBtn();
    }
    if (Array.isArray(s.fmRows)) {
      fmRows = s.fmRows;
      renderFm();
      if (fmRows.length) setPill("fmDashStatus", "done", "Restored");
    }
    if (Array.isArray(s.actualRows)) actualRows = s.actualRows;
    if (Array.isArray(s.dash1Rows)) dash1Rows = s.dash1Rows;
    if (Array.isArray(s.dash2Rows)) dash2Rows = s.dash2Rows;
    renderActualDash();
    renderFinalDashboards();
    if (s.activeTab) openTab(s.activeTab);
  } catch {}
}

window.addEventListener("beforeunload", () => savePersistentState(true));
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") savePersistentState(true);
});

$("clearSavedDataBtn")?.addEventListener("click", () => {
  localStorage.removeItem(STATE_STORAGE_KEY);
  fmFiles = fmRowsByFile = fmRows = failedFileIndices = actualRows = dash1Rows = dash2Rows = [];
  if ($("courierArabicPaste")) $("courierArabicPaste").value = "";
  if ($("actualPaste")) $("actualPaste").value = "";
  if (fmThumbs) fmThumbs.innerHTML = "";
  if (fmCount) fmCount.textContent = "0 صورة";
  updateRetryFailedBtn();
  setPill("fmUploadStatus", "waiting", "Waiting");
  setPill("fmDashStatus", "waiting", "Waiting");
  renderFm();
  renderActualDash();
  renderFinalDashboards();
  showNote("تم مسح الداتا المحفوظة (المفتاح لم يُمسح).");
});

reportDate?.addEventListener("change", () => { renderFinalDashboards(); savePersistentState(); });
$("courierArabicPaste")?.addEventListener("input", () => savePersistentState());
$("actualPaste")?.addEventListener("input", () => savePersistentState());
$("fmAutoExtract")?.addEventListener("change", () => savePersistentState(true));

async function compressImageFast(file) {
  const maxDim = TURBO_CONFIG.maxImageDim;
  const mime = file.type === "image/png" ? "image/png" : "image/jpeg";

  if (typeof createImageBitmap === "function" && typeof OffscreenCanvas === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      const ratio = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
      const off = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * ratio)), Math.max(1, Math.round(bitmap.height * ratio)));
      off.getContext("2d").drawImage(bitmap, 0, 0, off.width, off.height);
      bitmap.close();
      const buf = await (await off.convertToBlob({ type: mime, quality: TURBO_CONFIG.imageQuality })).arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return { mimeType: mime, data: btoa(bin) };
    } catch {}
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const ratio = Math.min(1, maxDim / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * ratio));
      canvas.height = Math.max(1, Math.round(img.height * ratio));
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve({ mimeType: mime, data: canvas.toDataURL(mime, TURBO_CONFIG.imageQuality).split(",")[1] });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("تعذر قراءة الصورة")); };
    img.src = url;
  });
}

function parseJsonLoose(raw) {
  const cleaned = String(raw ?? "").replace(/```json|```/g, "").trim();
  try { return JSON.parse(cleaned); }
  catch {
    const m = cleaned.match(/(\[[\s\S]*\]|\{[\s\S]*\})/);
    if (!m) throw new Error("رد Gemini ليس JSON صالحاً.");
    return JSON.parse(m[1]);
  }
}

async function callGeminiWithRetry(parts) {
  const apiKey = getActiveApiKey();
  if (!apiKey) throw new Error("ثبّت مفتاح Gemini API (AIza...) أولاً.");

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${TURBO_CONFIG.model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  let lastErr;

  for (let i = 0; i <= TURBO_CONFIG.retriesMs.length; i++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TURBO_CONFIG.requestTimeoutMs);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts }], generationConfig: { temperature: 0, responseMimeType: "application/json" } }),
        signal: ctrl.signal
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
      return parseJsonLoose(data?.candidates?.[0]?.content?.parts?.[0]?.text || "[]");
    } catch (err) {
      lastErr = err;
      if (!/429|503|500|rate|quota|overloaded|fetch|network|abort/i.test(String(err?.message || "")) || i === TURBO_CONFIG.retriesMs.length) break;
      await sleep(TURBO_CONFIG.retriesMs[i]);
    } finally {
      clearTimeout(t);
    }
  }
  throw lastErr;
}

function openTab(id) {
  document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === id));
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === id));
}
document.querySelectorAll(".tab-btn").forEach((b) => b.addEventListener("click", () => { openTab(b.dataset.tab); savePersistentState(true); }));
$("goTab2Btn")?.addEventListener("click", () => openTab("tab2"));

function bindUploadZone({ pickId, inputId, dropId, onFiles }) {
  const pick = $(pickId), input = $(inputId), drop = $(dropId);
  if (pick && input && !pick.dataset.bound) {
    pick.dataset.bound = "1";
    pick.addEventListener("click", (e) => { e.preventDefault(); input.value = ""; input.click(); });
  }
  if (input && !input.dataset.bound) {
    input.dataset.bound = "1";
    input.addEventListener("change", (e) => { onFiles(e.target.files); e.target.value = ""; });
  }
  if (drop && !drop.dataset.bound) {
    drop.dataset.bound = "1";
    ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("dragover"); }));
    ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("dragover"); }));
    drop.addEventListener("drop", (e) => onFiles(e.dataTransfer?.files));
  }
}

bindUploadZone({ pickId: "fmPickBtn", inputId: "fmFileInput", dropId: "fmDropzone", onFiles: addFmFiles });
bindUploadZone({
  pickId: "actPickBtn",
  inputId: "actFileInput",
  dropId: "actDropzone",
  onFiles: (files) => {
    const arr = Array.from(files || []);
    const imgs = arr.filter((f) => f.type.startsWith("image/"));
    if (imgs.length) addFmFiles(imgs);
    if ($("actFilesInfo") && arr.length) $("actFilesInfo").textContent = arr.map((f) => f.name).join(" ، ");
  }
});

function addFmFiles(list) {
  const imgs = Array.from(list || []).filter((f) => f.type.startsWith("image/"));
  if (!imgs.length) return;
  const start = fmFiles.length;
  fmFiles = [...fmFiles, ...imgs];
  fmRowsByFile = [...fmRowsByFile, ...new Array(imgs.length).fill(null)];
  if (fmCount) fmCount.textContent = `${fmFiles.length} صورة`;
  setPill("fmUploadStatus", "waiting", "Ready");

  const frag = document.createDocumentFragment();
  imgs.forEach((f) => {
    const d = document.createElement("div");
    d.className = "thumb";
    const img = document.createElement("img");
    img.src = URL.createObjectURL(f);
    d.appendChild(img);
    frag.appendChild(d);
  });
  fmThumbs?.appendChild(frag);

  if ($("fmAutoExtract")?.checked) extractFmIndices(imgs.map((_, i) => start + i));
}

$("fmClearBtn")?.addEventListener("click", () => {
  fmFiles = fmRowsByFile = fmRows = failedFileIndices = [];
  updateRetryFailedBtn();
  if (fmThumbs) fmThumbs.innerHTML = "";
  if (fmCount) fmCount.textContent = "0 صورة";
  setPill("fmUploadStatus", "waiting", "Waiting");
  setPill("fmDashStatus", "waiting", "Waiting");
  renderFm();
  savePersistentState(true);
  clearMessages();
});

const fmToTsv = () => [
  "Seller Name\tRoute\tShipment Count",
  ...fmRows.map((r) => `${r.sellerName ?? ""}\t${cleanRouteValue(r.route ?? r.zone ?? "")}\t${Number(r.shipmentCount || 0)}`)
].join("\n");

function renderFm() {
  const tbody = $("fmTableBody");
  if (!tbody) return;
  const routes = new Set();
  let sum = 0;

  if (!fmRows.length) {
    tbody.innerHTML = `<tr><td colspan="3" class="muted" style="text-align:center;">Waiting for FM images...</td></tr>`;
  } else {
    const frag = document.createDocumentFragment();
    fmRows.slice(0, TURBO_CONFIG.previewLimit).forEach((r) => {
      const c = Number(r.shipmentCount || 0);
      sum += c;
      const route = cleanRouteValue(r.route ?? r.zone ?? "");
      if (route) routes.add(route);
      const tr = document.createElement("tr");
      tr.innerHTML = `<td>${escapeHtml(r.sellerName ?? "")}</td><td>${escapeHtml(route)}</td><td>${escapeHtml(c)}</td>`;
      frag.appendChild(tr);
    });
    tbody.replaceChildren(frag);
  }

  if ($("fmTextView")) $("fmTextView").textContent = fmToTsv();
  if ($("fmRowsCount")) $("fmRowsCount").textContent = String(fmRows.length);
  if ($("fmSumCount")) $("fmSumCount").textContent = String(sum);
  if ($("fmRoutesCount")) $("fmRoutesCount").textContent = String(routes.size);
}

function rebuildFmRows(scheduleOnly = false) {
  if (scheduleOnly) {
    if (renderScheduled) return;
    renderScheduled = true;
    requestAnimationFrame(() => { renderScheduled = false; rebuildFmRows(false); });
    return;
  }
  const map = new Map();
  const add = (item) => {
    const sellerName = String(item?.sellerName ?? item?.seller ?? "").trim();
    const route = cleanRouteValue(item?.route ?? item?.zone ?? "");
    const count = Number(item?.shipmentCount ?? item?.count ?? 0) || 0;
    if (!sellerName && !count) return;
    const key = `${sellerName.toLowerCase()}||${route.toLowerCase()}`;
    const prev = map.get(key);
    if (prev) prev.shipmentCount += count;
    else map.set(key, { sellerName, route, shipmentCount: count });
  };
  if (!fmRowsByFile.length) fmRows.forEach(add);
  fmRowsByFile.forEach((list) => Array.isArray(list) && list.forEach(add));
  fmRows = Array.from(map.values());
  renderFm();
  savePersistentState();
}

const chunkIndices = (arr, size) => {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
};

async function extractFmIndices(indices) {
  if (!fmFiles.length) return showError("اختر صور FM أولاً.");
  if (activeExtractJob) {
    activeExtractJob.chunks.push(...chunkIndices(indices, TURBO_CONFIG.batchSize));
    activeExtractJob.total += indices.length;
    return;
  }

  clearMessages();
  const btn = $("fmExtractBtn");
  if (btn) btn.disabled = true;
  if (fmRetryFailedBtn) fmRetryFailedBtn.disabled = true;
  setPill("fmUploadStatus", "working", "Working");
  setPill("fmDashStatus", "working", "Working");

  const job = { chunks: chunkIndices(indices, TURBO_CONFIG.batchSize), total: indices.length, done: 0, errors: [] };
  activeExtractJob = job;
  let concurrency = TURBO_CONFIG.initialConcurrency;
  const nextFailed = new Set(failedFileIndices.filter((idx) => !indices.includes(idx)));

  const prompt = 'Extract FM rows from EACH image in order. Return ONLY JSON array of arrays: [[{"sellerName":"","route":"","shipmentCount":0}]]. Short route only, 0 if unreadable.';

  async function worker() {
    while (job.chunks.length) {
      const batch = job.chunks.shift();
      const valid = [];
      const parts = [{ text: prompt }];

      for (const idx of batch) {
        const f = fmFiles[idx];
        if (!f) continue;
        try {
          const img = await compressImageFast(f);
          parts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
          valid.push(idx);
        } catch (err) {
          nextFailed.add(idx);
          job.errors.push(`${f.name}: ${err?.message || "ضغط فشل"}`);
          job.done++;
        }
      }
      if (!valid.length) continue;

      try {
        const parsed = await callGeminiWithRetry(parts);
        if (Array.isArray(parsed) && parsed.length === valid.length && Array.isArray(parsed[0])) {
          valid.forEach((idx, i) => { fmRowsByFile[idx] = parsed[i] || []; nextFailed.delete(idx); });
        } else if (valid.length === 1) {
          fmRowsByFile[valid[0]] = Array.isArray(parsed) ? parsed : [];
          nextFailed.delete(valid[0]);
        } else {
          valid.forEach((idx) => nextFailed.add(idx));
          job.errors.push(`دفعة (${valid.length} صور): تنسيق غير مطابق.`);
        }
        rebuildFmRows(true);
      } catch (err) {
        const msg = String(err?.message || "");
        if (/429|503|rate|quota|overloaded/i.test(msg)) {
          concurrency = Math.max(TURBO_CONFIG.minConcurrency, concurrency - 2);
          await sleep(500);
        }
        valid.forEach((idx) => nextFailed.add(idx));
        job.errors.push(`دفعة (${valid.length} صور): ${msg || "فشل"}`);
      } finally {
        job.done += valid.length;
        if (fmCount) fmCount.textContent = `${fmFiles.length} صورة (${job.done}/${job.total})`;
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, job.chunks.length)) }, worker));
    failedFileIndices = Array.from(nextFailed);
    updateRetryFailedBtn();
    rebuildFmRows(false);
    savePersistentState(true);
    if (fmCount) fmCount.textContent = `${fmFiles.length} صورة`;
    setPill("fmUploadStatus", job.errors.length ? "error" : "done", job.errors.length ? "Failed" : "Done");
    setPill("fmDashStatus", job.errors.length ? (fmRows.length ? "done" : "error") : "done", job.errors.length ? (fmRows.length ? "Partial" : "Error") : "Done");
    job.errors.length ? showError(job.errors.join("\n")) : showNote(`تم استخراج ${fmRows.length} صف من FM.`);
  } finally {
    activeExtractJob = null;
    if (btn) btn.disabled = false;
    updateRetryFailedBtn();
  }
}

$("fmExtractBtn")?.addEventListener("click", () => fmFiles.length ? extractFmIndices(fmFiles.map((_, i) => i)) : showError("اختر صور FM أولاً."));
fmRetryFailedBtn?.addEventListener("click", () => failedFileIndices.length && extractFmIndices([...failedFileIndices]));
$("fmCopyBtn")?.addEventListener("click", async () => { await navigator.clipboard.writeText(fmToTsv()); showNote("تم نسخ جدول FM."); });
$("toggleFmTextBtn")?.addEventListener("click", () => { const b = $("fmTextView"); if (b) b.style.display = b.style.display === "none" ? "block" : "none"; });

function parseActualText() {
  const courierText = $("courierArabicPaste")?.value || "";
  const sheetText = $("actualPaste")?.value || "";
  const map = new Map();
  let courierCount = 0, ignoredReturns = 0;

  const add = (seller, qty, source) => {
    const name = String(seller || "").trim();
    const n = Number(qty) || 0;
    if (!name) return;
    const prev = map.get(name.toLowerCase());
    if (prev) prev.actual += n;
    else map.set(name.toLowerCase(), { sellerName: name, actual: n, source });
  };

  courierText.split(/\r?\n/).forEach((line) => {
    const t = line.trim();
    if (!t) return;
    if (/مرتجع|return|rtn/i.test(t)) { ignoredReturns++; return; }
    const m = t.match(/^(.+?)[\s:\-–—]+(\d+)$/);
    if (m) { add(m[1], m[2], "Courier"); courierCount++; }
  });

  sheetText.split(/\r?\n/).forEach((line) => {
    const cols = line.trim().split(/\t|,|;/).map((x) => x.trim());
    const qty = Number(cols[cols.length - 1]);
    if (cols.length >= 2 && !Number.isNaN(qty)) add(cols.slice(0, -1).join(" "), qty, "Sheet");
  });

  actualRows = Array.from(map.values());
  if ($("actCourierCount")) $("actCourierCount").textContent = String(courierCount);
  if ($("actIgnoredReturns")) $("actIgnoredReturns").textContent = String(ignoredReturns);
  setPill("courierStatus", actualRows.length ? "done" : "waiting", actualRows.length ? "Done" : "Waiting");
  setPill("courierBoxBadge", courierText.trim() ? "done" : "waiting", courierText.trim() ? "Ready" : "Waiting");
  setPill("sheetBoxBadge", sheetText.trim() ? "done" : "waiting", sheetText.trim() ? "Ready" : "Waiting");
  renderActualDash();
  savePersistentState();
}

function renderActualDash() {
  const tbody = $("actTableBody");
  let total = 0;
  if (tbody) {
    tbody.innerHTML = actualRows.length
      ? actualRows.slice(0, TURBO_CONFIG.previewLimit).map((r) => {
          total += Number(r.actual || 0);
          return `<tr><td>${escapeHtml(r.sellerName)}</td><td>${escapeHtml(r.actual)}</td><td>${escapeHtml(r.source)}</td></tr>`;
        }).join("")
      : `<tr><td colspan="3" class="muted" style="text-align:center;">Waiting for data...</td></tr>`;
  }
  if ($("actTotalQty")) $("actTotalQty").textContent = String(total);
  setPill("actDashStatus", actualRows.length ? "done" : "waiting", actualRows.length ? "Done" : "Waiting");
}

$("parseActualBtn")?.addEventListener("click", () => { parseActualText(); savePersistentState(true); showNote(`تم تحليل ${actualRows.length} صف.`); });
$("actClearBtn")?.addEventListener("click", () => {
  if ($("courierArabicPaste")) $("courierArabicPaste").value = "";
  if ($("actualPaste")) $("actualPaste").value = "";
  actualRows = [];
  if ($("actCourierCount")) $("actCourierCount").textContent = "0";
  if ($("actIgnoredReturns")) $("actIgnoredReturns").textContent = "0";
  renderActualDash();
  savePersistentState(true);
});

function runLocalReconcile() {
  parseActualText();
  const dateVal = reportDate?.value || "";
  const actualMap = new Map(actualRows.map((r) => [r.sellerName.toLowerCase(), r]));
  const seen = new Set();
  dash1Rows = []; dash2Rows = [];

  fmRows.forEach((fm) => {
    const key = String(fm.sellerName || "").toLowerCase();
    const fmCount = Number(fm.shipmentCount || 0);
    const match = actualMap.get(key);
    const actualCount = match ? Number(match.actual || 0) : 0;
    if (match) seen.add(key);
    const row = { date: dateVal, seller: fm.sellerName, fmCount, route: cleanRouteValue(fm.route || ""), actual: actualCount, variance: actualCount - fmCount, note: actualCount === 0 ? "Not Collected" : "" };
    (actualCount > 0 ? dash1Rows : dash2Rows).push(row);
  });

  actualRows.forEach((act) => {
    if (!seen.has(act.sellerName.toLowerCase())) {
      dash1Rows.push({ date: dateVal, seller: act.sellerName, fmCount: 0, route: "Extra", actual: Number(act.actual || 0), variance: Number(act.actual || 0) });
    }
  });

  renderFinalDashboards();
  savePersistentState(true);
  openTab("tab3");
  showNote("تمت المطابقة وتحديث الداش بورد.");
}

function renderFinalDashboards() {
  const d1 = $("dash1Body"), d2 = $("dash2Body");
  let actSum = 0, extraCount = 0;

  if (d1) {
    d1.innerHTML = dash1Rows.length
      ? dash1Rows.map((r) => {
          actSum += Number(r.actual || 0);
          if (Number(r.fmCount || 0) === 0) extraCount++;
          return `<tr><td>${escapeHtml(r.date)}</td><td>${escapeHtml(r.seller)}</td><td>${escapeHtml(r.fmCount)}</td><td>${escapeHtml(r.route)}</td><td>${escapeHtml(r.actual)}</td><td>${escapeHtml(r.variance)}</td></tr>`;
        }).join("")
      : `<tr><td colspan="6" class="muted" style="text-align:center;">Waiting for collected sellers...</td></tr>`;
  }
  if (d2) {
    d2.innerHTML = dash2Rows.length
      ? dash2Rows.map((r) => `<tr><td>${escapeHtml(r.date)}</td><td>${escapeHtml(r.seller)}</td><td>${escapeHtml(r.fmCount)}</td><td>${escapeHtml(r.route)}</td><td>${escapeHtml(r.actual)}</td><td>${escapeHtml(r.variance)}</td><td>${escapeHtml(r.note)}</td></tr>`).join("")
      : `<tr><td colspan="7" class="muted" style="text-align:center;">Waiting for FM sellers...</td></tr>`;
  }

  if ($("kpi1Rows")) $("kpi1Rows").textContent = String(dash1Rows.length);
  if ($("kpi1ActSum")) $("kpi1ActSum").textContent = String(actSum);
  if ($("kpi1Extra")) $("kpi1Extra").textContent = String(extraCount);
  if ($("tab3Badge")) $("tab3Badge").textContent = `(${dash1Rows.length + dash2Rows.length})`;
  setPill("dash1Status", dash1Rows.length ? "done" : "waiting", dash1Rows.length ? "Done" : "Waiting");
  setPill("dash2Status", dash2Rows.length ? "done" : "waiting", dash2Rows.length ? "Done" : "Waiting");

  if ($("dash1TextView")) $("dash1TextView").textContent = ["Date\tSeller Sent By FM\tCount of Shipments\tRoute\tActual Nu Shipments\tVariance", ...dash1Rows.map((r) => `${r.date}\t${r.seller}\t${r.fmCount}\t${r.route}\t${r.actual}\t${r.variance}`)].join("\n");
  if ($("dash2TextView")) $("dash2TextView").textContent = ["Date\tSeller Sent By FM\tCount of Shipments\tRoute\tActual Nu Shipments\tVariance\tNote", ...dash2Rows.map((r) => `${r.date}\t${r.seller}\t${r.fmCount}\t${r.route}\t${r.actual}\t${r.variance}\t${r.note}`)].join("\n");
}

$("runReconcileBtn")?.addEventListener("click", runLocalReconcile);
$("reconcileBtn")?.addEventListener("click", runLocalReconcile);
$("copyDash1Btn")?.addEventListener("click", async () => { await navigator.clipboard.writeText($("dash1TextView")?.textContent || ""); showNote("تم نسخ جدول 1."); });
$("copyDash2Btn")?.addEventListener("click", async () => { await navigator.clipboard.writeText($("dash2TextView")?.textContent || ""); showNote("تم نسخ جدول 2."); });
$("toggleDash1TextBtn")?.addEventListener("click", () => { const el = $("dash1TextView"); if (el) el.style.display = el.style.display === "none" ? "block" : "none"; });
$("toggleDash2TextBtn")?.addEventListener("click", () => { const el = $("dash2TextView"); if (el) el.style.display = el.style.display === "none" ? "block" : "none"; });

function downloadCsv(filename, text) {
  const blob = new Blob(["\uFEFF" + text.replace(/\t/g, ",")], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}
$("downloadCsv1Btn")?.addEventListener("click", () => downloadCsv("dash1.csv", $("dash1TextView")?.textContent || ""));
$("downloadCsv2Btn")?.addEventListener("click", () => downloadCsv("dash2.csv", $("dash2TextView")?.textContent || ""));

loadPersistentState();
