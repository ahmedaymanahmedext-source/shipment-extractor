(() => {
  const PROXY_URL =
    "https://script.google.com/a/macros/jumia.com/s/AKfycbzrBCLBT2Qs_kNGcoQRMAKmHYT3q5N0XU3Pp4Q5lQ0XxdN8I7aSKun5Eu7X_NGDb9494g/exec";
  const DEFAULT_MODEL = "gemini-3.5-flash-lite";
  const RETRY_DELAYS = [1000, 2500, 5000, 9000];

  function getActiveProxyUrl() {
    const input = document.getElementById("proxyUrlInput");
    const saved = localStorage.getItem("shipment_extractor_proxy_url");
    return (input && input.value.trim()) || (saved && saved.trim()) || PROXY_URL;
  }

  async function proxyCallGemini(parts, modelId) {
    const model = modelId || window.MODEL_ID || DEFAULT_MODEL;
    const res = await fetch(getActiveProxyUrl(), {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ model, parts })
    });

    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      if (/accounts\.google\.com|ServiceLogin/i.test(text)) {
        throw new Error("الرابط مقصور على حساب Jumia الداخلي؛ سجل دخول بحساب Jumia أولاً.");
      }
      throw new Error(text || `HTTP ${res.status}`);
    }

    if (!res.ok || data?.error) {
      throw new Error(data?.error?.message || data?.error || `HTTP ${res.status}`);
    }

    const raw =
      data?.candidates?.[0]?.content?.parts?.[0]?.text ??
      (typeof data?.text === "string" ? data.text : "[]");
    return JSON.parse(String(raw).replace(/```json|```/g, "").trim());
  }

  async function proxyCallGeminiWithRetry(parts, _apiKeyIgnored = "") {
    let lastErr;
    for (let i = 0; i <= RETRY_DELAYS.length; i++) {
      try {
        return await proxyCallGemini(parts, window.MODEL_ID);
      } catch (err) {
        lastErr = err;
        const msg = String(err?.message || "");
        const retryable = /429|500|503|rate|quota|overloaded|fetch|network/i.test(msg);
        if (!retryable || i === RETRY_DELAYS.length) break;
        await new Promise((r) => setTimeout(r, RETRY_DELAYS[i]));
      }
    }
    throw lastErr;
  }

  window.callGemini = proxyCallGemini;
  window.callGeminiWithRetry = proxyCallGeminiWithRetry;
  window.getApiKey = () => "PROXY_MANAGED";
})();
