import {
  SYSTEM_PROMPT,
  buildSarvamMappingPayload,
  parseMappingResponse
} from "./prompts.js";
import {
  buildLocalPreviewPlan,
  vaultEntriesToText,
  isSensitiveText
} from "./matcher.js";

export const SARVAM_CHAT_ENDPOINT = "https://api.sarvam.ai/v1/chat/completions";
export const SARVAM_STT_ENDPOINT = "https://api.sarvam.ai/speech-to-text";
export const SARVAM_TTS_ENDPOINT = "https://api.sarvam.ai/text-to-speech";
export const SARVAM_MODEL = "sarvam-105b";
export const SARVAM_STT_MODEL = "saaras:v4";
export const SARVAM_TTS_MODEL = "bulbul:v3";
export const SARVAM_TTS_SPEAKER = "shubh";
export const DEFAULT_TIMEOUT_MS = 15000;
export const DEFAULT_MAX_RETRIES = 2;
export const DEFAULT_RETRY_DELAY_MS = 350;

export const STORAGE_KEYS = {
  VAULT_ENTRIES: "vaultEntries",
  ONBOARDING_DISMISSED: "onboardingDismissed",
  API_KEY: "sarvamApiKey",
  PROXY_URL: "sarvamProxyUrl",
  VOICE_READBACK: "voiceReadbackEnabled"
};

/**
 * Resolves the target endpoint and headers for Sarvam endpoints (BYOK or optional proxy).
 * @param {{ apiKey?: string, proxyUrl?: string, defaultEndpoint?: string, servicePath?: string, includeJsonContentType?: boolean }} config
 * @returns {{ endpoint: string, headers: Record<string, string>, mode: "proxy"|"byok" }}
 */
export function resolveSarvamTransport({
  apiKey = "",
  proxyUrl = "",
  defaultEndpoint = SARVAM_CHAT_ENDPOINT,
  servicePath = "",
  includeJsonContentType = true
} = {}) {
  const cleanProxy = String(proxyUrl || "").trim();
  const cleanKey = String(apiKey || "").trim();

  if (cleanProxy) {
    if (!/^https?:\/\//i.test(cleanProxy)) {
      throw new Error("Proxy URL must start with http:// or https://.");
    }
    let endpoint = cleanProxy;
    if (servicePath) {
      const parsed = new URL(cleanProxy);
      if (parsed.pathname === "/" || parsed.pathname === "/v1/chat/completions") {
        endpoint = `${parsed.origin}/${servicePath.replace(/^\/+/, "")}`;
      }
    }
    const headers = includeJsonContentType ? { "Content-Type": "application/json" } : {};
    if (cleanKey) headers["api-subscription-key"] = cleanKey;
    return { endpoint, headers, mode: "proxy" };
  }

  if (!cleanKey) {
    throw new Error("No Sarvam API key or proxy URL configured.");
  }

  const headers = includeJsonContentType ? { "Content-Type": "application/json" } : {};
  headers["api-subscription-key"] = cleanKey;

  return {
    endpoint: defaultEndpoint,
    headers,
    mode: "byok"
  };
}

/**
 * Returns generic, secret-free error messages for upstream HTTP failures.
 */
function formatSafeApiError(status) {
  if (status === 401 || status === 403) {
    return `Sarvam API error (${status}): Authentication failed. Verify your local BYOK key.`;
  }
  if (status === 429) {
    return "Sarvam API error (429): Rate limit exceeded. Try again shortly.";
  }
  if (status >= 500) {
    return `Sarvam API error (${status}): Service temporarily unavailable.`;
  }
  return `Sarvam API error (${status}): Request rejected.`;
}

function sanitizeErrorMessage(message) {
  return String(message || "Request failed.")
    .replace(/\bsk[_-][A-Za-z0-9_-]{6,}\b/gi, "[REDACTED]")
    .replace(/\bBearer\s+[A-Za-z0-9._-]{6,}/gi, "Bearer [REDACTED]")
    .slice(0, 160);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status) {
  return status === 429 || (status >= 500 && status < 600);
}

/**
 * Performs a fetch call with an explicit AbortController timeout and bounded retry/backoff on 429/5xx.
 */
async function postRequestWithTimeout(
  url,
  headers,
  rawBody,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = fetch,
  { maxRetries = DEFAULT_MAX_RETRIES, retryDelayMs = DEFAULT_RETRY_DELAY_MS } = {}
) {
  let lastError = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers,
        body: rawBody,
        signal: controller.signal
      });

      const text = await response.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch (_err) {
        json = null;
      }

      if (!response.ok) {
        const safeErr = new Error(formatSafeApiError(response.status));
        if (isRetryableStatus(response.status) && attempt < maxRetries) {
          lastError = safeErr;
          if (retryDelayMs > 0) {
            await sleep(retryDelayMs * 2 ** attempt);
          }
          continue;
        }
        throw safeErr;
      }

      return json;
    } catch (err) {
      if (err?.name === "AbortError") {
        lastError = new Error(`Sarvam API request timed out after ${timeoutMs}ms.`);
      } else {
        lastError = new Error(sanitizeErrorMessage(err?.message));
      }
      if (attempt >= maxRetries || /Authentication failed|Request rejected/i.test(lastError.message)) {
        throw lastError;
      }
      if (retryDelayMs > 0) {
        await sleep(retryDelayMs * 2 ** attempt);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError || new Error("Sarvam API request failed.");
}

function postJsonWithTimeout(url, headers, body, timeoutMs, fetchImpl, retryOptions) {
  return postRequestWithTimeout(url, headers, JSON.stringify(body), timeoutMs, fetchImpl, retryOptions);
}

/**
 * Decodes a base64 audio string into a Blob for multipart upload to Saaras.
 */
function base64ToBlob(base64, mimeType = "audio/webm") {
  const clean = String(base64 || "").replace(/^data:[^;]+;base64,/i, "").trim();
  if (!clean) {
    throw new Error("Audio payload is empty.");
  }
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || "audio/webm" });
}

/**
 * Builds the multipart/form-data request parameters for Sarvam Saaras Speech-to-Text.
 */
export function buildSarvamSttRequest({
  audioBase64 = "",
  mimeType = "audio/webm",
  fileName = "voice-note.webm",
  mode = "transcribe",
  model = SARVAM_STT_MODEL,
  apiKey = "",
  proxyUrl = ""
} = {}) {
  const { endpoint, headers, mode: transportMode } = resolveSarvamTransport({
    apiKey,
    proxyUrl,
    defaultEndpoint: SARVAM_STT_ENDPOINT,
    servicePath: "speech-to-text",
    includeJsonContentType: false
  });

  const blob = base64ToBlob(audioBase64, mimeType);
  const formData = new FormData();
  formData.append("file", blob, fileName || "voice-note.webm");
  formData.append("model", model || SARVAM_STT_MODEL);
  formData.append("mode", mode || "transcribe");

  return { endpoint, headers, formData, transportMode, model: model || SARVAM_STT_MODEL };
}

/**
 * Transcribes recorded or uploaded audio via Sarvam Saaras (`saaras:v4`).
 */
export async function transcribeWithSaaras(
  {
    audioBase64 = "",
    mimeType = "audio/webm",
    fileName = "voice-note.webm",
    mode = "transcribe",
    model = SARVAM_STT_MODEL,
    apiKey = "",
    proxyUrl = "",
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRetries = 1,
    retryDelayMs = DEFAULT_RETRY_DELAY_MS
  } = {},
  fetchImpl = fetch
) {
  const hasTransport = Boolean(String(apiKey || "").trim() || String(proxyUrl || "").trim());
  if (!hasTransport) {
    return {
      ok: false,
      fallback: "manual-text",
      error: "Configure a Sarvam API key or proxy URL in Settings to enable Saaras voice transcription."
    };
  }

  try {
    const req = buildSarvamSttRequest({
      audioBase64,
      mimeType,
      fileName,
      mode,
      model,
      apiKey,
      proxyUrl
    });

    const data = await postRequestWithTimeout(
      req.endpoint,
      req.headers,
      req.formData,
      timeoutMs,
      fetchImpl,
      { maxRetries, retryDelayMs }
    );

    const transcript = String(data?.transcript ?? data?.text ?? "").trim();
    if (!transcript) {
      throw new Error("Saaras returned an empty transcript.");
    }

    return {
      ok: true,
      mode: req.transportMode,
      model: req.model,
      transcript,
      languageCode: String(data?.language_code || "")
    };
  } catch (err) {
    return {
      ok: false,
      fallback: "manual-text",
      error: sanitizeErrorMessage(err?.message || "Saaras transcription failed.")
    };
  }
}

/**
 * Builds the JSON request parameters for Sarvam Bulbul Text-to-Speech.
 */
export function buildSarvamTtsRequest({
  text = "",
  targetLanguageCode = "en-IN",
  speaker = SARVAM_TTS_SPEAKER,
  model = SARVAM_TTS_MODEL,
  pace = 1.0,
  apiKey = "",
  proxyUrl = ""
} = {}) {
  const cleanText = String(text || "").trim().slice(0, 2500);
  if (!cleanText) {
    throw new Error("No text provided for Bulbul speech synthesis.");
  }

  const { endpoint, headers, mode: transportMode } = resolveSarvamTransport({
    apiKey,
    proxyUrl,
    defaultEndpoint: SARVAM_TTS_ENDPOINT,
    servicePath: "text-to-speech",
    includeJsonContentType: true
  });

  const body = {
    text: cleanText,
    target_language_code: targetLanguageCode || "en-IN",
    speaker: speaker || SARVAM_TTS_SPEAKER,
    model: model || SARVAM_TTS_MODEL,
    pace: Number.isFinite(Number(pace)) ? Number(pace) : 1.0,
    enable_preprocessing: true,
    output_audio_codec: "wav"
  };

  return { endpoint, headers, body, transportMode, model: body.model };
}

/**
 * Synthesizes confirmation speech via Sarvam Bulbul (`bulbul:v3`) with browser-TTS fallback metadata.
 */
export async function synthesizeWithBulbul(
  {
    text = "",
    targetLanguageCode = "en-IN",
    speaker = SARVAM_TTS_SPEAKER,
    model = SARVAM_TTS_MODEL,
    pace = 1.0,
    apiKey = "",
    proxyUrl = "",
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRetries = 1,
    retryDelayMs = DEFAULT_RETRY_DELAY_MS
  } = {},
  fetchImpl = fetch
) {
  const hasTransport = Boolean(String(apiKey || "").trim() || String(proxyUrl || "").trim());
  if (!hasTransport) {
    return {
      ok: false,
      fallback: "browser-speech",
      error: "No Sarvam key configured; falling back to local browser speech."
    };
  }

  try {
    const req = buildSarvamTtsRequest({
      text,
      targetLanguageCode,
      speaker,
      model,
      pace,
      apiKey,
      proxyUrl
    });

    const data = await postJsonWithTimeout(
      req.endpoint,
      req.headers,
      req.body,
      timeoutMs,
      fetchImpl,
      { maxRetries, retryDelayMs }
    );

    const audioBase64 = Array.isArray(data?.audios) ? String(data.audios[0] || "").trim() : "";
    if (!audioBase64) {
      throw new Error("Bulbul returned no audio payload.");
    }

    return {
      ok: true,
      mode: req.transportMode,
      model: req.model,
      mimeType: "audio/wav",
      audioBase64,
      audioDataUrl: `data:audio/wav;base64,${audioBase64}`
    };
  } catch (err) {
    return {
      ok: false,
      fallback: "browser-speech",
      error: sanitizeErrorMessage(err?.message || "Bulbul synthesis failed.")
    };
  }
}

/**
 * Tests connectivity to Sarvam 105B (or configured proxy) with a minimal prompt.
 */
export async function testSarvamConnection(
  {
    apiKey = "",
    proxyUrl = "",
    timeoutMs = 10000,
    maxRetries = 1,
    retryDelayMs = DEFAULT_RETRY_DELAY_MS
  } = {},
  fetchImpl = fetch
) {
  const startedAt = Date.now();
  const { endpoint, headers, mode } = resolveSarvamTransport({ apiKey, proxyUrl });

  const data = await postJsonWithTimeout(
    endpoint,
    headers,
    {
      model: SARVAM_MODEL,
      messages: [{ role: "user", content: 'Reply with {"status":"ok"}' }],
      temperature: 0,
      max_tokens: 32
    },
    timeoutMs,
    fetchImpl,
    { maxRetries, retryDelayMs }
  );

  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== "string" && !data?.choices) {
    throw new Error("Unexpected response shape from endpoint.");
  }

  return {
    ok: true,
    mode,
    model: SARVAM_MODEL,
    latencyMs: Date.now() - startedAt
  };
}

/**
 * Normalizes scanned field metadata so prompt & fallback matchers share consistent hints.
 */
function normalizeSafeFields(fields) {
  if (!Array.isArray(fields)) return [];
  return fields
    .filter((f) => f && typeof f.id === "string" && f.id.trim())
    .filter(
      (f) =>
        !isSensitiveText(
          `${f.label || ""} ${f.placeholder || ""} ${f.type || ""} ${f.autocomplete || ""}`
        )
    )
    .map((f) => ({
      id: f.id.trim(),
      tag: String(f.tag || "input"),
      type: String(f.type || "text"),
      label: String(f.label || f.id).trim(),
      placeholder: String(f.placeholder || "").trim(),
      ...(f.autocomplete ? { autocomplete: String(f.autocomplete).trim() } : {}),
      ...(typeof f.required === "boolean" ? { required: f.required } : {}),
      ...(Array.isArray(f.options) && f.options.length > 0 ? { options: f.options } : {})
    }));
}

/**
 * Plans form autofill using Sarvam 105B when configured, with retry/backoff,
 * strict JSON validation, and automatic local fallback on API/parse failure.
 */
export async function planFillWithSarvam(
  {
    fields = [],
    vaultEntries = [],
    profileVaultText = "",
    gapInstruction = "",
    apiKey = "",
    proxyUrl = "",
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRetries = DEFAULT_MAX_RETRIES,
    retryDelayMs = DEFAULT_RETRY_DELAY_MS
  },
  fetchImpl = fetch
) {
  const safeFields = normalizeSafeFields(fields);

  const structuredText = vaultEntriesToText(vaultEntries);
  const combinedVault = [structuredText, String(profileVaultText || "").trim()]
    .filter(Boolean)
    .join("\n")
    .trim();

  const hasTransport = Boolean(String(apiKey || "").trim() || String(proxyUrl || "").trim());
  if (!hasTransport) {
    const plan = buildLocalPreviewPlan({
      fields: safeFields,
      profileVault: combinedVault,
      gapInstruction
    });
    return { ok: true, source: "local-matcher", plan };
  }

  try {
    const { endpoint, headers, mode } = resolveSarvamTransport({ apiKey, proxyUrl });
    const payload = buildSarvamMappingPayload({
      fields: safeFields,
      profileVault: combinedVault,
      userInstruction: gapInstruction
    });

    const data = await postJsonWithTimeout(
      endpoint,
      headers,
      {
        model: SARVAM_MODEL,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: payload }
        ],
        temperature: 0.1,
        max_tokens: 1200
      },
      timeoutMs,
      fetchImpl,
      { maxRetries, retryDelayMs }
    );

    const rawContent = data?.choices?.[0]?.message?.content;
    const parsed = parseMappingResponse(rawContent);

    // Filter out any IDs that were not part of the safe scanned field list.
    const allowedFieldMap = new Map(safeFields.map((f) => [f.id, f]));
    const safeFilled = parsed.filled
      .filter((item) => allowedFieldMap.has(item.id))
      .map((item) => ({
        ...item,
        label: allowedFieldMap.get(item.id)?.label || item.id
      }));

    const filledIds = new Set(safeFilled.map((i) => i.id));
    const safeMissing = safeFields
      .filter((f) => !filledIds.has(f.id))
      .map((f) => {
        const modelMissing = parsed.missing.find((m) => m.id === f.id);
        return {
          id: f.id,
          label: f.label || f.id,
          reason: modelMissing?.reason || "Not available in Profile Vault or gap note.",
          question: modelMissing?.question || `Please provide ${f.label || f.id}.`
        };
      });

    return {
      ok: true,
      source: mode === "proxy" ? "sarvam-105b-proxy" : "sarvam-105b",
      plan: {
        filled: safeFilled,
        missing: safeMissing,
        voice_summary: parsed.voice_summary
      }
    };
  } catch (err) {
    const fallbackPlan = buildLocalPreviewPlan({
      fields: safeFields,
      profileVault: combinedVault,
      gapInstruction
    });
    return {
      ok: true,
      source: "fallback-local",
      fallbackReason: sanitizeErrorMessage(err?.message || "Sarvam request failed."),
      plan: fallbackPlan
    };
  }
}

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onInstalled.addListener(() => {
    console.info("PaniDone MV3 service worker ready.");
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg.type !== "string") {
      return false;
    }

    if (
      msg.type === "PD_TEST_CONNECTION" ||
      msg.type === "PD_PLAN_FILL" ||
      msg.type === "PD_VOICE_STT" ||
      msg.type === "PD_VOICE_TTS"
    ) {
      if (sender?.tab || (sender?.id && chrome.runtime?.id && sender.id !== chrome.runtime.id)) {
        sendResponse({ ok: false, error: "Unauthorized message sender." });
        return false;
      }
    }

    if (msg.type === "PD_TEST_CONNECTION") {
      chrome.storage.local
        .get([STORAGE_KEYS.API_KEY, STORAGE_KEYS.PROXY_URL])
        .then((stored) =>
          testSarvamConnection({
            apiKey: msg.apiKey ?? stored[STORAGE_KEYS.API_KEY] ?? "",
            proxyUrl: msg.proxyUrl ?? stored[STORAGE_KEYS.PROXY_URL] ?? ""
          })
        )
        .then((result) => sendResponse(result))
        .catch((err) => sendResponse({ ok: false, error: sanitizeErrorMessage(err?.message || "Connection test failed.") }));
      return true;
    }

    if (msg.type === "PD_PLAN_FILL") {
      chrome.storage.local
        .get([STORAGE_KEYS.VAULT_ENTRIES, STORAGE_KEYS.API_KEY, STORAGE_KEYS.PROXY_URL])
        .then((stored) =>
          planFillWithSarvam({
            fields: msg.fields,
            vaultEntries: Array.isArray(msg.vaultEntries)
              ? msg.vaultEntries
              : stored[STORAGE_KEYS.VAULT_ENTRIES] || [],
            profileVaultText: msg.profileVaultText || "",
            gapInstruction: msg.gapInstruction || "",
            apiKey: stored[STORAGE_KEYS.API_KEY] || "",
            proxyUrl: stored[STORAGE_KEYS.PROXY_URL] || ""
          })
        )
        .then((result) => sendResponse(result))
        .catch((err) => sendResponse({ ok: false, error: sanitizeErrorMessage(err?.message || "Failed to plan fill.") }));
      return true;
    }

    if (msg.type === "PD_VOICE_STT") {
      chrome.storage.local
        .get([STORAGE_KEYS.API_KEY, STORAGE_KEYS.PROXY_URL])
        .then((stored) =>
          transcribeWithSaaras({
            audioBase64: msg.audioBase64 || "",
            mimeType: msg.mimeType || "audio/webm",
            fileName: msg.fileName || "voice-note.webm",
            mode: msg.mode || "transcribe",
            apiKey: stored[STORAGE_KEYS.API_KEY] || "",
            proxyUrl: stored[STORAGE_KEYS.PROXY_URL] || ""
          })
        )
        .then((result) => sendResponse(result))
        .catch((err) => sendResponse({ ok: false, fallback: "manual-text", error: sanitizeErrorMessage(err?.message || "Saaras STT failed.") }));
      return true;
    }

    if (msg.type === "PD_VOICE_TTS") {
      chrome.storage.local
        .get([STORAGE_KEYS.API_KEY, STORAGE_KEYS.PROXY_URL])
        .then((stored) =>
          synthesizeWithBulbul({
            text: msg.text || "",
            targetLanguageCode: msg.targetLanguageCode || "en-IN",
            speaker: msg.speaker || SARVAM_TTS_SPEAKER,
            apiKey: stored[STORAGE_KEYS.API_KEY] || "",
            proxyUrl: stored[STORAGE_KEYS.PROXY_URL] || ""
          })
        )
        .then((result) => sendResponse(result))
        .catch((err) => sendResponse({ ok: false, fallback: "browser-speech", error: sanitizeErrorMessage(err?.message || "Bulbul TTS failed.") }));
      return true;
    }

    return false;
  });
}
