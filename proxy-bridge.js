(() => {
  const PROXY_URL =
    "https://script.google.com/a/macros/jumia.com/s/AKfycbychjCOTI-leFLXT9x-hXmnDnkzH2_4XL408iOJg4GUc48Me073jxdFw1jVH0i-6qojqA/exec";
  const DEFAULT_MODEL = "gemini-3.5-flash-lite";
  const RETRY_DELAYS = [1000, 2500, 5000, 9000];
  const STORAGE_KEY = "shipment_extractor_proxy_url";

  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && saved.includes("AKfycbzrBCLBT2Qs")) {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch (_) {}

  function getActiveProxyUrl() {
    const input = document.getElementById("proxyUrlInput");
    let saved = "";
    try {
      saved = localStorage.getItem(STORAGE_KEY) || "";
    } catch (_) {}

    const candidate = (input && input.value.trim()) || saved.trim() || PROXY_URL;
    if (candidate.includes("AKfycbzrBCLBT2Qs")) {
      return PROXY_URL;
    }
    return candidate;
  }

  async function proxyCallGemini(parts, modelId) {
    const model = modelId || window.MODEL_ID || DEFAULT_MODEL;
    const targetUrl = getActiveProxyUrl();
    const payload = JSON.stringify({
      model,
      contents: [{ parts }],
      generationConfig: {
        temperature: 0,
        responseMimeType: "application/json",
      },
    });

    let lastError = null;

    for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
      try {
        const res = await fetch(targetUrl, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: payload,
        });

        const text = await res.text();
        let data = {};
        try {
          data = text ? JSON.parse(text) : {};
        } catch (_) {
          throw new Error(text || `HTTP ${res.status}`);
        }

        if (!res.ok || data.error) {
          const msg =
            (data.error && data.error.message) ||
            data.error ||
            `HTTP ${res.status}`;
          throw new Error(msg);
        }

        return data;
      } catch (err) {
        lastError = err;
        if (attempt < RETRY_DELAYS.length) {
          await new Promise((r) => setTimeout(r, RETRY_DELAYS[attempt]));
        }
      }
    }

    throw lastError || new Error("Failed to fetch");
  }

  window.proxyCallGemini = proxyCallGemini;
  window.PROXY_URL = PROXY_URL;
})();
