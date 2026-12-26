import {
  SYSTEM_PROMPT,
  buildSarvamMappingPayload,
  parseMappingResponse
} from "./prompts.js";
import {
  buildLocalPreviewPlan,
  buildAdaptiveCompanionReply,
  detectUserTone,
  isNonPersonalNameHint,
  parseGapNotes,
  parseVaultFacts,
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

export const VALID_PETS = ["panda", "dog", "cat", "bear"];

export const STORAGE_KEYS = {
  VAULT_ENTRIES: "vaultEntries",
  ONBOARDING_DISMISSED: "onboardingDismissed",
  API_KEY: "sarvamApiKey",
  PROXY_URL: "sarvamProxyUrl",
  VOICE_READBACK: "voiceReadbackEnabled",
  SELECTED_PET: "selectedPet",
  PET_SLEEPING: "petSleeping",
  COMPANION_ENABLED: "companionEnabled",
  AUTO_GREET: "autoGreetEnabled"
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

function extractSafeErrorDetail(json, rawText) {
  const candidate =
    json?.error?.message ??
    json?.detail?.message ??
    (typeof json?.detail === "string" ? json.detail : "") ??
    json?.message ??
    rawText ??
    "";
  const cleaned = sanitizeErrorMessage(candidate).replace(/\s+/g, " ").trim();
  return cleaned && cleaned !== "Request failed." ? cleaned : "";
}

/**
 * Returns generic, secret-free error messages for upstream HTTP failures.
 */
function formatSafeApiError(status, detail = "") {
  if (status === 401 || status === 403) {
    return `Sarvam API error (${status}): Authentication failed. Verify your local BYOK key.`;
  }
  if (status === 429) {
    return "Sarvam API error (429): Rate limit exceeded. Try again shortly.";
  }
  if (status >= 500) {
    return `Sarvam API error (${status}): Service temporarily unavailable.`;
  }
  return detail
    ? `Sarvam API error (${status}): ${detail}`
    : `Sarvam API error (${status}): Request rejected.`;
}

function sanitizeErrorMessage(message) {
  return String(message || "Request failed.")
    .replace(/\bsk[_-][A-Za-z0-9_-]{6,}\b/gi, "[REDACTED]")
    .replace(/\bBearer\s+[A-Za-z0-9._-]{6,}/gi, "Bearer [REDACTED]")
    .replace(/\bapi-subscription-key\s*[:=]\s*\S+/gi, "api-subscription-key: [REDACTED]")
    .slice(0, 180);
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
        const detail = extractSafeErrorDetail(json, text);
        const safeErr = new Error(formatSafeApiError(response.status, detail));
        safeErr.nonRetryable = !isRetryableStatus(response.status);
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
        lastError.nonRetryable = Boolean(err?.nonRetryable);
      }
      if (
        attempt >= maxRetries ||
        lastError.nonRetryable ||
        /Authentication failed|Request rejected|Sarvam API error \(4\d\d\)/i.test(lastError.message)
      ) {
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

const MIME_EXTENSION_MAP = {
  "audio/webm": "webm",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/wave": "wav",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/ogg": "ogg",
  "audio/opus": "ogg",
  "audio/mp4": "m4a",
  "audio/m4a": "m4a",
  "audio/aac": "aac",
  "audio/flac": "flac"
};

function normalizeAudioMeta(mimeType = "audio/webm", fileName = "voice-note.webm") {
  const baseMime = String(mimeType || "audio/webm").split(";")[0].trim().toLowerCase() || "audio/webm";
  const safeMime = MIME_EXTENSION_MAP[baseMime] ? baseMime : "audio/webm";
  const ext = MIME_EXTENSION_MAP[safeMime] || "webm";
  const cleanName = String(fileName || `voice-note.${ext}`).replace(/[^A-Za-z0-9._-]/g, "_");
  const safeName = cleanName.includes(".") ? cleanName.replace(/\.[^.]+$/, `.${ext}`) : `${cleanName}.${ext}`;
  return { safeMime, safeName };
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
  if (binary.length === 0) {
    throw new Error("Audio recording was empty. Speak slightly longer and try again.");
  }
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

  const { safeMime, safeName } = normalizeAudioMeta(mimeType, fileName);
  const blob = base64ToBlob(audioBase64, safeMime);
  const formData = new FormData();
  formData.append("file", blob, safeName);
  formData.append("model", String(model || SARVAM_STT_MODEL).trim());
  formData.append("mode", String(mode || "transcribe").trim());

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
  targetLanguageCode = "",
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

  const resolvedLang =
    String(targetLanguageCode || "").trim() ||
    (/[\u0C00-\u0C7F]/.test(cleanText) ? "te-IN" : "en-IN");

  const { endpoint, headers, mode: transportMode } = resolveSarvamTransport({
    apiKey,
    proxyUrl,
    defaultEndpoint: SARVAM_TTS_ENDPOINT,
    servicePath: "text-to-speech",
    includeJsonContentType: true
  });

  const body = {
    text: cleanText,
    target_language_code: resolvedLang,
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
    targetLanguageCode = "",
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
    pet = "panda",
    situation = "",
    apiKey = "",
    proxyUrl = "",
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRetries = DEFAULT_MAX_RETRIES,
    retryDelayMs = DEFAULT_RETRY_DELAY_MS
  },
  fetchImpl = fetch
) {
  const safeFields = normalizeSafeFields(fields);
  const safePet = VALID_PETS.includes(pet) ? pet : "panda";
  const detectedTone = detectUserTone(gapInstruction);
  const resolvedSituation = situation || (safeFields.length >= 6 ? "long-form" : "standard");

  const structuredText = vaultEntriesToText(vaultEntries);
  const combinedVault = [structuredText, String(profileVaultText || "").trim()]
    .filter(Boolean)
    .join("\n")
    .trim();

  const hasTransport = Boolean(String(apiKey || "").trim() || String(proxyUrl || "").trim());
  if (!hasTransport || safeFields.length === 0) {
    const plan = buildLocalPreviewPlan({
      fields: safeFields,
      profileVault: combinedVault,
      gapInstruction,
      pet: safePet,
      situation: resolvedSituation
    });
    return { ok: true, source: "local-matcher", plan };
  }

  try {
    const { endpoint, headers, mode } = resolveSarvamTransport({ apiKey, proxyUrl });
    const payload = buildSarvamMappingPayload({
      fields: safeFields,
      profileVault: combinedVault,
      userInstruction: gapInstruction,
      pet: safePet,
      situation: resolvedSituation,
      tone: detectedTone
    });

    const messages = [
      { role: "system", content: String(SYSTEM_PROMPT).trim() },
      { role: "user", content: String(payload).trim() }
    ].filter((m) => m.role && m.content);

    const data = await postJsonWithTimeout(
      endpoint,
      headers,
      {
        model: SARVAM_MODEL,
        messages,
        temperature: 0.2,
        max_tokens: 4096
      },
      timeoutMs,
      fetchImpl,
      { maxRetries, retryDelayMs }
    );

    const message = data?.choices?.[0]?.message || {};
    let parsed = null;
    const primaryText = typeof message.content === "string" ? message.content : "";
    const reasoningText = typeof message.reasoning_content === "string" ? message.reasoning_content : "";
    try {
      parsed = parseMappingResponse(primaryText);
    } catch (primaryErr) {
      if (reasoningText.trim()) {
        parsed = parseMappingResponse(reasoningText);
      } else {
        throw primaryErr;
      }
    }

    const localPlan = buildLocalPreviewPlan({
      fields: safeFields,
      profileVault: combinedVault,
      gapInstruction,
      pet: safePet,
      situation: resolvedSituation
    });

    // Filter out any IDs that were not part of the safe scanned field list, low confidence, or cross-field bleed.
    const allowedFieldMap = new Map(safeFields.map((f) => [f.id, f]));
    const { pairs: gapPairs } = parseGapNotes(gapInstruction);
    const vaultFacts = parseVaultFacts(combinedVault);
    const cleanGapText = String(gapInstruction || "").trim().toLowerCase();
    const personalNameVals = new Set(
      [
        vaultFacts.name,
        ...gapPairs.filter((p) => p.key === "name" || p.key === "full name").map((p) => p.value)
      ]
        .filter(Boolean)
        .map((v) => String(v).trim().toLowerCase())
    );

    const modelFilled = parsed.filled
      .filter((item) => {
        if (!allowedFieldMap.has(item.id) || item.confidence < 0.6) return false;
        const field = allowedFieldMap.get(item.id);
        const labelHint = `${field?.label || ""} ${field?.placeholder || ""}`.toLowerCase();
        const valNorm = String(item.value || "").trim().toLowerCase();

        // Prevent raw spoken sentence from bleeding into non-textarea fields.
        if (
          field?.tag !== "textarea" &&
          field?.tag !== "contenteditable" &&
          gapPairs.length > 0 &&
          valNorm === cleanGapText
        ) {
          return false;
        }
        // Prevent personal name from bleeding into Company Name / Father's Name / Project Name unless explicitly stated.
        if (
          isNonPersonalNameHint(labelHint) &&
          personalNameVals.has(valNorm) &&
          !gapPairs.some((p) => labelHint.includes(p.key) && p.key !== "name")
        ) {
          return false;
        }
        return true;
      })
      .map((item) => ({
        ...item,
        label: allowedFieldMap.get(item.id)?.label || item.id
      }));

    if (modelFilled.length === 0 && localPlan.filled.length > 0) {
      return {
        ok: true,
        source: "fallback-local",
        fallbackReason: "Model returned empty fills; applied local field matcher.",
        plan: localPlan
      };
    }

    // Merge explicit gap/voice matches if the model missed them.
    const safeFilled = [...modelFilled];
    const modelFilledIds = new Set(safeFilled.map((i) => i.id));
    for (const localItem of localPlan.filled) {
      if (localItem.source === "gap" && !modelFilledIds.has(localItem.id)) {
        safeFilled.push(localItem);
        modelFilledIds.add(localItem.id);
      }
    }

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

    const fallbackAdaptive = buildAdaptiveCompanionReply({
      pet: safePet,
      fieldsCount: safeFields.length,
      filled: safeFilled,
      filledCount: safeFilled.length,
      missing: safeMissing,
      situation: resolvedSituation,
      userText: gapInstruction
    });

    const hasCustomLine =
      parsed.companionLine && parsed.companionLine !== parsed.voice_summary;

    return {
      ok: true,
      source: mode === "proxy" ? "sarvam-105b-proxy" : "sarvam-105b",
      plan: {
        filled: safeFilled,
        fills: safeFilled,
        missing: safeMissing,
        voice_summary: parsed.voice_summary,
        companionMood: parsed.companionMood || fallbackAdaptive.companionMood,
        companionLine: hasCustomLine ? parsed.companionLine : fallbackAdaptive.companionLine
      }
    };
  } catch (err) {
    const fallbackPlan = buildLocalPreviewPlan({
      fields: safeFields,
      profileVault: combinedVault,
      gapInstruction,
      pet: safePet,
      situation: resolvedSituation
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

    const isSameExtension =
      !sender?.id || !chrome.runtime?.id || sender.id === chrome.runtime.id;

    // Test connection remains strictly extension-UI only (never callable from tab content scripts).
    if (msg.type === "PD_TEST_CONNECTION") {
      if (sender?.tab || !isSameExtension) {
        sendResponse({ ok: false, error: "Unauthorized message sender." });
        return false;
      }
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

    if (msg.type === "PD_GET_COMPANION_PREFS") {
      if (!isSameExtension) {
        sendResponse({ ok: false, error: "Unauthorized message sender." });
        return false;
      }
      chrome.storage.local
        .get([
          STORAGE_KEYS.SELECTED_PET,
          STORAGE_KEYS.PET_SLEEPING,
          STORAGE_KEYS.COMPANION_ENABLED,
          STORAGE_KEYS.VOICE_READBACK,
          STORAGE_KEYS.AUTO_GREET,
          STORAGE_KEYS.VAULT_ENTRIES
        ])
        .then((stored) => {
          const entries = Array.isArray(stored[STORAGE_KEYS.VAULT_ENTRIES])
            ? stored[STORAGE_KEYS.VAULT_ENTRIES]
            : [];
          const nameEntry = entries.find(
            (e) =>
              e &&
              e.enabled !== false &&
              /^(full\s*)?name$/i.test(String(e.label || "").trim()) &&
              !isSensitiveText(e.value)
          );
          const greetingName = nameEntry
            ? String(nameEntry.value || "").trim().split(/\s+/)[0].slice(0, 24)
            : "";
          sendResponse({
            ok: true,
            selectedPet: VALID_PETS.includes(stored[STORAGE_KEYS.SELECTED_PET])
              ? stored[STORAGE_KEYS.SELECTED_PET]
              : null,
            resolvedPet: VALID_PETS.includes(stored[STORAGE_KEYS.SELECTED_PET])
              ? stored[STORAGE_KEYS.SELECTED_PET]
              : "panda",
            petSleeping: Boolean(stored[STORAGE_KEYS.PET_SLEEPING]),
            companionEnabled: stored[STORAGE_KEYS.COMPANION_ENABLED] !== false,
            voiceReadbackEnabled: stored[STORAGE_KEYS.VOICE_READBACK] !== false,
            autoGreetEnabled: Boolean(stored[STORAGE_KEYS.AUTO_GREET]),
            greetingName
          });
        })
        .catch(() => sendResponse({ ok: false, error: "Failed to load companion preferences." }));
      return true;
    }

    if (msg.type === "PD_SET_COMPANION_PREFS") {
      if (!isSameExtension) {
        sendResponse({ ok: false, error: "Unauthorized message sender." });
        return false;
      }
      const updates = {};
      if (VALID_PETS.includes(msg.selectedPet)) {
        updates[STORAGE_KEYS.SELECTED_PET] = msg.selectedPet;
      }
      if (typeof msg.petSleeping === "boolean") {
        updates[STORAGE_KEYS.PET_SLEEPING] = msg.petSleeping;
      }
      if (typeof msg.companionEnabled === "boolean") {
        updates[STORAGE_KEYS.COMPANION_ENABLED] = msg.companionEnabled;
      }
      if (typeof msg.autoGreetEnabled === "boolean") {
        updates[STORAGE_KEYS.AUTO_GREET] = msg.autoGreetEnabled;
      }

      chrome.storage.local
        .set(updates)
        .then(() =>
          chrome.storage.local.get([
            STORAGE_KEYS.SELECTED_PET,
            STORAGE_KEYS.PET_SLEEPING,
            STORAGE_KEYS.COMPANION_ENABLED,
            STORAGE_KEYS.VOICE_READBACK,
            STORAGE_KEYS.AUTO_GREET
          ])
        )
        .then((stored) => {
          const prefs = {
            selectedPet: VALID_PETS.includes(stored[STORAGE_KEYS.SELECTED_PET])
              ? stored[STORAGE_KEYS.SELECTED_PET]
              : null,
            resolvedPet: VALID_PETS.includes(stored[STORAGE_KEYS.SELECTED_PET])
              ? stored[STORAGE_KEYS.SELECTED_PET]
              : "panda",
            petSleeping: Boolean(stored[STORAGE_KEYS.PET_SLEEPING]),
            companionEnabled: stored[STORAGE_KEYS.COMPANION_ENABLED] !== false,
            voiceReadbackEnabled: stored[STORAGE_KEYS.VOICE_READBACK] !== false,
            autoGreetEnabled: Boolean(stored[STORAGE_KEYS.AUTO_GREET])
          };
          // Broadcast updated pet/sleep/visibility state to active tab if available.
          if (chrome.tabs?.query && chrome.tabs?.sendMessage) {
            chrome.tabs
              .query({ active: true, currentWindow: true })
              .then(([tab]) => {
                if (tab?.id) {
                  return chrome.tabs.sendMessage(tab.id, { type: "PD_COMPANION_SYNC", prefs }).catch(() => {});
                }
                return null;
              })
              .catch(() => {});
          }
          sendResponse({ ok: true, prefs });
        })
        .catch(() => sendResponse({ ok: false, error: "Failed to save companion preferences." }));
      return true;
    }

    if (msg.type === "PD_OPEN_PANEL") {
      if (!isSameExtension) {
        sendResponse({ ok: false, error: "Unauthorized message sender." });
        return false;
      }
      Promise.resolve()
        .then(() => chrome.action?.openPopup?.())
        .then(() => sendResponse({ ok: true, opened: true }))
        .catch(() =>
          sendResponse({
            ok: true,
            opened: false,
            tip: "Click the PaniDone icon in your Chrome toolbar to open Profile Vault & Settings."
          })
        );
      return true;
    }

    if (msg.type === "PD_PLAN_FILL") {
      if (!isSameExtension) {
        sendResponse({ ok: false, error: "Unauthorized message sender." });
        return false;
      }
      const fromTab = Boolean(sender?.tab);
      chrome.storage.local
        .get([
          STORAGE_KEYS.VAULT_ENTRIES,
          STORAGE_KEYS.API_KEY,
          STORAGE_KEYS.PROXY_URL,
          STORAGE_KEYS.SELECTED_PET
        ])
        .then((stored) =>
          planFillWithSarvam({
            fields: msg.fields,
            vaultEntries:
              !fromTab && Array.isArray(msg.vaultEntries)
                ? msg.vaultEntries
                : stored[STORAGE_KEYS.VAULT_ENTRIES] || [],
            profileVaultText: fromTab ? "" : msg.profileVaultText || "",
            gapInstruction: msg.gapInstruction || "",
            pet: VALID_PETS.includes(stored[STORAGE_KEYS.SELECTED_PET])
              ? stored[STORAGE_KEYS.SELECTED_PET]
              : "panda",
            situation: typeof msg.situation === "string" ? msg.situation : "",
            apiKey: stored[STORAGE_KEYS.API_KEY] || "",
            proxyUrl: stored[STORAGE_KEYS.PROXY_URL] || ""
          })
        )
        .then((result) => sendResponse(result))
        .catch((err) => sendResponse({ ok: false, error: sanitizeErrorMessage(err?.message || "Failed to plan fill.") }));
      return true;
    }

    if (msg.type === "PD_VOICE_STT") {
      if (!isSameExtension) {
        sendResponse({ ok: false, error: "Unauthorized message sender." });
        return false;
      }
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
      if (!isSameExtension) {
        sendResponse({ ok: false, error: "Unauthorized message sender." });
        return false;
      }
      chrome.storage.local
        .get([STORAGE_KEYS.API_KEY, STORAGE_KEYS.PROXY_URL])
        .then((stored) =>
          synthesizeWithBulbul({
            text: msg.text || "",
            targetLanguageCode: msg.targetLanguageCode || "",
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
