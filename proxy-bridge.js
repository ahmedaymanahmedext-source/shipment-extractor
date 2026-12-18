const TURBO_CONFIG = Object.freeze({
  batchSize: 3,               // عدد الصور في الطلب الواحد (جرّب 2 لو الخط صغير)
  initialConcurrency: 6,      // عدد العمال المتوازين في البداية
  minConcurrency: 2,
  maxConcurrency: 10,
  maxImageDim: 640,
  imageQuality: 0.5,
  requestTimeoutMs: 18000,
  retriesMs: [300, 800, 1600]
});

async function compressImageFast(file) {
  const maxDim = TURBO_CONFIG.maxImageDim;
  const mime = file.type === "image/png" ? "image/png" : "image/jpeg";

  if (typeof createImageBitmap === "function") {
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
  }

  return compressImageToBase64(file);
}

function chunkIndices(indices, size) {
  const chunks = [];
  for (let i = 0; i < indices.length; i += size) {
    chunks.push(indices.slice(i, i + size));
  }
  return chunks;
}

async function extractFmBatchTurbo(indices, runRequestWithRetry) {
  let concurrency = TURBO_CONFIG.initialConcurrency;
  let rateLimitHits = 0;
  const chunks = chunkIndices(indices, TURBO_CONFIG.batchSize);
  let cursor = 0;

  const prompt = [
    "Extract FM rows from EACH image in order.",
    'Return ONLY JSON array of arrays: [[{"sellerName":"","route":"","shipmentCount":0}], ...].',
    "Short route only, 0 if unreadable."
  ].join("\n");

  async function worker() {
    while (cursor < chunks.length) {
      const batch = chunks[cursor++];
      const parts = [{ text: prompt }];
      const validItems = [];

      for (const idx of batch) {
        const file = fmFiles[idx];
        if (!file) continue;
        const img = await compressImageFast(file);
        parts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
        validItems.push(idx);
      }
      if (!validItems.length) continue;

      try {
        const parsed = await runRequestWithRetry(parts);
        if (Array.isArray(parsed) && parsed.length === validItems.length && Array.isArray(parsed[0])) {
          validItems.forEach((idx, i) => {
            fmRowsByFile[idx] = Array.isArray(parsed[i]) ? parsed[i] : [];
            failedFileIndices = failedFileIndices.filter(x => x !== idx);
          });
        } else {
          // fallback: لو رجّع مصفوفة مسطحة لملف واحد
          fmRowsByFile[validItems[0]] = Array.isArray(parsed) ? parsed : [];
        }
        rebuildFmRows(true);
      } catch (err) {
        const msg = String(err?.message || "");
        if (/429|503|rate|quota|overloaded/i.test(msg)) {
          rateLimitHits++;
          concurrency = Math.max(TURBO_CONFIG.minConcurrency, concurrency - 2);
          await sleep(600);
        }
        validItems.forEach(idx => {
          if (!failedFileIndices.includes(idx)) failedFileIndices.push(idx);
        });
      }
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, Math.max(1, chunks.length)) },
    worker
  );
  await Promise.all(workers);
  updateRetryFailedBtn();
  rebuildFmRows(false);
  return { rateLimitHits };
}
