import {
  GEMINI_DEFAULT_MODEL,
  MISSING_GEMINI_KEY_ERROR,
  normalizeGeminiModel,
  parseAnswerPreferences,
  buildGeminiMappingRequestBody,
  buildGeminiScreenshotRequestBody,
  buildGeminiDocumentImportBody,
  extractGeminiResponseText,
  parseMappingResponse,
  parseScreenshotResponse,
  parseDocumentImportResponse
} from "./prompts.js";
import {
  NOT_IN_RESUME_MARKER,
  buildLocalPreviewPlan,
  buildResumeMemory,
  detectTextLanguage,
  isNonPersonalNameHint,
  isSensitiveText,
  parseGapNotes,
  parseVaultFacts,
  repairRoleGroundingDraft,
  validateGroundedFieldValue,
  vaultEntriesToText
} from "./matcher.js";

export const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
export const GEMINI_MODEL = GEMINI_DEFAULT_MODEL;
export { MISSING_GEMINI_KEY_ERROR };
export const DEFAULT_PROXY_URL = "";
export const DEFAULT_TIMEOUT_MS = 12000;
export const DEFAULT_MAX_RETRIES = 1;
export const DEFAULT_RETRY_DELAY_MS = 300;

export const STORAGE_KEYS = {
  VAULT_ENTRIES: "vaultEntries",
  ONBOARDING_DISMISSED: "onboardingDismissed",
  ONBOARDING_SEEN: "pd_onboarding_seen",
  ONBOARDING_COMPLETED: "onboardingCompleted",
  API_KEY: "geminiApiKey",
  PROXY_URL: "geminiProxyUrl",
  MODEL: "geminiModel",
  TONE: "draftTone"
};

/**
 * Redacts API keys, tokens, and header credentials before surfacing any error message.
 */
export function sanitizeErrorMessage(message) {
  return String(message || "Request failed.")
    .replace(/\bAIza[A-Za-z0-9_-]{8,}\b/g, "[REDACTED]")
    .replace(/\bsk[_-][A-Za-z0-9_-]{6,}\b/gi, "[REDACTED]")
    .replace(/\bghp_[A-Za-z0-9]{8,}\b/g, "[REDACTED]")
    .replace(/\bBearer\s+[A-Za-z0-9._-]{6,}/gi, "Bearer [REDACTED]")
    .replace(/\bx-goog-api-key\s*[:=]\s*\S+/gi, "x-goog-api-key: [REDACTED]")
    .replace(/("?(?:api[_-]?key|authorization|token|secret)"?\s*[:=]\s*"?)[^"\s,}]+/gi, "$1[REDACTED]")
    .replace(/([?&]key=)[^&\s]+/gi, "$1[REDACTED]");
}

/**
 * Resolves the Gemini `generateContent` endpoint and headers for BYOK or optional proxy.
 * @param {{ apiKey?: string, proxyUrl?: string, model?: string }} config
 */
export function resolveGeminiTransport({
  apiKey = "",
  proxyUrl = "",
  model = GEMINI_MODEL
} = {}) {
  const cleanProxy = String(proxyUrl || "").trim();
  const cleanKey = String(apiKey || "").trim();
  const { model: cleanModel } = normalizeGeminiModel(model);

  if (cleanProxy) {
    if (
      !/^https:\/\//i.test(cleanProxy) &&
      !/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/i.test(cleanProxy)
    ) {
      throw new Error("Proxy URL must use https:// (or localhost for local development).");
    }
    const headers = { "Content-Type": "application/json" };
    if (cleanKey) headers["x-goog-api-key"] = cleanKey;
    return {
      endpoint: cleanProxy,
      headers,
      mode: "proxy",
      model: cleanModel
    };
  }

  if (!cleanKey) {
    throw new Error(MISSING_GEMINI_KEY_ERROR);
  }

  return {
    endpoint: `${GEMINI_API_BASE}/${encodeURIComponent(cleanModel)}:generateContent`,
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": cleanKey
    },
    mode: "byok",
    model: cleanModel
  };
}

function extractSafeErrorDetail(json, rawText) {
  const candidate =
    json?.error?.message ??
    json?.message ??
    rawText ??
    "";
  const cleaned = sanitizeErrorMessage(candidate).replace(/\s+/g, " ").trim();
  return cleaned && cleaned !== "Request failed." ? cleaned.slice(0, 180) : "";
}

function formatSafeApiError(status, detail = "") {
  if (
    status === 404 ||
    /\b(no\s+longer\s+available|deprecated|not\s+found\s+for\s+API\s+version)\b/i.test(detail)
  ) {
    return `Gemini API error (${status}): Model unavailable or deprecated. Switch to ${GEMINI_MODEL} in Settings.`;
  }
  if (status === 400 && detail) {
    return `Gemini API error (400): ${detail}`;
  }
  if (status === 401 || status === 403) {
    return `Gemini API error (${status}): Invalid or unauthorized BYOK key.`;
  }
  if (status === 429) {
    return "Gemini API error (429): Rate limit exceeded. Try again shortly.";
  }
  if (status >= 500) {
    return `Gemini API error (${status}): Service temporarily unavailable.`;
  }
  return detail
    ? `Gemini API error (${status}): ${detail}`
    : `Gemini API error (${status}): Request rejected.`;
}

function isRetryableStatus(status) {
  return status === 429 || (status >= 500 && status <= 599);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function postJsonWithTimeout(
  url,
  headers,
  body,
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
        const detail = extractSafeErrorDetail(json, text);
        const safeErr = new Error(formatSafeApiError(response.status, detail));
        safeErr.nonRetryable = !isRetryableStatus(response.status);
        if (isRetryableStatus(response.status) && attempt < maxRetries) {
          lastError = safeErr;
          if (retryDelayMs > 0) await sleep(retryDelayMs * 2 ** attempt);
          continue;
        }
        throw safeErr;
      }

      return json;
    } catch (err) {
      if (err?.name === "AbortError") {
        lastError = new Error(`Gemini request timed out after ${timeoutMs}ms.`);
      } else {
        lastError = new Error(sanitizeErrorMessage(err?.message));
        lastError.nonRetryable = Boolean(err?.nonRetryable);
      }
      if (attempt >= maxRetries || lastError.nonRetryable) {
        throw lastError;
      }
      if (retryDelayMs > 0) await sleep(retryDelayMs * 2 ** attempt);
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError || new Error("Gemini API request failed.");
}

/**
 * Verifies Gemini BYOK key or proxy connectivity via a lightweight ping.
 */
export async function testGeminiConnection(
  { apiKey = "", proxyUrl = "", model = GEMINI_MODEL, timeoutMs = DEFAULT_TIMEOUT_MS } = {},
  fetchImpl = fetch
) {
  const { endpoint, headers, mode, model: resolvedModel } = resolveGeminiTransport({
    apiKey,
    proxyUrl,
    model
  });

  const startedAt = Date.now();
  const data = await postJsonWithTimeout(
    endpoint,
    headers,
    {
      contents: [{ role: "user", parts: [{ text: "Reply with OK." }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 16 }
    },
    timeoutMs,
    fetchImpl,
    { maxRetries: 0 }
  );

  const text = extractGeminiResponseText(data);
  if (!text && !Array.isArray(data?.candidates)) {
    throw new Error("Unexpected response shape from Gemini endpoint.");
  }

  return {
    ok: true,
    mode,
    model: resolvedModel,
    latencyMs: Date.now() - startedAt
  };
}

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
 * Fast `<20s` form planner: populates Verified Vault Facts locally first, then optionally calls
 * Gemini BYOK only for missing/open-ended fields or targeted answer regeneration.
 */
export async function planFillWithGemini(
  {
    fields = [],
    vaultEntries = [],
    profileVaultText = "",
    gapInstruction = "",
    tone = "concise",
    answerPreferences = null,
    existingFills = [],
    targetFieldId = "",
    forceGemini = false,
    apiKey = "",
    proxyUrl = "",
    model = GEMINI_MODEL,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRetries = DEFAULT_MAX_RETRIES,
    retryDelayMs = DEFAULT_RETRY_DELAY_MS
  } = {},
  fetchImpl = fetch
) {
  const safeFields = normalizeSafeFields(fields);
  const safeFieldIdSet = new Set(safeFields.map((f) => f.id));
  const safeExistingFills = Array.isArray(existingFills)
    ? existingFills
        .filter(
          (item) =>
            item &&
            typeof item.id === "string" &&
            safeFieldIdSet.has(item.id) &&
            item.value != null &&
            String(item.value).trim() !== "" &&
            !isSensitiveText(item.value)
        )
        .map((item) => ({
          id: item.id,
          value: String(item.value).trim(),
          trust: item.trust === "verified" ? "verified" : "draft",
          source: item.source || "draft"
        }))
    : [];

  const structuredText = vaultEntriesToText(vaultEntries);
  const combinedVault = [structuredText, String(profileVaultText || "").trim()]
    .filter(Boolean)
    .join("\n")
    .trim();

  const resolvedPrefs = parseAnswerPreferences({
    tone,
    customInstructions: gapInstruction,
    answerPreferences
  });

  const localPlan = buildLocalPreviewPlan({
    fields: safeFields,
    profileVault: combinedVault,
    vaultEntries,
    gapInstruction: resolvedPrefs.customInstructions,
    existingFills: safeExistingFills
  });

  const needsGeminiDraft =
    Boolean(targetFieldId) ||
    forceGemini ||
    localPlan.missing.length > 0 ||
    (Boolean(resolvedPrefs.customInstructions) &&
      parseGapNotes(resolvedPrefs.customInstructions).pairs.length === 0);

  const hasTransport = Boolean(String(apiKey || "").trim() || String(proxyUrl || "").trim());

  if (safeFields.length === 0 || !needsGeminiDraft) {
    return {
      ok: true,
      source: "vault-local",
      plan: localPlan
    };
  }

  if (!hasTransport) {
    if (Boolean(targetFieldId) || forceGemini) {
      return {
        ok: false,
        missingApiKey: true,
        error: MISSING_GEMINI_KEY_ERROR,
        plan: localPlan
      };
    }
    return {
      ok: true,
      source: "vault-local",
      missingApiKey: true,
      error: MISSING_GEMINI_KEY_ERROR,
      plan: localPlan
    };
  }

  try {
    const { endpoint, headers, mode, model: resolvedModel } = resolveGeminiTransport({
      apiKey,
      proxyUrl,
      model
    });

    const targetIds = targetFieldId
      ? new Set([targetFieldId])
      : new Set(localPlan.missing.map((m) => m.id));
    const fieldsForGemini =
      targetIds.size > 0 ? safeFields.filter((f) => targetIds.has(f.id)) : safeFields;

    const reqBody = buildGeminiMappingRequestBody({
      fields: fieldsForGemini,
      profileVault: combinedVault,
      userInstruction: resolvedPrefs.customInstructions,
      tone: resolvedPrefs.tone,
      answerPreferences: resolvedPrefs,
      existingFills: safeExistingFills,
      targetFieldId
    });

    const data = await postJsonWithTimeout(
      endpoint,
      headers,
      reqBody,
      timeoutMs,
      fetchImpl,
      { maxRetries, retryDelayMs }
    );

    const rawText = extractGeminiResponseText(data);
    const parsed = parseMappingResponse(rawText);

    const allowedFieldMap = new Map(safeFields.map((f) => [f.id, f]));
    const vaultFacts = parseVaultFacts(combinedVault);
    const { pairs: gapPairs } = parseGapNotes(gapInstruction);
    const personalNameVals = new Set(
      [
        vaultFacts.name,
        ...gapPairs.filter((p) => p.key === "name" || p.key === "full name").map((p) => p.value)
      ]
        .filter(Boolean)
        .map((v) => String(v).trim().toLowerCase())
    );

    const resumeMemory = buildResumeMemory(combinedVault);
    const rejectedReasons = new Map();
    const geminiItems = [];
    for (const item of parsed.filled) {
      if (!allowedFieldMap.has(item.id) || item.confidence < 0.55) continue;
      if (isSensitiveText(item.value)) continue;
      const field = allowedFieldMap.get(item.id);
      const labelHint = `${field?.label || ""} ${field?.placeholder || ""}`.toLowerCase();
      const valNorm = String(item.value || "").trim().toLowerCase();
      if (
        isNonPersonalNameHint(labelHint) &&
        personalNameVals.has(valNorm) &&
        !gapPairs.some((p) => labelHint.includes(p.key) && p.key !== "name")
      ) {
        continue;
      }
      const fieldLabel = field?.label || item.id;
      const groundingCheck = validateGroundedFieldValue({
        label: fieldLabel,
        value: item.value,
        resumeMemory,
        userInstruction: gapInstruction
      });
      if (!groundingCheck.grounded) {
        rejectedReasons.set(item.id, groundingCheck.reason || NOT_IN_RESUME_MARKER);
        continue;
      }
      geminiItems.push({
        id: item.id,
        label: fieldLabel,
        value: groundingCheck.value,
        confidence: item.confidence,
        source: "gemini",
        trust: "draft",
        sourceLang: detectTextLanguage(groundingCheck.value),
        detectedLang: detectTextLanguage(groundingCheck.value)
      });
    }

    // Merge: when regenerating targetFieldId, preserve existing user edits on all other fields;
    // otherwise prefer Verified Vault facts for untouched fields and merge Gemini drafts.
    const existingById = new Map(safeExistingFills.map((item) => [item.id, item]));
    const mergedById = new Map();
    for (const localItem of localPlan.filled) {
      if (targetFieldId && localItem.id === targetFieldId) continue;
      if (targetFieldId && existingById.has(localItem.id)) {
        const edited = existingById.get(localItem.id);
        mergedById.set(localItem.id, {
          ...localItem,
          value: edited.value,
          trust: edited.trust || localItem.trust,
          source: edited.source || localItem.source
        });
      } else {
        mergedById.set(localItem.id, localItem);
      }
    }
    if (targetFieldId) {
      for (const prevItem of safeExistingFills) {
        if (prevItem.id !== targetFieldId && !mergedById.has(prevItem.id)) {
          mergedById.set(prevItem.id, {
            ...prevItem,
            label: allowedFieldMap.get(prevItem.id)?.label || prevItem.id
          });
        }
      }
    }
    for (const draftItem of geminiItems) {
      if (targetFieldId && draftItem.id !== targetFieldId) continue;
      if (!mergedById.has(draftItem.id) || targetFieldId === draftItem.id) {
        mergedById.set(draftItem.id, draftItem);
      }
    }

    const combinedFilled = safeFields
      .filter((f) => mergedById.has(f.id))
      .map((f) => mergedById.get(f.id));

    const filledIds = new Set(combinedFilled.map((i) => i.id));
    const combinedMissing = safeFields
      .filter((f) => !filledIds.has(f.id))
      .map((f) => {
        const modelMissing = parsed.missing.find((m) => m.id === f.id);
        return {
          id: f.id,
          label: f.label || f.id,
          reason: rejectedReasons.get(f.id) || modelMissing?.reason || NOT_IN_RESUME_MARKER,
          question: modelMissing?.question || `Enter or draft "${f.label || f.id}".`
        };
      });

    const verifiedFacts = combinedFilled.filter((i) => i.trust === "verified");
    const llmDrafts = combinedFilled.filter((i) => i.trust !== "verified");

    return {
      ok: true,
      source: mode === "proxy" ? "gemini-proxy" : "gemini-byok",
      model: resolvedModel,
      plan: {
        filled: combinedFilled,
        fills: combinedFilled,
        verifiedFacts,
        llmDrafts,
        missing: combinedMissing,
        summary:
          parsed.summary ||
          `${verifiedFacts.length} verified, ${llmDrafts.length} Gemini draft(s); ${combinedMissing.length} missing.`
      }
    };
  } catch (err) {
    return {
      ok: true,
      source: "fallback-local",
      fallbackReason: sanitizeErrorMessage(err?.message || "Gemini drafting unavailable."),
      plan: localPlan
    };
  }
}

/**
 * Single visible screenshot fallback for blocked pages or forms inside iframes.
 * Captures one frame and extracts questions + draft answers into the scrollable panel for Copy & Paste.
 */
export async function captureAndExtractQuestions(
  {
    imageDataUrl = "",
    vaultEntries = [],
    profileVaultText = "",
    userInstruction = "",
    tone = "concise",
    answerPreferences = null,
    apiKey = "",
    proxyUrl = "",
    model = GEMINI_MODEL,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRetries = DEFAULT_MAX_RETRIES,
    retryDelayMs = DEFAULT_RETRY_DELAY_MS
  } = {},
  fetchImpl = fetch
) {
  const structuredText = vaultEntriesToText(vaultEntries);
  const combinedVault = [structuredText, String(profileVaultText || "").trim()]
    .filter(Boolean)
    .join("\n")
    .trim();

  const hasTransport = Boolean(String(apiKey || "").trim() || String(proxyUrl || "").trim());
  if (!hasTransport) {
    return {
      ok: false,
      missingApiKey: true,
      fallback: "vault-snippets",
      error: MISSING_GEMINI_KEY_ERROR,
      questions: vaultEntries
        .filter((e) => e && e.enabled !== false && e.value && !isSensitiveText(`${e.label} ${e.value}`))
        .map((e) => ({ label: e.label, draft: e.value, needsReview: false }))
    };
  }

  const dataUrlMatch = String(imageDataUrl || "").match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
  const mimeType = dataUrlMatch ? dataUrlMatch[1] : "image/png";
  const imageBase64 = dataUrlMatch ? dataUrlMatch[2] : String(imageDataUrl || "").trim();

  if (!imageBase64) {
    return { ok: false, error: "Could not capture visible tab screenshot.", questions: [] };
  }

  try {
    const { endpoint, headers, mode, model: resolvedModel } = resolveGeminiTransport({
      apiKey,
      proxyUrl,
      model
    });

    const reqBody = buildGeminiScreenshotRequestBody({
      imageBase64,
      mimeType,
      profileVault: combinedVault,
      userInstruction,
      tone,
      answerPreferences
    });

    const data = await postJsonWithTimeout(
      endpoint,
      headers,
      reqBody,
      timeoutMs,
      fetchImpl,
      { maxRetries, retryDelayMs }
    );

    const parsed = parseScreenshotResponse(extractGeminiResponseText(data));
    const resumeMemory = buildResumeMemory(combinedVault);
    const safeQuestions = parsed.questions
      .filter((q) => !isSensitiveText(`${q.label} ${q.draft}`))
      .map((q) => {
        const checked = validateGroundedFieldValue({
          label: q.label,
          value: q.draft,
          resumeMemory,
          userInstruction
        });
        if (!checked.grounded) {
          return {
            ...q,
            draft: NOT_IN_RESUME_MARKER,
            needsReview: true,
            groundingAdjusted: true,
            sourceLang: "en",
            detectedLang: "en"
          };
        }
        const finalDraft = checked.repaired ? checked.value : q.draft;
        const lang = detectTextLanguage(finalDraft);
        return checked.repaired
          ? { ...q, draft: finalDraft, needsReview: true, groundingAdjusted: true, sourceLang: lang, detectedLang: lang }
          : { ...q, sourceLang: lang, detectedLang: lang };
      });

    return {
      ok: true,
      source: mode === "proxy" ? "gemini-proxy" : "gemini-byok",
      model: resolvedModel,
      questions: safeQuestions,
      summary: parsed.summary
    };
  } catch (err) {
    return {
      ok: false,
      error: sanitizeErrorMessage(err?.message || "Screenshot extraction failed."),
      questions: []
    };
  }
}

/**
 * Extracts non-sensitive profile facts from an uploaded résumé/document using Gemini BYOK,
 * falling back deterministically for plain text when offline/unconfigured.
 */
export async function extractProfileFromDocument(
  {
    textContent = "",
    fileBase64 = "",
    mimeType = "text/plain",
    apiKey = "",
    proxyUrl = "",
    model = GEMINI_MODEL,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRetries = DEFAULT_MAX_RETRIES,
    retryDelayMs = DEFAULT_RETRY_DELAY_MS
  } = {},
  fetchImpl = fetch
) {
  const cleanText = String(textContent || "").trim();
  const cleanB64 = String(fileBase64 || "").replace(/^data:[^;]+;base64,/i, "").trim();

  if (!cleanText && !cleanB64) {
    return { ok: false, error: "Please upload a file or paste text first.", entries: [] };
  }

  const localExtractFromText = (rawText) => {
    const facts = parseVaultFacts(rawText);
    const ordered = [];
    const seen = new Set();
    const pushIfSafe = (label, value) => {
      const cleanLbl = String(label || "").trim();
      const cleanVal = String(value || "").trim();
      if (!cleanLbl || !cleanVal) return;
      if (isSensitiveText(`${cleanLbl} ${cleanVal}`)) return;
      const key = cleanLbl.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      const lang = detectTextLanguage(cleanVal);
      ordered.push({ label: cleanLbl, value: cleanVal, sourceLang: lang, detectedLang: lang });
    };

    for (const pair of facts._customPairs || []) {
      const title = pair.key.replace(/\b\w/g, (c) => c.toUpperCase());
      pushIfSafe(title, pair.value);
    }
    if (facts.name) pushIfSafe("Name", facts.name);
    if (facts.age) pushIfSafe("Age", facts.age);
    if (facts.email) pushIfSafe("Email", facts.email);
    if (facts.phone) pushIfSafe("Phone", facts.phone);
    if (facts.headline) pushIfSafe("Headline", facts.headline);
    if (facts.targetRole) pushIfSafe("Target Role", facts.targetRole);
    if (facts.futureGoals) pushIfSafe("Future Goals", facts.futureGoals);
    if (facts.education) pushIfSafe("College", facts.education);
    if (facts.certifications) pushIfSafe("Certifications", facts.certifications);
    if (facts.experience) pushIfSafe("Experience", facts.experience);
    if (facts.role) pushIfSafe("Role", facts.role);
    if (facts.skills) pushIfSafe("Skills", facts.skills);
    if (facts.projects) pushIfSafe("Projects", facts.projects);
    if (facts.links) pushIfSafe("Links", facts.links);
    if (facts.location) pushIfSafe("Location", facts.location);
    if (facts.bio) pushIfSafe("Bio", facts.bio);
    return ordered;
  };

  const hasTransport = Boolean(String(apiKey || "").trim() || String(proxyUrl || "").trim());
  if (!hasTransport) {
    if (cleanText) {
      const localEntries = localExtractFromText(cleanText);
      return {
        ok: true,
        source: "local-text",
        entries: localEntries,
        summary:
          localEntries.length > 0
            ? `Found ${localEntries.length} detail(s) locally. Review before saving.`
            : 'No structured details detected—use "+ Add Field" or connect Gemini AI.'
      };
    }
    return {
      ok: false,
      error: "Connect your Gemini API key in Step 1 to read PDF/binary files, or paste text instead.",
      entries: []
    };
  }

  try {
    const { endpoint, headers, mode, model: resolvedModel } = resolveGeminiTransport({
      apiKey,
      proxyUrl,
      model
    });

    const reqBody = buildGeminiDocumentImportBody({
      textContent: cleanText,
      fileBase64: cleanB64,
      mimeType
    });

    const data = await postJsonWithTimeout(
      endpoint,
      headers,
      reqBody,
      timeoutMs,
      fetchImpl,
      { maxRetries, retryDelayMs }
    );

    const parsed = parseDocumentImportResponse(extractGeminiResponseText(data));
    const safeEntries = parsed.entries.filter(
      (item) => !isSensitiveText(`${item.label} ${item.value}`)
    );

    return {
      ok: true,
      source: mode === "proxy" ? "gemini-proxy" : "gemini-byok",
      model: resolvedModel,
      entries: safeEntries,
      skippedSensitive: parsed.skippedSensitive + (parsed.entries.length - safeEntries.length),
      summary: parsed.summary
    };
  } catch (err) {
    if (cleanText) {
      const localEntries = localExtractFromText(cleanText);
      if (localEntries.length > 0) {
        return {
          ok: true,
          source: "local-text-fallback",
          fallbackReason: sanitizeErrorMessage(err?.message || "Gemini unavailable."),
          entries: localEntries,
          summary: `Extracted ${localEntries.length} detail(s) locally.`
        };
      }
    }
    return {
      ok: false,
      error: sanitizeErrorMessage(err?.message || "Could not read document."),
      entries: []
    };
  }
}

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onInstalled.addListener((details) => {
    console.info("PaniDone MV3 service worker ready (Gemini BYOK + Local Vault).");
    if (details?.reason === "install" && chrome.storage?.local) {
      chrome.storage.local
        .set({
          [STORAGE_KEYS.ONBOARDING_SEEN]: false,
          [STORAGE_KEYS.ONBOARDING_COMPLETED]: false
        })
        .catch(() => {});
    }
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg.type !== "string") {
      return false;
    }

    const isSameExtension =
      !chrome.runtime?.id || sender?.id === chrome.runtime.id;
    const isExtensionOrigin =
      !sender?.url ||
      !chrome.runtime?.getURL ||
      sender.url.startsWith(chrome.runtime.getURL(""));
    const isExtensionUiOnly = !sender?.tab && isSameExtension && isExtensionOrigin;

    if (msg.type === "PD_TEST_CONNECTION") {
      if (!isExtensionUiOnly) {
        sendResponse({ ok: false, error: "Unauthorized message sender." });
        return false;
      }
      chrome.storage.local
        .get([STORAGE_KEYS.API_KEY])
        .then(async (stored) => {
          return testGeminiConnection({
            apiKey: msg.apiKey ?? stored[STORAGE_KEYS.API_KEY] ?? "",
            proxyUrl: DEFAULT_PROXY_URL,
            model: GEMINI_MODEL
          });
        })
        .then((result) => sendResponse(result))
        .catch((err) =>
          sendResponse({ ok: false, error: sanitizeErrorMessage(err?.message || "Connection test failed.") })
        );
      return true;
    }

    if (msg.type === "PD_PLAN_FILL" || msg.type === "PD_REGENERATE_FIELD") {
      if (!isExtensionUiOnly) {
        sendResponse({ ok: false, error: "Unauthorized message sender." });
        return false;
      }
      chrome.storage.local
        .get([STORAGE_KEYS.VAULT_ENTRIES, STORAGE_KEYS.API_KEY, STORAGE_KEYS.TONE])
        .then(async (stored) => {
          return planFillWithGemini({
            fields: msg.fields,
            vaultEntries: Array.isArray(msg.vaultEntries)
              ? msg.vaultEntries
              : stored[STORAGE_KEYS.VAULT_ENTRIES] || [],
            profileVaultText: msg.profileVaultText || "",
            gapInstruction: msg.gapInstruction || "",
            tone: msg.tone || stored[STORAGE_KEYS.TONE] || "concise",
            answerPreferences: msg.answerPreferences || null,
            existingFills: Array.isArray(msg.existingFills) ? msg.existingFills : [],
            targetFieldId: msg.targetFieldId || "",
            forceGemini: Boolean(msg.forceGemini || msg.type === "PD_REGENERATE_FIELD"),
            apiKey: stored[STORAGE_KEYS.API_KEY] || "",
            proxyUrl: DEFAULT_PROXY_URL,
            model: GEMINI_MODEL
          });
        })
        .then((result) => sendResponse(result))
        .catch((err) =>
          sendResponse({ ok: false, error: sanitizeErrorMessage(err?.message || "Failed to plan fill.") })
        );
      return true;
    }

    if (msg.type === "PD_CAPTURE_AND_EXTRACT") {
      if (!isExtensionUiOnly) {
        sendResponse({ ok: false, error: "Unauthorized message sender." });
        return false;
      }
      const captureScreenshotDataUrl = async () => {
        if (msg.imageDataUrl) return msg.imageDataUrl;
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab?.url && /^(chrome|edge|brave|opera|about|devtools):/i.test(tab.url)) {
          throw new Error("Browser internal page detected — open a web form tab first.");
        }
        return tab?.windowId != null
          ? chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" })
          : chrome.tabs.captureVisibleTab({ format: "png" });
      };

      Promise.all([
        chrome.storage.local.get([
          STORAGE_KEYS.VAULT_ENTRIES,
          STORAGE_KEYS.API_KEY,
          STORAGE_KEYS.TONE
        ]),
        captureScreenshotDataUrl()
      ])
        .then(async ([stored, imageDataUrl]) => {
          return captureAndExtractQuestions({
            imageDataUrl,
            vaultEntries: Array.isArray(msg.vaultEntries)
              ? msg.vaultEntries
              : stored[STORAGE_KEYS.VAULT_ENTRIES] || [],
            profileVaultText: msg.profileVaultText || "",
            userInstruction: msg.userInstruction || "",
            tone: msg.tone || stored[STORAGE_KEYS.TONE] || "concise",
            answerPreferences: msg.answerPreferences || null,
            apiKey: stored[STORAGE_KEYS.API_KEY] || "",
            proxyUrl: DEFAULT_PROXY_URL,
            model: GEMINI_MODEL
          });
        })
        .then((result) => sendResponse(result))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: sanitizeErrorMessage(err?.message || "Screenshot extraction failed."),
            questions: []
          })
        );
      return true;
    }

    if (msg.type === "PD_IMPORT_DOCUMENT") {
      if (!isExtensionUiOnly) {
        sendResponse({ ok: false, error: "Unauthorized message sender.", entries: [] });
        return false;
      }
      chrome.storage.local
        .get([STORAGE_KEYS.API_KEY])
        .then(async (stored) => {
          return extractProfileFromDocument({
            textContent: msg.textContent || "",
            fileBase64: msg.fileBase64 || "",
            mimeType: msg.mimeType || "text/plain",
            apiKey: msg.apiKey ?? stored[STORAGE_KEYS.API_KEY] ?? "",
            proxyUrl: DEFAULT_PROXY_URL,
            model: GEMINI_MODEL
          });
        })
        .then((result) => sendResponse(result))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: sanitizeErrorMessage(err?.message || "Document import failed."),
            entries: []
          })
        );
      return true;
    }

    return false;
  });
}
