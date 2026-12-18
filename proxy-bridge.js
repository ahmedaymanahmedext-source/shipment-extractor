const PINNED_KEY_STORAGE = "shipment_extractor_pinned_key_v1";
const STATE_STORAGE_KEY = "shipment_extractor_saved_state_v1";

const TURBO_CONFIG = Object.freeze({
  model: "gemini-3.5-flash-lite",
  batchSize: 3,
  initialConcurrency: 6,
  minConcurrency: 2,
  maxConcurrency: 10,
  maxImageDim: 680,
  imageQuality: 0.58,
  requestTimeoutMs: 18000,
  retriesMs: [350, 850, 1700],
  previewLimit: 200
});

const apiKeyInput = document.getElementById("apiKeyInput");
const toggleKeyVisBtn = document.getElementById("toggleKeyVisBtn");
const pinKeyBtn = document.getElementById("pinKeyBtn");
const keyStatus = document.getElementById("keyStatus");
const reportDate = document.getElementById("reportDate");
const errorBox = document.getElementById("errorBox");
const noteBox = document.getElementById("noteBox");

if (reportDate) reportDate.value = new Date().toISOString().slice(0, 10);

function getActiveApiKey() {
  return (apiKeyInput?.value || localStorage.getItem(PINNED_KEY_STORAGE) || "").trim();
}

function updateKeyStatus() {
  const pinned = (localStorage.getItem(PINNED_KEY_STORAGE) || "").trim();
  const active = getActiveApiKey();
  if (!keyStatus || !pinKeyBtn) return;

  if (pinned) {
    pinKeyBtn.className = "btn btn-ok";
    pinKeyBtn.textContent = "مثبّت ✓";
    keyStatus.textContent = `المفتاح مثبّت في المتصفح (${pinned.slice(0, 6)}••••${pinned.slice(-4)}) ويبقى بعد Refresh • وضع Turbo Batch.`;
  } else if (active) {
    pinKeyBtn.className = "btn btn-primary";
    pinKeyBtn.textContent = "تثبيت المفتاح";
    keyStatus.textContent = "المفتاح مكتوب مؤقتاً — اضغط «تثبيت المفتاح» ليبقى بعد Refresh.";
  } else if (typeof window.proxyCallGemini === "function") {
    pinKeyBtn.className = "btn btn-primary";
    pinKeyBtn.textContent = "تثبيت المفتاح";
    keyStatus.textContent = "سيستخدم Proxy المتاح إن لم تثبّت مفتاح AIza.";
  } else {
    pinKeyBtn.className = "btn btn-primary";
    pinKeyBtn.textContent = "تثبيت المفتاح";
    keyStatus.textContent = "الصق مفتاح Gemini API (AIza...) واضغط «تثبيت المفتاح».";
  }
}

const pinnedKey = localStorage.getItem(PINNED_KEY_STORAGE) || "";
if (pinnedKey && apiKeyInput) apiKeyInput.value = pinnedKey;
updateKeyStatus();

toggleKeyVisBtn?.addEventListener("click", () => {
  if (!apiKeyInput) return;
  const isHidden = apiKeyInput.type === "password";
  apiKeyInput.type = isHidden ? "text" : "password";
  toggleKeyVisBtn.textContent = isHidden ? "إخفاء" : "إظهار";
});

pinKeyBtn?.addEventListener("click", () => {
  clearMessages();
  const key = apiKeyInput?.value.trim() || "";
  if (!key) return showError("الصق مفتاح Gemini API أولاً قبل التثبيت.");
  localStorage.setItem(PINNED_KEY_STORAGE, key);
  updateKeyStatus();
  showNote("تم تثبيت المفتاح بنجاح وسيبقى بعد عمل Refresh.");
});

document.getElementById("clearKeyBtn")?.addEventListener("click", () => {
  clearMessages();
  localStorage.removeItem(PINNED_KEY_STORAGE);
  if (apiKeyInput) apiKeyInput.value = "";
  updateKeyStatus();
  showNote("تم فك تثبيت ومسح المفتاح.");
});

function setPill(id, state, text) {
  const el = document.getElementById(id);
  if (!el) return;
  el.className = `pill ${state}`;
  el.textContent = text;
}

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

function showError(msg) {
  if (!errorBox || !noteBox) return;
  errorBox.style.display = "block";
  errorBox.textContent = msg;
  noteBox.style.display = "none";
}

function showNote(msg) {
  if (!errorBox || !noteBox) return;
  noteBox.style.display = "block";
  noteBox.textContent = msg;
  errorBox.style.display = "none";
}

function clearMessages() {
  if (errorBox) errorBox.style.display = "none";
  if (noteBox) noteBox.style.display = "none";
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function cleanRouteValue(route) {
  const r = String(route ?? "").trim();
  if (!r) return "";
  if (/^(ش|شارع|متفرع|الدور|عماره|عمارة|برج|ناصيه|ناصية|امام|بجوار|فوق)\b/i.test(r)) return "";
  return r.length > 60 ? r.slice(0, 60).trim() : r;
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

const fmFileInput = document.getElementById("fmFileInput");
const fmDropzone = document.getElementById("fmDropzone");
const fmThumbs = document.getElementById("fmThumbs");
const fmCount = document.getElementById("fmCount");
const fmRetryFailedBtn = document.getElementById("fmRetryFailedBtn");

function updateRetryFailedBtn() {
  if (!fmRetryFailedBtn) return;
  const n = failedFileIndices.length;
  fmRetryFailedBtn.textContent = `إعادة محاولة الفاشلة (${n})`;
  fmRetryFailedBtn.disabled = n === 0;
}

function savePersistentState(immediate = false) {
  const write = () => {
    const baseSnapshot = {
      v: 1,
      updatedAt: Date.now(),
      reportDate: reportDate?.value || "",
      activeTab: document.querySelector(".tab-btn.active")?.dataset.tab || "tab1",
      autoExtract: Boolean(document.getElementById("fmAutoExtract")?.checked),
      courierArabicPaste: document.getElementById("courierArabicPaste")?.value || "",
      actualPaste: document.getElementById("actualPaste")?.value || "",
      fmRows,
      failedFileIndices,
      actualRows,
      dash1Rows,
      dash2Rows
    };

    try {
      localStorage.setItem(STATE_STORAGE_KEY, JSON.stringify(baseSnapshot));
    } catch {
      try {
        localStorage.setItem(STATE_STORAGE_KEY, JSON.stringify({
          v: 1,
          updatedAt: Date.now(),
          reportDate: baseSnapshot.reportDate,
          activeTab: baseSnapshot.activeTab,
          fmRows,
          actualRows,
          dash1Rows,
          dash2Rows
        }));
      } catch {}
    }
  };

  if (immediate) {
    clearTimeout(saveTimer);
    write();
    return;
  }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(write, 250);
}

function loadPersistentState() {
  try {
    const raw = localStorage.getItem(STATE_STORAGE_KEY);
    if (!raw) return;
    const s = JSON.parse(raw);
    if (s.reportDate && reportDate) reportDate.value = s.reportDate;
    if (typeof s.autoExtract === "boolean") {
      const cb = document.getElementById("fmAutoExtract");
      if (cb) cb.checked = s.autoExtract;
    }
    if (typeof s.courierArabicPaste === "string") {
      const ta = document.getElementById("courierArabicPaste");
      if (ta) ta.value = s.courierArabicPaste;
    }
    if (typeof s.actualPaste === "string") {
      const ta = document.getElementById("actualPaste");
      if (ta) ta.value = s.actualPaste;
    }
    if (Array.isArray(s.failedFileIndices)) {
      failedFileIndices = s.failedFileIndices.filter(n => Number.isInteger(n) && n >= 0);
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

document.getElementById("clearSavedDataBtn")?.addEventListener("click", () => {
  localStorage.removeItem(STATE_STORAGE_KEY);
  fmFiles = [];
  fmRowsByFile = [];
  fmRows = [];
  failedFileIndices = [];
  actualRows = [];
  dash1Rows = [];
  dash2Rows = [];
  const courierEl = document.getElementById("courierArabicPaste");
  const actualEl = document.getElementById("actualPaste");
  if (courierEl) courierEl.value = "";
  if (actualEl) actualEl.value = "";
  if (fmThumbs) fmThumbs.innerHTML = "";
  if (fmCount) fmCount.textContent = "0 صورة";
  updateRetryFailedBtn();
  setPill("fmUploadStatus", "waiting", "Waiting");
  setPill("fmDashStatus", "waiting", "Waiting");
  renderFm();
  renderActualDash();
  renderFinalDashboards();
  showNote("تم مسح الداتا المحفوظة (المفتاح المثبّت لم يُمسح).");
});

reportDate?.addEventListener("change", () => {
  renderFinalDashboards();
  savePersistentState();
});
document.getElementById("courierArabicPaste")?.addEventListener("input", () => savePersistentState());
document.getElementById("actualPaste")?.addEventListener("input", () => savePersistentState());
document.getElementById("fmAutoExtract")?.addEventListener("change", () => savePersistentState(true));

async function compressImageFast(file) {
  const maxDim = TURBO_CONFIG.maxImageDim;
  const mime = file.type === "image/png" ? "image/png" : "image/jpeg";

  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      const ratio = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * ratio));
      const height = Math.max(1, Math.round(bitmap.height * ratio));

      if (typeof OffscreenCanvas === "function") {
        const off = new OffscreenCanvas(width, height);
        const ctx = off.getContext("2d");
        ctx.drawImage(bitmap, 0, 0, width, height);
        bitmap.close();
        const blob = await off.convertToBlob({ type: mime, quality: TURBO_CONFIG.imageQuality });
        const buf = await blob.arrayBuffer();
        let binary = "";
        const bytes = new Uint8Array(buf);
        for (let i = 0; i < bytes.length; i += 0x8000) {
          binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        }
        return { mimeType: mime, data: btoa(binary) };
      }
      bitmap.close();
    } catch {}
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const ratio = Math.min(maxDim / width, maxDim / height);
        width = Math.max(1, Math.round(width * ratio));
        height = Math.max(1, Math.round(height * ratio));
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d").drawImage(img, 0, 0, width, height);
      const dataUrl = canvas.toDataURL(mime, TURBO_CONFIG.imageQuality);
      resolve({ mimeType: mime, data: dataUrl.split(",")[1] });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("تعذر قراءة الصورة"));
    };
    img.src = url;
  });
}

function parseJsonLoose(rawText) {
  const cleaned = String(rawText ?? "").replace(/```json|```/g, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/(\[[\s\S]*\]|\{[\s\S]*\})/);
    if (!match) throw new Error("رد Gemini ليس JSON صالحاً.");
    return JSON.parse(match[1]);
  }
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function callGeminiTurbo(parts) {
  const apiKey = getActiveApiKey();
  if (apiKey) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${TURBO_CONFIG.model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetchWithTimeout(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: { temperature: 0, responseMimeType: "application/json" }
      })
    }, TURBO_CONFIG.requestTimeoutMs);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
    return parseJsonLoose(data?.candidates?.[0]?.content?.parts?.[0]?.text || "[]");
  }

  if (typeof window.proxyCallGemini === "function") {
    const data = await window.proxyCallGemini(parts, TURBO_CONFIG.model);
    return parseJsonLoose(data?.candidates?.[0]?.content?.parts?.[0]?.text || "[]");
  }

  throw new Error("ثبّت مفتاح Gemini API (AIza...) أولاً.");
}

async function callGeminiWithRetry(parts) {
  let lastError;
  for (let attempt = 0; attempt <= TURBO_CONFIG.retriesMs.length; attempt++) {
    try {
      return await callGeminiTurbo(parts);
    } catch (err) {
      lastError = err;
      const msg = String(err?.message || "");
      const retryable = /high demand|overloaded|rate|quota|429|503|500|fetch|network|abort/i.test(msg);
      if (!retryable || attempt === TURBO_CONFIG.retriesMs.length) break;
      await sleep(TURBO_CONFIG.retriesMs[attempt]);
    }
  }
  throw lastError;
}

document.querySelectorAll(".tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(btn.dataset.tab)?.classList.add("active");
    savePersistentState(true);
  });
});

function openTab(id) {
  const btn = document.querySelector(`.tab-btn[data-tab="${id}"]`);
  if (!btn) return;
  document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
  document.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
  btn.classList.add("active");
  document.getElementById(id)?.classList.add("active");
}

document.getElementById("goTab2Btn")?.addEventListener("click", () => openTab("tab2"));

document.getElementById("fmPickBtn")?.addEventListener("click", () => fmFileInput?.click());
fmFileInput?.addEventListener("change", e => {
  addFmFiles(e.target.files);
  fmFileInput.value = "";
});

["dragenter", "dragover"].forEach(ev => {
  fmDropzone?.addEventListener(ev, e => {
    e.preventDefault();
    fmDropzone.classList.add("dragover");
  });
});
["dragleave", "drop"].forEach(ev => {
  fmDropzone?.addEventListener(ev, e => {
    e.preventDefault();
    fmDropzone.classList.remove("dragover");
  });
});
fmDropzone?.addEventListener("drop", e => addFmFiles(e.dataTransfer.files));

function addFmFiles(list) {
  const imgs = Array.from(list || []).filter(f => f.type.startsWith("image/"));
  if (!imgs.length) return;
  const startIndex = fmFiles.length;
  fmFiles = [...fmFiles, ...imgs];
  fmRowsByFile = [...fmRowsByFile, ...new Array(imgs.length).fill(null)];
  if (fmCount) fmCount.textContent = `${fmFiles.length} صورة`;
  setPill("fmUploadStatus", "waiting", "Ready");

  const frag = document.createDocumentFragment();
  imgs.forEach(f => {
    const d = document.createElement("div");
    d.className = "thumb";
    const img = document.createElement("img");
    img.src = URL.createObjectURL(f);
    d.appendChild(img);
    frag.appendChild(d);
  });
  fmThumbs?.appendChild(frag);

  if (document.getElementById("fmAutoExtract")?.checked) {
    const newIndices = imgs.map((_, i) => startIndex + i);
    extractFmIndices(newIndices);
  }
}

document.getElementById("fmClearBtn")?.addEventListener("click", () => {
  fmFiles = [];
  fmRowsByFile = [];
  fmRows = [];
  failedFileIndices = [];
  updateRetryFailedBtn();
  if (fmThumbs) fmThumbs.innerHTML = "";
  if (fmCount) fmCount.textContent = "0 صورة";
  setPill("fmUploadStatus", "waiting", "Waiting");
  setPill("fmDashStatus", "waiting", "Waiting");
  renderFm();
  savePersistentState(true);
  clearMessages();
});

function fmToTsv() {
  return [
    "Seller Name\tRoute\tShipment Count",
    ...fmRows.map(r => `${r.sellerName ?? ""}\t${cleanRouteValue(r.route ?? r.zone ?? "")}\t${Number(r.shipmentCount || 0)}`)
  ].join("\n");
}

function renderFm() {
  const tbody = document.getElementById("fmTableBody");
  if (!tbody) return;
  const routes = new Set();
  let sum = 0;

  if (!fmRows.length) {
    tbody.innerHTML = `<tr><td colspan="3" class="muted" style="text-align:center;">Waiting for FM images...</td></tr>`;
  } else {
    const frag = document.createDocumentFragment();
    fmRows.slice(0, TURBO_CONFIG.previewLimit).forEach(r => {
      const c = Number(r.shipmentCount || 0);
      sum += c;
      const route = cleanRouteValue(r.route ?? r.zone ?? "");
      if (route) routes.add(route);
      const tr = document.createElement("tr");
      tr.innerHTML = `<td>${escapeHtml(r.sellerName ?? "")}</td><td>${escapeHtml(route)}</td><td>${escapeHtml(c)}</td>`;
      frag.appendChild(tr);
    });
    tbody.innerHTML = "";
    tbody.appendChild(frag);
  }

  const textView = document.getElementById("fmTextView");
  if (textView) textView.textContent = fmToTsv();
  const rowsEl = document.getElementById("fmRowsCount");
  const sumEl = document.getElementById("fmSumCount");
  const routesEl = document.getElementById("fmRoutesCount");
  if (rowsEl) rowsEl.textContent = String(fmRows.length);
  if (sumEl) sumEl.textContent = String(sum);
  if (routesEl) routesEl.textContent = String(routes.size);
}

function rebuildFmRows(scheduleOnly = false) {
  if (scheduleOnly) {
    if (renderScheduled) return;
    renderScheduled = true;
    requestAnimationFrame(() => {
      renderScheduled = false;
      rebuildFmRows(false);
    });
    return;
  }
  const map = new Map();
  if (fmRowsByFile.length === 0 && fmRows.length > 0) {
    fmRows.forEach(item => {
      const sellerName = String(item?.sellerName ?? "").trim();
      const route = cleanRouteValue(item?.route ?? "");
      const count = Number(item?.shipmentCount || 0) || 0;
      if (sellerName || count) map.set(`${sellerName.toLowerCase()}||${route.toLowerCase()}`, { sellerName, route, shipmentCount: count });
    });
  }
  fmRowsByFile.forEach(list => {
    if (!Array.isArray(list)) return;
    list.forEach(item => {
      const sellerName = String(item?.sellerName ?? item?.seller ?? "").trim();
      const route = cleanRouteValue(item?.route ?? item?.zone ?? "");
      const count = Number(item?.shipmentCount ?? item?.count ?? 0) || 0;
      if (!sellerName && !count) return;
      const key = `${sellerName.toLowerCase()}||${route.toLowerCase()}`;
      const prev = map.get(key);
      if (prev) prev.shipmentCount += count;
      else map.set(key, { sellerName, route, shipmentCount: count });
    });
  });
  fmRows = Array.from(map.values());
  renderFm();
  savePersistentState();
}

function chunkIndices(indices, size) {
  const out = [];
  for (let i = 0; i < indices.length; i += size) out.push(indices.slice(i, i + size));
  return out;
}

async function extractFmIndices(indices) {
  if (!fmFiles.length) return showError("اختر صور FM أولاً.");
  if (activeExtractJob) {
    activeExtractJob.chunks.push(...chunkIndices(indices, TURBO_CONFIG.batchSize));
    activeExtractJob.total += indices.length;
    return;
  }

  clearMessages();
  const btn = document.getElementById("fmExtractBtn");
  if (btn) btn.disabled = true;
  if (fmRetryFailedBtn) fmRetryFailedBtn.disabled = true;
  setPill("fmUploadStatus", "working", "Working");
  setPill("fmDashStatus", "working", "Working");

  const job = {
    chunks: chunkIndices(indices, TURBO_CONFIG.batchSize),
    total: indices.length,
    done: 0,
    errors: []
  };
  activeExtractJob = job;
  let concurrency = TURBO_CONFIG.initialConcurrency;
  const nextFailed = new Set(failedFileIndices.filter(idx => !indices.includes(idx)));

  const batchPrompt = [
    "Extract FM rows from EACH image in order.",
    'Return ONLY JSON array of arrays: [[{"sellerName":"","route":"","shipmentCount":0}], ...].',
    "Short route only, 0 if unreadable."
  ].join("\n");

  async function worker() {
    while (job.chunks.length) {
      const batch = job.chunks.shift();
      const validItems = [];
      const parts = [{ text: batchPrompt }];

      for (const idx of batch) {
        const file = fmFiles[idx];
        if (!file) continue;
        try {
          const img = await compressImageFast(file);
          parts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
          validItems.push(idx);
        } catch (err) {
          nextFailed.add(idx);
          job.errors.push(`${file.name}: ${err?.message || "تعذر ضغط الصورة"}`);
          job.done++;
          if (fmCount) fmCount.textContent = `${fmFiles.length} صورة (${job.done}/${job.total})`;
        }
      }
      if (!validItems.length) continue;

      try {
        const parsed = await callGeminiWithRetry(parts);
        if (Array.isArray(parsed) && parsed.length === validItems.length && Array.isArray(parsed[0])) {
          validItems.forEach((idx, i) => {
            fmRowsByFile[idx] = Array.isArray(parsed[i]) ? parsed[i] : [];
            nextFailed.delete(idx);
          });
        } else if (validItems.length === 1) {
          fmRowsByFile[validItems[0]] = Array.isArray(parsed) ? parsed : [];
          nextFailed.delete(validItems[0]);
        } else {
          validItems.forEach(idx => nextFailed.add(idx));
          job.errors.push(`دفعة (${validItems.length} صور): تنسيق الرد غير مطابق.`);
        }
        rebuildFmRows(true);
      } catch (err) {
        const msg = String(err?.message || "");
        if (/429|503|rate|quota|overloaded/i.test(msg)) {
          concurrency = Math.max(TURBO_CONFIG.minConcurrency, concurrency - 2);
          await sleep(500);
        }
        validItems.forEach(idx => nextFailed.add(idx));
        job.errors.push(`دفعة (${validItems.length} صور): ${msg || "فشل الاستخراج"}`);
      } finally {
        job.done += validItems.length;
        if (fmCount) fmCount.textContent = `${fmFiles.length} صورة (${job.done}/${job.total})`;
      }
    }
  }

  try {
    const workersCount = Math.min(concurrency, Math.max(1, job.chunks.length));
    await Promise.all(Array.from({ length: workersCount }, worker));
    failedFileIndices = Array.from(nextFailed);
    updateRetryFailedBtn();
    rebuildFmRows(false);
    savePersistentState(true);
    if (fmCount) fmCount.textContent = `${fmFiles.length} صورة`;

    if (job.errors.length) {
      setPill("fmUploadStatus", "error", "Failed");
      setPill("fmDashStatus", fmRows.length ? "done" : "error", fmRows.length ? "Partial" : "Error");
      showError(job.errors.join("\n"));
    } else {
      setPill("fmUploadStatus", "done", "Done");
      setPill("fmDashStatus", "done", "Done");
      showNote(`تم استخراج ${fmRows.length} صف من FM.`);
    }
  } finally {
    activeExtractJob = null;
    if (btn) btn.disabled = false;
    updateRetryFailedBtn();
  }
}

document.getElementById("fmExtractBtn")?.addEventListener("click", () => {
  if (!fmFiles.length) return showError("اختر صور FM أولاً.");
  extractFmIndices(fmFiles.map((_, idx) => idx));
});

fmRetryFailedBtn?.addEventListener("click", () => {
  if (!failedFileIndices.length) return;
  extractFmIndices([...failedFileIndices]);
});

document.getElementById("fmCopyBtn")?.addEventListener("click", async () => {
  await navigator.clipboard.writeText(fmToTsv());
  showNote("تم نسخ جدول FM.");
});

document.getElementById("toggleFmTextBtn")?.addEventListener("click", () => {
  const box = document.getElementById("fmTextView");
  if (box) box.style.display = box.style.display === "none" ? "block" : "none";
});

function parseActualText() {
  const courierText = document.getElementById("courierArabicPaste")?.value || "";
  const sheetText = document.getElementById("actualPaste")?.value || "";
  const map = new Map();
  let courierCount = 0;
  let ignoredReturns = 0;

  const addRow = (seller, qty, source) => {
    const name = String(seller || "").trim();
    const n = Number(qty) || 0;
    if (!name) return;
    const k = name.toLowerCase();
    const prev = map.get(k);
    if (prev) prev.actual += n;
    else map.set(k, { sellerName: name, actual: n, source });
  };

  courierText.split(/\r?\n/).forEach(line => {
    const t = line.trim();
    if (!t) return;
    if (/مرتجع|return|rtn/i.test(t)) { ignoredReturns++; return; }
    const m = t.match(/^(.+?)[\s:\-–—]+(\d+)$/);
    if (m) {
      addRow(m[1], m[2], "Courier");
      courierCount++;
    }
  });

  sheetText.split(/\r?\n/).forEach(line => {
    const t = line.trim();
    if (!t) return;
    const cols = t.split(/\t|,|;/).map(x => x.trim());
    if (cols.length >= 2) {
      const qty = Number(cols[cols.length - 1]);
      if (!Number.isNaN(qty)) addRow(cols.slice(0, -1).join(" "), qty, "Sheet");
    }
  });

  actualRows = Array.from(map.values());
  const cEl = document.getElementById("actCourierCount");
  const rEl = document.getElementById("actIgnoredReturns");
  if (cEl) cEl.textContent = String(courierCount);
  if (rEl) rEl.textContent = String(ignoredReturns);
  setPill("courierStatus", actualRows.length ? "done" : "waiting", actualRows.length ? "Done" : "Waiting");
  setPill("courierBoxBadge", courierText.trim() ? "done" : "waiting", courierText.trim() ? "Ready" : "Waiting");
  setPill("sheetBoxBadge", sheetText.trim() ? "done" : "waiting", sheetText.trim() ? "Ready" : "Waiting");
  renderActualDash();
  savePersistentState();
}

function renderActualDash() {
  const tbody = document.getElementById("actTableBody");
  let total = 0;
  if (tbody) {
    if (!actualRows.length) {
      tbody.innerHTML = `<tr><td colspan="3" class="muted" style="text-align:center;">Waiting for data...</td></tr>`;
    } else {
      tbody.innerHTML = actualRows.slice(0, TURBO_CONFIG.previewLimit).map(r => {
        total += Number(r.actual || 0);
        return `<tr><td>${escapeHtml(r.sellerName)}</td><td>${escapeHtml(r.actual)}</td><td>${escapeHtml(r.source)}</td></tr>`;
      }).join("");
    }
  }
  const totEl = document.getElementById("actTotalQty");
  if (totEl) totEl.textContent = String(total);
  setPill("actDashStatus", actualRows.length ? "done" : "waiting", actualRows.length ? "Done" : "Waiting");
}

document.getElementById("parseActualBtn")?.addEventListener("click", () => {
  parseActualText();
  savePersistentState(true);
  showNote(`تم تحليل ${actualRows.length} صف من الداتا الفعلية.`);
});

document.getElementById("actClearBtn")?.addEventListener("click", () => {
  const cEl = document.getElementById("courierArabicPaste");
  const aEl = document.getElementById("actualPaste");
  if (cEl) cEl.value = "";
  if (aEl) aEl.value = "";
  actualRows = [];
  const ccEl = document.getElementById("actCourierCount");
  const irEl = document.getElementById("actIgnoredReturns");
  if (ccEl) ccEl.textContent = "0";
  if (irEl) irEl.textContent = "0";
  renderActualDash();
  savePersistentState(true);
});

function runLocalReconcile() {
  parseActualText();
  const dateVal = reportDate?.value || "";
  const actualMap = new Map(actualRows.map(r => [r.sellerName.toLowerCase(), r]));
  const seenActual = new Set();

  dash1Rows = [];
  dash2Rows = [];

  fmRows.forEach(fm => {
    const key = String(fm.sellerName || "").toLowerCase();
    const fmCount = Number(fm.shipmentCount || 0);
    const match = actualMap.get(key);
    const actualCount = match ? Number(match.actual || 0) : 0;
    if (match) seenActual.add(key);

    const row = {
      date: dateVal,
      seller: fm.sellerName,
      fmCount,
      route: cleanRouteValue(fm.route || ""),
      actual: actualCount,
      variance: actualCount - fmCount,
      note: actualCount === 0 ? "Not Collected" : ""
    };
    if (actualCount > 0) dash1Rows.push(row);
    else dash2Rows.push(row);
  });

  actualRows.forEach(act => {
    const key = act.sellerName.toLowerCase();
    if (seenActual.has(key)) return;
    dash1Rows.push({
      date: dateVal,
      seller: act.sellerName,
      fmCount: 0,
      route: "Extra",
      actual: Number(act.actual || 0),
      variance: Number(act.actual || 0)
    });
  });

  renderFinalDashboards();
  savePersistentState(true);
  openTab("tab3");
  showNote("تمت المطابقة وتحديث الداش بورد.");
}

function renderFinalDashboards() {
  const d1Body = document.getElementById("dash1Body");
  const d2Body = document.getElementById("dash2Body");
  let actSum = 0;
  let extraCount = 0;

  if (d1Body) {
    if (!dash1Rows.length) {
      d1Body.innerHTML = `<tr><td colspan="6" class="muted" style="text-align:center;">Waiting for collected sellers...</td></tr>`;
    } else {
      d1Body.innerHTML = dash1Rows.map(r => {
        actSum += Number(r.actual || 0);
        if (Number(r.fmCount || 0) === 0) extraCount++;
        return `<tr><td>${escapeHtml(r.date)}</td><td>${escapeHtml(r.seller)}</td><td>${escapeHtml(r.fmCount)}</td><td>${escapeHtml(r.route)}</td><td>${escapeHtml(r.actual)}</td><td>${escapeHtml(r.variance)}</td></tr>`;
      }).join("");
    }
  }

  if (d2Body) {
    if (!dash2Rows.length) {
      d2Body.innerHTML = `<tr><td colspan="7" class="muted" style="text-align:center;">Waiting for FM sellers...</td></tr>`;
    } else {
      d2Body.innerHTML = dash2Rows.map(r => (
        `<tr><td>${escapeHtml(r.date)}</td><td>${escapeHtml(r.seller)}</td><td>${escapeHtml(r.fmCount)}</td><td>${escapeHtml(r.route)}</td><td>${escapeHtml(r.actual)}</td><td>${escapeHtml(r.variance)}</td><td>${escapeHtml(r.note)}</td></tr>`
      )).join("");
    }
  }

  const k1Rows = document.getElementById("kpi1Rows");
  const k1Sum = document.getElementById("kpi1ActSum");
  const k1Extra = document.getElementById("kpi1Extra");
  const badge = document.getElementById("tab3Badge");
  if (k1Rows) k1Rows.textContent = String(dash1Rows.length);
  if (k1Sum) k1Sum.textContent = String(actSum);
  if (k1Extra) k1Extra.textContent = String(extraCount);
  if (badge) badge.textContent = `(${dash1Rows.length + dash2Rows.length})`;

  setPill("dash1Status", dash1Rows.length ? "done" : "waiting", dash1Rows.length ? "Done" : "Waiting");
  setPill("dash2Status", dash2Rows.length ? "done" : "waiting", dash2Rows.length ? "Done" : "Waiting");

  const d1Text = document.getElementById("dash1TextView");
  const d2Text = document.getElementById("dash2TextView");
  if (d1Text) {
    d1Text.textContent = [
      "Date\tSeller Sent By FM\tCount of Shipments\tRoute\tActual Nu Shipments\tVariance",
      ...dash1Rows.map(r => `${r.date}\t${r.seller}\t${r.fmCount}\t${r.route}\t${r.actual}\t${r.variance}`)
    ].join("\n");
  }
  if (d2Text) {
    d2Text.textContent = [
      "Date\tSeller Sent By FM\tCount of Shipments\tRoute\tActual Nu Shipments\tVariance\tNote",
      ...dash2Rows.map(r => `${r.date}\t${r.seller}\t${r.fmCount}\t${r.route}\t${r.actual}\t${r.variance}\t${r.note}`)
    ].join("\n");
  }
}

document.getElementById("runReconcileBtn")?.addEventListener("click", runLocalReconcile);
document.getElementById("reconcileBtn")?.addEventListener("click", runLocalReconcile);

document.getElementById("copyDash1Btn")?.addEventListener("click", async () => {
  await navigator.clipboard.writeText(document.getElementById("dash1TextView")?.textContent || "");
  showNote("تم نسخ جدول 1.");
});
document.getElementById("copyDash2Btn")?.addEventListener("click", async () => {
  await navigator.clipboard.writeText(document.getElementById("dash2TextView")?.textContent || "");
  showNote("تم نسخ جدول 2.");
});
document.getElementById("toggleDash1TextBtn")?.addEventListener("click", () => {
  const el = document.getElementById("dash1TextView");
  if (el) el.style.display = el.style.display === "none" ? "block" : "none";
});
document.getElementById("toggleDash2TextBtn")?.addEventListener("click", () => {
  const el = document.getElementById("dash2TextView");
  if (el) el.style.display = el.style.display === "none" ? "block" : "none";
});

function downloadCsv(filename, text) {
  const blob = new Blob(["\uFEFF" + text.replace(/\t/g, ",")], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}
document.getElementById("downloadCsv1Btn")?.addEventListener("click", () => downloadCsv("dash1.csv", document.getElementById("dash1TextView")?.textContent || ""));
document.getElementById("downloadCsv2Btn")?.addEventListener("click", () => downloadCsv("dash2.csv", document.getElementById("dash2TextView")?.textContent || ""));

loadPersistentState();
