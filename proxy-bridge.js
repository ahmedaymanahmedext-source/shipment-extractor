(() => {
  const LOCKED_PROXY_URL =
    "https://script.google.com/a/macros/jumia.com/s/AKfycbychjCOTI-leFLXT9x-hXmnDnkzH2_4XL408iOJg4GUc48Me073jxdFw1jVH0i-6qojqA/exec";
  const DEFAULT_MODEL = "gemini-3.5-flash-lite";
  const RETRY_DELAYS = [1000, 2500, 5000, 9000];

  const LEGACY_PROXY_KEYS = [
    "shipment_extractor_proxy_url",
    "proxyUrl",
    "PROXY_URL",
  ];

  function cleanLegacyStorage() {
    try {
      for (const key of LEGACY_PROXY_KEYS) {
        const val = localStorage.getItem(key) || "";
        if (val.includes("AKfycbzrBCLBT2Qs") || val.includes("jumia.com")) {
          localStorage.removeItem(key);
        }
      }
    } catch (_) {}
  }

  cleanLegacyStorage();

  // إبقاء مرجع الرابط للواجهة إن كان يُقرأ، مع منعه من تعطيل الـ AI
  try {
    window.PROXY_URL = LOCKED_PROXY_URL;
  } catch (_) {}

  async function proxyCallGemini(parts, modelId) {
    cleanLegacyStorage();

    const model = modelId || window.MODEL_ID || DEFAULT_MODEL;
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
        const res = await fetch(LOCKED_PROXY_URL, {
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

    throw lastError || new Error("AI proxy unavailable");
  }

  Object.defineProperty(window, "proxyCallGemini", {
    value: proxyCallGemini,
    writable: false,
    configurable: false,
  });
})();
