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
export const SARVAM_MODEL = "sarvam-105b";
export const DEFAULT_TIMEOUT_MS = 15000;

export const STORAGE_KEYS = {
  VAULT_ENTRIES: "vaultEntries",
  ONBOARDING_DISMISSED: "onboardingDismissed",
  API_KEY: "sarvamApiKey",
  PROXY_URL: "sarvamProxyUrl"
};

/**
 * Resolves the target endpoint and headers for Sarvam 105B (BYOK or optional proxy).
 * @param {{ apiKey?: string, proxyUrl?: string }} config
 * @returns {{ endpoint: string, headers: Record<string, string>, mode: "proxy"|"byok" }}
 */
export function resolveSarvamTransport({ apiKey = "", proxyUrl = "" } = {}) {
  const cleanProxy = String(proxyUrl || "").trim();
  const cleanKey = String(apiKey || "").trim();

  if (cleanProxy) {
    if (!/^https?:\/\//i.test(cleanProxy)) {
      throw new Error("Proxy URL must start with http:// or https://.");
    }
    const headers = { "Content-Type": "application/json" };
    if (cleanKey) headers["api-subscription-key"] = cleanKey;
    return { endpoint: cleanProxy, headers, mode: "proxy" };
  }

  if (!cleanKey) {
    throw new Error("No Sarvam API key or proxy URL configured.");
  }

  return {
    endpoint: SARVAM_CHAT_ENDPOINT,
    headers: {
      "Content-Type": "application/json",
      "api-subscription-key": cleanKey
    },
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

/**
 * Performs a fetch call with an explicit AbortController timeout.
 */
async function postJsonWithTimeout(url, headers, body, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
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
      throw new Error(formatSafeApiError(response.status));
    }

    return json;
  } catch (err) {
    if (err?.name === "AbortError") {
      throw new Error(`Sarvam API request timed out after ${timeoutMs}ms.`);
    }
    throw new Error(sanitizeErrorMessage(err?.message));
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Tests connectivity to Sarvam 105B (or configured proxy) with a minimal prompt.
 */
export async function testSarvamConnection(
  { apiKey = "", proxyUrl = "", timeoutMs = 10000 } = {},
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
      max_tokens: 16
    },
    timeoutMs,
    fetchImpl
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
 * Plans form autofill using Sarvam 105B when configured, with strict JSON validation
 * and automatic local fallback on API/parse failure. Never auto-submits forms.
 */
export async function planFillWithSarvam(
  {
    fields = [],
    vaultEntries = [],
    profileVaultText = "",
    gapInstruction = "",
    apiKey = "",
    proxyUrl = "",
    timeoutMs = DEFAULT_TIMEOUT_MS
  },
  fetchImpl = fetch
) {
  const safeFields = Array.isArray(fields)
    ? fields.filter((f) => !isSensitiveText(`${f?.label || ""} ${f?.placeholder || ""} ${f?.type || ""}`))
    : [];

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
      fetchImpl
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

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== "string") {
      return false;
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

    return false;
  });
}
