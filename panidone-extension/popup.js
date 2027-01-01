import {
  CALM_SENSITIVE_NOTICE,
  PASSWORD_WARNING_NOTICE,
  NOT_IN_RESUME_MARKER,
  detectTextLanguage,
  getSensitiveWarning,
  isPasswordText,
  isSensitiveText,
  normalizeProfileLabel,
  partitionSafeProfileSaves,
  vaultEntriesToText
} from "./matcher.js";
import {
  GEMINI_DEFAULT_MODEL,
  MISSING_GEMINI_KEY_ERROR,
  parseAnswerPreferences
} from "./prompts.js";

const STORAGE_KEYS = {
  VAULT_ENTRIES: "vaultEntries",
  ONBOARDING_DISMISSED: "onboardingDismissed",
  ONBOARDING_SEEN: "pd_onboarding_seen",
  ONBOARDING_COMPLETED: "onboardingCompleted",
  API_KEY: "geminiApiKey",
  MODEL: "geminiModel",
  TONE: "draftTone"
};

export const SESSION_STORAGE_KEY = "pdPopupSessionState";

const memorySessionFallback = new Map();
const memoryOnboardingFallback = new Map();

export function getLocalOnboardingStorageArea(chromeObj = typeof chrome !== "undefined" ? chrome : undefined) {
  if (chromeObj?.storage?.local) {
    return chromeObj.storage.local;
  }
  return {
    async get(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) {
        if (memoryOnboardingFallback.has(k)) out[k] = memoryOnboardingFallback.get(k);
      }
      return out;
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj || {})) {
        memoryOnboardingFallback.set(k, v);
      }
    }
  };
}

/**
 * Determines whether the "Welcome to PaniDone" onboarding card should be displayed.
 * Auto-shows ONLY on the very first extension open after install (or when manually opened via Setup Guide).
 */
export function shouldShowFirstTimeOnboarding({
  seen = false,
  completed = false,
  dismissed = false,
  manualOpen = false,
  vaultCount = 0,
  hasKey = false
} = {}) {
  if (manualOpen) return true;
  if (seen || completed || dismissed) return false;
  if (Number(vaultCount) > 0 || Boolean(hasKey)) return false;
  return true;
}

export async function markOnboardingSeen(storageArea = getLocalOnboardingStorageArea()) {
  if (!storageArea || typeof storageArea.set !== "function") return;
  try {
    await storageArea.set({ [STORAGE_KEYS.ONBOARDING_SEEN]: true });
  } catch (_err) {
    // Safe fallback if storage is unavailable
  }
}

export async function markOnboardingCompleted(storageArea = getLocalOnboardingStorageArea()) {
  if (!storageArea || typeof storageArea.set !== "function") return;
  try {
    await storageArea.set({
      [STORAGE_KEYS.ONBOARDING_SEEN]: true,
      [STORAGE_KEYS.ONBOARDING_COMPLETED]: true,
      [STORAGE_KEYS.ONBOARDING_DISMISSED]: true
    });
  } catch (_err) {
    // Safe fallback if storage is unavailable
  }
}

export async function openFirstTimeOnboardingOnHydrate(
  storedData = {},
  storageArea = getLocalOnboardingStorageArea()
) {
  const vaultCount = Array.isArray(storedData?.[STORAGE_KEYS.VAULT_ENTRIES])
    ? storedData[STORAGE_KEYS.VAULT_ENTRIES].length
    : 0;
  const hasKey = Boolean(String(storedData?.[STORAGE_KEYS.API_KEY] || "").trim());
  const seen = Boolean(storedData?.[STORAGE_KEYS.ONBOARDING_SEEN]);
  const completed = Boolean(storedData?.[STORAGE_KEYS.ONBOARDING_COMPLETED]);
  const dismissed = Boolean(storedData?.[STORAGE_KEYS.ONBOARDING_DISMISSED]);

  const showOnboarding = shouldShowFirstTimeOnboarding({
    seen,
    completed,
    dismissed,
    manualOpen: false,
    vaultCount,
    hasKey
  });

  if (showOnboarding) {
    await markOnboardingSeen(storageArea);
  }

  return {
    showOnboarding,
    onboardingSeen: true,
    onboardingCompleted: completed || dismissed
  };
}

/**
 * Returns `chrome.storage.session` when available, falling back to `chrome.storage.local`
 * or an in-memory map so popup state persists across close/reopen.
 */
export function getSessionStorageArea(chromeObj = typeof chrome !== "undefined" ? chrome : undefined) {
  if (chromeObj?.storage?.session) {
    return chromeObj.storage.session;
  }
  if (chromeObj?.storage?.local) {
    return chromeObj.storage.local;
  }
  return {
    async get(key) {
      return { [key]: memorySessionFallback.get(key) };
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj || {})) {
        memorySessionFallback.set(k, v);
      }
    },
    async remove(key) {
      memorySessionFallback.delete(key);
    }
  };
}

function redactSessionTokens(text) {
  return String(text || "")
    .replace(/\bAIza[A-Za-z0-9_-]{8,}\b/g, "[REDACTED]")
    .replace(/\bsk[_-][A-Za-z0-9_-]{6,}\b/gi, "[REDACTED]")
    .replace(/\bghp_[A-Za-z0-9]{8,}\b/g, "[REDACTED]")
    .replace(/\bBearer\s+[A-Za-z0-9._-]{6,}/gi, "Bearer [REDACTED]");
}

/**
 * Persists non-secret scan/draft/screenshot state across popup close/reopen.
 */
export async function savePopupSessionState(state, storageArea = getSessionStorageArea()) {
  if (!storageArea || typeof storageArea.set !== "function") return null;
  const payload = {
    tabId: state?.tabId ?? null,
    pageUrl: String(state?.pageUrl || ""),
    scannedFields: Array.isArray(state?.scannedFields) ? state.scannedFields : [],
    previewItems: Array.isArray(state?.previewItems) ? state.previewItems : [],
    missingFields: Array.isArray(state?.missingFields) ? state.missingFields : [],
    pendingMissingIds: Array.isArray(state?.pendingMissingIds) ? state.pendingMissingIds : [],
    screenshotQuestions: Array.isArray(state?.screenshotQuestions) ? state.screenshotQuestions : [],
    screenshotSummary: String(state?.screenshotSummary || ""),
    skippedSensitiveCount: Number(state?.skippedSensitiveCount || 0),
    iframeCount: Number(state?.iframeCount || 0),
    scanFailed: Boolean(state?.scanFailed),
    fallbackDismissed: Boolean(state?.fallbackDismissed),
    gapInstruction: redactSessionTokens(state?.gapInstruction),
    planSource: String(state?.planSource || ""),
    statusMessage: redactSessionTokens(state?.statusMessage),
    statusTone: String(state?.statusTone || ""),
    appliedCount: Number(state?.appliedCount || 0),
    updatedAt: Date.now()
  };
  await storageArea.set({ [SESSION_STORAGE_KEY]: payload });
  return payload;
}

/**
 * Loads previously saved scan/draft session state.
 */
export async function loadPopupSessionState(storageArea = getSessionStorageArea()) {
  if (!storageArea || typeof storageArea.get !== "function") return null;
  const result = await storageArea.get(SESSION_STORAGE_KEY);
  const raw = result?.[SESSION_STORAGE_KEY];
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.scannedFields)) {
    return null;
  }
  return raw;
}

/**
 * Clears saved popup session state.
 */
export async function clearPopupSessionState(storageArea = getSessionStorageArea()) {
  if (!storageArea || typeof storageArea.remove !== "function") return;
  await storageArea.remove(SESSION_STORAGE_KEY);
}

/**
 * Resets only the current tab's scan/preview/draft session state without touching saved local profile entries.
 */
export async function clearScanSessionOnly(storageArea = getSessionStorageArea()) {
  await clearPopupSessionState(storageArea);
  return {
    scannedFields: [],
    previewItems: [],
    missingDetails: [],
    pendingMissingIds: [],
    screenshotQuestions: [],
    screenshotSummary: "",
    skippedSensitiveCount: 0,
    iframeCount: 0,
    lastScanFailed: false,
    fallbackDismissed: false,
    activeAppliedCount: 0
  };
}

/**
 * Returns true when Scan This Form should surface the single-capture copy-ready fallback card.
 */
export function shouldOfferScreenshotFallback({
  fieldsCount = 0,
  iframeCount = 0,
  scanFailed = false,
  dismissed = false
} = {}) {
  if (dismissed) return false;
  return Boolean(scanFailed || Number(fieldsCount) === 0 || (Number(iframeCount) > 0 && Number(fieldsCount) === 0));
}

/**
 * Appends or toggles a quick answer preset in the instruction string without duplicates.
 */
export function applyInstructionPreset(currentText = "", presetText = "") {
  const cleanPreset = String(presetText || "").trim();
  if (!cleanPreset) return String(currentText || "").trim();
  const parts = String(currentText || "")
    .split(";")
    .map((p) => p.trim())
    .filter(Boolean);
  const idx = parts.findIndex((p) => p.toLowerCase() === cleanPreset.toLowerCase());
  if (idx >= 0) {
    parts.splice(idx, 1);
  } else {
    parts.push(cleanPreset);
  }
  return parts.join("; ");
}

/**
 * Collapses the Paste Text card without saving or clearing profile entries,
 * clearing any temporary draft error state and optionally returning focus to the trigger.
 */
export function closePasteTextBox({
  wrapEl,
  statusEl,
  triggerBtn,
  shouldFocusTrigger = false
} = {}) {
  wrapEl?.classList?.add("hidden");
  triggerBtn?.setAttribute?.("aria-expanded", "false");
  if (statusEl && /\berr\b/.test(String(statusEl.className || ""))) {
    statusEl.textContent = "";
    statusEl.className = "status-line";
  }
  if (shouldFocusTrigger && typeof triggerBtn?.focus === "function") {
    triggerBtn.focus();
  }
}

/**
 * Formats the top header profile status badge label.
 */
export function formatProfileBadge(activeCount = 0) {
  const count = Math.max(0, Number(activeCount) || 0);
  return count > 0 ? `Profile ready · ${count}` : "No profile yet";
}

/**
 * Returns true only after Scan This Form finds at least one field without a proposed answer.
 */
export function canDraftBlankQuestions({ scannedFields = [], previewItems = [] } = {}) {
  const fields = Array.isArray(scannedFields) ? scannedFields : [];
  if (fields.length === 0) return false;
  const filledIds = new Set(
    (Array.isArray(previewItems) ? previewItems : [])
      .filter((item) => item && item.id && String(item.value ?? "").trim() !== "")
      .map((item) => item.id)
  );
  return fields.some((f) => f && f.id && !filledIds.has(f.id));
}

export function syncPostScanView({
  scanCardEl,
  introHeadEl,
  flowStepsEl,
  screenshotWrapEl,
  draftActionRowEl,
  detailsHelperNoteEl,
  missingWrapEl,
  approveRowEl,
  fieldsCount = 0,
  hasScreenshotResults = false,
  isFallbackMode = false
} = {}) {
  const hasFields = Number(fieldsCount) > 0;
  const hasShot = Boolean(hasScreenshotResults);
  const isIframeFallback = !hasFields && (hasShot || Boolean(isFallbackMode));
  const isPostScan = hasFields || isIframeFallback;
  scanCardEl?.classList?.toggle("is-post-scan", isPostScan);
  scanCardEl?.classList?.toggle("has-screenshot-results", hasShot);
  scanCardEl?.classList?.toggle("is-iframe-fallback", isIframeFallback);
  introHeadEl?.classList?.toggle("hidden", isPostScan);
  flowStepsEl?.classList?.toggle("hidden", isPostScan);
  draftActionRowEl?.classList?.toggle("hidden", isPostScan);
  detailsHelperNoteEl?.classList?.toggle("hidden", isPostScan);
  approveRowEl?.classList?.toggle("hidden", isIframeFallback);
  if (isIframeFallback) {
    missingWrapEl?.classList?.add("hidden");
  }
  if (!hasShot) {
    screenshotWrapEl?.classList?.add("hidden");
  }
  return isPostScan;
}

/**
 * Merges newly captured iframe/blocked-page answers with earlier scroll batches,
 * deduplicating by normalized label while placing newest/updated answers first at the top.
 */
export function mergeScreenshotQuestions(existingQuestions = [], incomingQuestions = []) {
  const normalizeKey = (label) =>
    String(label || "")
      .toLowerCase()
      .replace(/[*:?()]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  const existingValid = [];
  const existingKeys = new Set();

  for (const item of Array.isArray(existingQuestions) ? existingQuestions : []) {
    if (!item || (!item.label && !item.draft)) continue;
    const label = String(item.label || "Question").trim();
    const key = normalizeKey(label);
    if (!key) continue;
    existingKeys.add(key);
    existingValid.push({
      label,
      draft: String(item.draft ?? "").trim(),
      confidence: typeof item.confidence === "number" ? item.confidence : 0.85,
      needsReview: item.needsReview !== false,
      isNew: false
    });
  }

  let addedCount = 0;
  let updatedCount = 0;
  const newOrUpdatedFirst = [];
  const incomingKeys = new Set();

  for (const raw of Array.isArray(incomingQuestions) ? incomingQuestions : []) {
    if (!raw || (!raw.label && !raw.draft)) continue;
    const label = String(raw.label || "Question").trim();
    const draft = String(raw.draft ?? "").trim();
    const key = normalizeKey(label);
    if (!key || incomingKeys.has(key)) continue;
    incomingKeys.add(key);

    if (existingKeys.has(key)) {
      updatedCount += 1;
    } else {
      addedCount += 1;
    }
    newOrUpdatedFirst.push({
      label,
      draft,
      confidence: typeof raw.confidence === "number" ? raw.confidence : 0.85,
      needsReview: raw.needsReview !== false,
      isNew: true
    });
  }

  const preservedEarlier = existingValid.filter((oldItem) => !incomingKeys.has(normalizeKey(oldItem.label)));
  return {
    questions: [...newOrUpdatedFirst, ...preservedEarlier],
    addedCount,
    updatedCount
  };
}

/**
 * Returns true when Scan This Form should automatically run screenshot-to-Gemini extraction.
 */
export function shouldAutoCaptureFallback({
  scannedCount = 0,
  iframeCount = 0,
  scanFailed = false,
  isInternalPage = false
} = {}) {
  if (isInternalPage) return false;
  return Boolean(
    scanFailed ||
      Number(scannedCount) === 0 ||
      (Number(iframeCount) > 0 && Number(scannedCount) === 0)
  );
}

/**
 * Validates and saves a single user-entered inline detail ("Not in resume" -> Fill -> Save)
 * into non-sensitive local profile memory, blocking passwords/OTPs/bank/govt IDs.
 */
export function saveInlineDetailToMemory({ label = "", value = "", currentEntries = [], sourceLang = "" } = {}) {
  const cleanLabel = normalizeProfileLabel(label);
  const cleanValue = String(value ?? "").trim();
  if (!cleanLabel || !cleanValue) {
    return { ok: false, blocked: false, warning: "Enter a value before saving.", entries: currentEntries };
  }

  const combined = `${cleanLabel} ${cleanValue}`;
  if (isSensitiveText(combined)) {
    return {
      ok: false,
      blocked: true,
      warning: getSensitiveWarning(combined),
      entries: currentEntries
    };
  }

  const { safeEntries, blockedCount } = partitionSafeProfileSaves([{ label: cleanLabel, value: cleanValue }]);
  if (blockedCount > 0 || safeEntries.length === 0) {
    return {
      ok: false,
      blocked: true,
      warning: getSensitiveWarning(combined),
      entries: currentEntries
    };
  }

  const savedItem = safeEntries[0];
  const resolvedLang = detectTextLanguage(
    savedItem.value,
    sourceLang || savedItem.sourceLang || savedItem.detectedLang
  );
  const nextEntries = Array.isArray(currentEntries) ? currentEntries.map((e) => ({ ...e })) : [];
  const existingIdx = nextEntries.findIndex(
    (e) => String(e?.label || "").trim().toLowerCase() === savedItem.label.toLowerCase()
  );

  let savedRecord = null;
  if (existingIdx >= 0) {
    nextEntries[existingIdx].value = savedItem.value;
    nextEntries[existingIdx].enabled = true;
    nextEntries[existingIdx].sourceLang = resolvedLang;
    nextEntries[existingIdx].detectedLang = resolvedLang;
    savedRecord = nextEntries[existingIdx];
  } else {
    savedRecord = {
      id: `v_${Date.now()}_${nextEntries.length}`,
      label: savedItem.label,
      value: savedItem.value,
      enabled: true,
      sourceLang: resolvedLang,
      detectedLang: resolvedLang
    };
    nextEntries.push(savedRecord);
  }

  return {
    ok: true,
    blocked: false,
    warning: "",
    entry: savedRecord,
    entries: nextEntries
  };
}

export const NOT_IN_PROFILE_LABEL = "Not in Profile";

/**
 * Saves a single missing-field value from "Details to fill" directly to local Vault memory
 * and stages it for page preview/fill, blocking sensitive inputs.
 */
export function commitDirectMissingRowSave({
  fieldId = "",
  label = "",
  inputValue = "",
  currentEntries = [],
  previewItems: currentPreview = [],
  pendingMissingIds: currentPending = []
} = {}) {
  const saveResult = saveInlineDetailToMemory({
    label: label || fieldId,
    value: inputValue,
    currentEntries
  });
  if (!saveResult.ok) {
    return {
      ...saveResult,
      previewItems: currentPreview,
      pendingMissingIds: currentPending
    };
  }
  const nextPending = (Array.isArray(currentPending) ? currentPending : []).filter(
    (id) => id !== fieldId
  );
  const nextPreview = Array.isArray(currentPreview) ? currentPreview.map((p) => ({ ...p })) : [];
  const idx = nextPreview.findIndex((item) => item && item.id === fieldId);
  const filledItem = {
    id: fieldId,
    value: saveResult.entry.value,
    trust: "verified",
    source: "vault"
  };
  if (idx >= 0) nextPreview[idx] = filledItem;
  else nextPreview.push(filledItem);

  return {
    ...saveResult,
    filledItem,
    previewItems: nextPreview,
    pendingMissingIds: nextPending
  };
}

/**
 * Formats extracted iframe/screenshot answers for one-click Copy All.
 */
export function buildScreenshotCopyAllText(questions = []) {
  return (Array.isArray(questions) ? questions : [])
    .filter((q) => {
      const draft = String(q?.draft ?? "").trim();
      return q && (q.label || draft) && draft !== "" && !/^not in resume\b/i.test(draft);
    })
    .map((q) => `${String(q.label || "Question").trim()}: ${String(q.draft).trim()}`)
    .join("\n\n");
}

/**
 * Formats planned field values as `Label: Value` lines.
 */
export function buildCopyFallbackText({ scannedFields = [], previewItems = [] } = {}) {
  const labelMap = new Map(
    (Array.isArray(scannedFields) ? scannedFields : []).map((f) => [f.id, f.label || f.id])
  );
  return (Array.isArray(previewItems) ? previewItems : [])
    .filter((item) => item && item.value != null && String(item.value).trim() !== "")
    .map((item) => `${labelMap.get(item.id) || item.id}: ${String(item.value).trim()}`)
    .join("\n");
}

let vaultEntries = [];
let stagedOnboardingEntries = [];
let stagedSettingsEntries = [];
let onboardingSeen = false;
let onboardingCompleted = false;
let onboardingDismissed = false;
let manualOnboardingOpen = false;
let draftTone = "concise";
let hasSavedKey = false;
let scannedFields = [];
let previewItems = [];
let missingDetails = [];
let pendingMissingIds = [];
let screenshotQuestions = [];
let screenshotSummary = "";
let skippedSensitiveCount = 0;
let iframeCount = 0;
let lastScanFailed = false;
let fallbackDismissed = false;
let activeTabInfo = { tabId: null, pageUrl: "" };
let activePlanSource = "";
let activeStatusMessage = "";
let activeStatusTone = "";
let activeAppliedCount = 0;
let docUploadTarget = "onboarding";

let els = {};

function initElements() {
  els = {
    vaultSummaryPill: document.getElementById("vaultSummaryPill"),
    topApiPill: document.getElementById("topApiPill"),
    tabFill: document.getElementById("tabFill"),
    tabSettings: document.getElementById("tabSettings"),
    fillView: document.getElementById("fillView"),
    settingsView: document.getElementById("settingsView"),
    onboardingCard: document.getElementById("onboardingCard"),
    ignoreOnboardingBtn: document.getElementById("ignoreOnboardingBtn"),
    obApiKeyInput: document.getElementById("obApiKeyInput"),
    obSaveTestBtn: document.getElementById("obSaveTestBtn"),
    obApiStatus: document.getElementById("obApiStatus"),
    obUploadDocBtn: document.getElementById("obUploadDocBtn"),
    obPasteToggleBtn: document.getElementById("obPasteToggleBtn"),
    obAddFieldBtn: document.getElementById("obAddFieldBtn"),
    docFileInput: document.getElementById("docFileInput"),
    obPasteWrap: document.getElementById("obPasteWrap"),
    obPasteText: document.getElementById("obPasteText"),
    obExtractPasteBtn: document.getElementById("obExtractPasteBtn"),
    obAddFieldForm: document.getElementById("obAddFieldForm"),
    obNewLabel: document.getElementById("obNewLabel"),
    obNewValue: document.getElementById("obNewValue"),
    obCommitFieldBtn: document.getElementById("obCommitFieldBtn"),
    obCancelFieldBtn: document.getElementById("obCancelFieldBtn"),
    obStagedList: document.getElementById("obStagedList"),
    saveOnboardingBtn: document.getElementById("saveOnboardingBtn"),
    onboardingStatus: document.getElementById("onboardingStatus"),
    scanCard: document.getElementById("scanCard"),
    scanIntroHead: document.getElementById("scanIntroHead"),
    flowSteps: document.getElementById("flowSteps"),
    fieldCountPill: document.getElementById("fieldCountPill"),
    scanPageBtn: document.getElementById("scanPageBtn"),
    clearHighlightsBtn: document.getElementById("clearHighlightsBtn"),
    sensitiveNoticeBanner: document.getElementById("sensitiveNoticeBanner"),
    draftActionRow: document.getElementById("draftActionRow"),
    detailsHelperNote: document.getElementById("detailsHelperNote"),
    gapInput: document.getElementById("gapInput"),
    toneSelect: document.getElementById("toneSelect"),
    previewBtn: document.getElementById("previewBtn"),
    planSourcePill: document.getElementById("planSourcePill"),
    scanStatus: document.getElementById("scanStatus"),
    missingWrap: document.getElementById("missingWrap"),
    missingPills: document.getElementById("missingPills"),
    screenshotWrap: document.getElementById("screenshotWrap"),
    copyAllScreenshotBtn: document.getElementById("copyAllScreenshotBtn"),
    clearScreenshotBtn: document.getElementById("clearScreenshotBtn"),
    screenshotSummary: document.getElementById("screenshotSummary"),
    screenshotList: document.getElementById("screenshotList"),
    approveRow: document.getElementById("approveRow"),
    approveFillBtn: document.getElementById("approveFillBtn"),
    undoFillBtn: document.getElementById("undoFillBtn"),
    reopenOnboardingBtn: document.getElementById("reopenOnboardingBtn"),
    settingsUploadDocBtn: document.getElementById("settingsUploadDocBtn"),
    settingsPasteToggleBtn: document.getElementById("settingsPasteToggleBtn"),
    settingsPasteWrap: document.getElementById("settingsPasteWrap"),
    settingsPasteCloseBtn: document.getElementById("settingsPasteCloseBtn"),
    settingsPasteText: document.getElementById("settingsPasteText"),
    settingsExtractPasteBtn: document.getElementById("settingsExtractPasteBtn"),
    settingsPasteCancelBtn: document.getElementById("settingsPasteCancelBtn"),
    settingsImportCard: document.getElementById("settingsImportCard"),
    settingsStagedList: document.getElementById("settingsStagedList"),
    saveSettingsImportBtn: document.getElementById("saveSettingsImportBtn"),
    discardSettingsImportBtn: document.getElementById("discardSettingsImportBtn"),
    addVaultFieldBtn: document.getElementById("addVaultFieldBtn"),
    addVaultForm: document.getElementById("addVaultForm"),
    newFieldLabel: document.getElementById("newFieldLabel"),
    newFieldValue: document.getElementById("newFieldValue"),
    cancelAddFieldBtn: document.getElementById("cancelAddFieldBtn"),
    vaultList: document.getElementById("vaultList"),
    wipeDataBtn: document.getElementById("wipeDataBtn"),
    vaultStatus: document.getElementById("vaultStatus"),
    apiStatusPill: document.getElementById("apiStatusPill"),
    apiKeyInput: document.getElementById("apiKeyInput"),
    toggleKeyBtn: document.getElementById("toggleKeyBtn"),
    saveApiBtn: document.getElementById("saveApiBtn"),
    testApiBtn: document.getElementById("testApiBtn"),
    apiStatus: document.getElementById("apiStatus")
  };
}

function setStatus(el, text, tone = "") {
  if (!el) return;
  el.textContent = text;
  el.className = tone ? `status-line ${tone}` : "status-line";
}

function switchTab(target) {
  const showFill = target === "fill";
  els.tabFill.classList.toggle("active", showFill);
  els.tabSettings.classList.toggle("active", !showFill);
  els.tabFill.setAttribute("aria-selected", String(showFill));
  els.tabSettings.setAttribute("aria-selected", String(!showFill));
  els.fillView.classList.toggle("hidden", !showFill);
  els.settingsView.classList.toggle("hidden", showFill);
}

function updateOnboardingVisibility(forceShowThisOpen = false) {
  const shouldShow =
    Boolean(forceShowThisOpen) ||
    shouldShowFirstTimeOnboarding({
      seen: onboardingSeen,
      completed: onboardingCompleted,
      dismissed: onboardingDismissed,
      manualOpen: manualOnboardingOpen,
      vaultCount: vaultEntries.length,
      hasKey: hasSavedKey
    });
  els.onboardingCard.classList.toggle("hidden", !shouldShow);
}

function updateVaultSummary() {
  const activeCount = vaultEntries.filter((e) => e.enabled !== false && String(e.value || "").trim()).length;
  els.vaultSummaryPill.textContent = formatProfileBadge(activeCount);
  els.vaultSummaryPill.className = `pill ${activeCount > 0 ? "pill-sage" : "pill-muted"}`;
}

function updateApiPills(apiKey) {
  const hasKey = Boolean(apiKey && apiKey.trim());
  hasSavedKey = hasKey;
  const label = hasKey ? "Gemini ready" : "Offline";
  const cls = hasKey ? "pill pill-sage" : "pill pill-muted";
  els.apiStatusPill.textContent = label;
  els.apiStatusPill.className = cls;
  if (els.topApiPill) {
    els.topApiPill.textContent = label;
    els.topApiPill.className = cls;
  }
}

function applyPlanSourceBadge(source) {
  activePlanSource = String(source || "");
  if (!activePlanSource) {
    els.planSourcePill.classList.add("hidden");
    return;
  }
  els.planSourcePill.classList.remove("hidden");
  if (activePlanSource === "gemini-byok" || activePlanSource === "gemini-proxy") {
    els.planSourcePill.textContent = "Vault + Gemini";
    els.planSourcePill.className = "pill pill-sage";
  } else if (activePlanSource === "fallback-local") {
    els.planSourcePill.textContent = "Local Fallback";
    els.planSourcePill.className = "pill pill-amber";
  } else {
    els.planSourcePill.textContent = "Saved Info";
    els.planSourcePill.className = "pill pill-sage";
  }
}

function updateBanners() {
  if (els.sensitiveNoticeBanner) {
    els.sensitiveNoticeBanner.textContent = CALM_SENSITIVE_NOTICE;
    els.sensitiveNoticeBanner.classList.toggle("hidden", skippedSensitiveCount <= 0);
  }
}

function updatePresetChips() {
  if (typeof document === "undefined" || !els.gapInput) return;
  const parts = new Set(
    els.gapInput.value
      .split(";")
      .map((p) => p.trim().toLowerCase())
      .filter(Boolean)
  );
  for (const btn of document.querySelectorAll("[data-preset]")) {
    const active = parts.has(String(btn.dataset.preset || "").trim().toLowerCase());
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  }
}

function updateActionButtonStates() {
  const hasScanned = scannedFields.length > 0;
  const hasBlankQuestions = canDraftBlankQuestions({ scannedFields, previewItems });
  const hasPreview = previewItems.length > 0;
  const canUndo = activeAppliedCount > 0;

  els.previewBtn.disabled = !hasBlankQuestions;
  els.previewBtn.title = hasBlankQuestions
    ? "Drafts answers with Gemini for empty boxes on this form (review before filling)."
    : hasScanned
      ? "All scanned boxes already have proposed answers."
      : "Scan This Form first — drafts answers with Gemini for empty boxes on this form.";

  els.approveFillBtn.disabled = !hasPreview;
  els.approveFillBtn.title = hasPreview
    ? "Approve and fill highlighted answers into the form (never submits)"
    : "Scan This Form first to preview answers";

  els.undoFillBtn.disabled = !canUndo;
  els.undoFillBtn.title = canUndo
    ? "Undo applied form & text changes back to Amber preview"
    : "Approve & Fill first to enable Undo";
}

async function persistCurrentSessionState() {
  await savePopupSessionState({
    tabId: activeTabInfo.tabId,
    pageUrl: activeTabInfo.pageUrl,
    scannedFields,
    previewItems,
    missingFields: missingDetails,
    pendingMissingIds,
    screenshotQuestions,
    screenshotSummary,
    skippedSensitiveCount,
    iframeCount,
    scanFailed: lastScanFailed,
    fallbackDismissed,
    gapInstruction: els.gapInput.value.trim(),
    planSource: activePlanSource,
    statusMessage: activeStatusMessage,
    statusTone: activeStatusTone,
    appliedCount: activeAppliedCount
  });
}

async function copyTextWithFallback(text) {
  if (!text) return false;
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_err) {
      // Fall through to DOM textarea fallback.
    }
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  try {
    ta.select();
    return typeof document.execCommand === "function" ? document.execCommand("copy") : false;
  } catch (_err) {
    return false;
  } finally {
    document.body.removeChild(ta);
  }
}

function renderStagedRows(listEl, items, emptyText, onChanged) {
  if (!listEl) return;
  listEl.textContent = "";

  if (items.length === 0) {
    const empty = document.createElement("li");
    empty.className = "empty-note";
    empty.textContent = emptyText;
    listEl.appendChild(empty);
    return;
  }

  items.forEach((entry, index) => {
    const li = document.createElement("li");
    li.className = "vault-item";

    const row = document.createElement("div");
    row.className = "preview-row-line";

    const lblInput = document.createElement("input");
    lblInput.type = "text";
    lblInput.value = entry.label;
    lblInput.placeholder = "Label";
    lblInput.addEventListener("input", () => {
      items[index].label = lblInput.value;
    });

    const valInput = document.createElement("input");
    valInput.type = "text";
    valInput.value = entry.value;
    valInput.placeholder = "Value";
    valInput.addEventListener("input", () => {
      items[index].value = valInput.value;
    });

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "btn btn-ghost btn-xs";
    removeBtn.textContent = "×";
    removeBtn.title = "Remove row";
    removeBtn.addEventListener("click", () => {
      items.splice(index, 1);
      onChanged();
    });

    row.append(lblInput, valInput, removeBtn);
    li.appendChild(row);
    listEl.appendChild(li);
  });
}

function renderStagedOnboardingList() {
  renderStagedRows(
    els.obStagedList,
    stagedOnboardingEntries,
    'No details added yet — click "Upload Resume / Doc" or "+ Add Info".',
    renderStagedOnboardingList
  );
}

function renderStagedSettingsList() {
  if (els.settingsImportCard) {
    els.settingsImportCard.classList.toggle("hidden", stagedSettingsEntries.length === 0);
  }
  renderStagedRows(
    els.settingsStagedList,
    stagedSettingsEntries,
    "No extracted items pending.",
    renderStagedSettingsList
  );
}

export function computePendingMissingIds(fields = [], filledItems = [], explicitMissing = []) {
  const filledIds = new Set(
    (Array.isArray(filledItems) ? filledItems : [])
      .filter((item) => item && item.id && String(item.value ?? "").trim() !== "")
      .map((item) => item.id)
  );
  const explicitSet = new Set(
    (Array.isArray(explicitMissing) ? explicitMissing : []).map((m) => m?.id).filter(Boolean)
  );
  return (Array.isArray(fields) ? fields : [])
    .filter((f) => f && f.id && (!filledIds.has(f.id) || explicitSet.has(f.id)))
    .map((f) => f.id);
}

function renderMissingDetails() {
  els.missingPills.textContent = "";
  if (scannedFields.length === 0) {
    els.missingWrap.classList.add("hidden");
    return;
  }

  const missingSet = new Set(pendingMissingIds);
  const missing = scannedFields.filter((f) => missingSet.has(f.id));
  if (missing.length === 0) {
    els.missingWrap.classList.add("hidden");
    return;
  }

  const reasonById = new Map(missingDetails.map((m) => [m.id, m.reason || m.question || ""]));
  const valueById = new Map(previewItems.map((i) => [i.id, String(i.value ?? "")]));

  els.missingWrap.classList.remove("hidden");
  for (const field of missing) {
    const row = document.createElement("div");
    row.className = "missing-row";

    const top = document.createElement("div");
    top.className = "missing-row-top";

    const labelSpan = document.createElement("span");
    labelSpan.className = "missing-label";
    labelSpan.textContent = field.label || field.id;
    const reason = reasonById.get(field.id);
    if (reason) labelSpan.title = reason;

    const rowActions = document.createElement("div");
    rowActions.className = "field-tools";

    const markerTag = document.createElement("span");
    markerTag.className = "pill pill-muted";
    markerTag.textContent = NOT_IN_PROFILE_LABEL;

    const missingSaveBtn = document.createElement("button");
    missingSaveBtn.type = "button";
    missingSaveBtn.className = "btn btn-primary btn-xs";
    missingSaveBtn.textContent = "Save";
    missingSaveBtn.dataset.directSaveFieldId = field.id;
    missingSaveBtn.title = "Save to your Profile and fill on the form";

    rowActions.append(markerTag, missingSaveBtn);

    top.append(labelSpan, rowActions);
    row.appendChild(top);

    const isMultiLine = field.tag === "textarea" || field.tag === "contenteditable";
    const inputEl = document.createElement(isMultiLine ? "textarea" : "input");
    if (isMultiLine) {
      inputEl.rows = 2;
    } else {
      inputEl.type = "text";
    }
    inputEl.className = "missing-value-input";
    inputEl.dataset.missingFieldId = field.id;
    inputEl.placeholder = `Enter ${field.label || "detail"}...`;
    inputEl.value = valueById.get(field.id) || "";

    const commitRowSave = async () => {
      if (!String(inputEl.value || "").trim()) {
        inputEl.focus();
        return;
      }
      const saveResult = commitDirectMissingRowSave({
        fieldId: field.id,
        label: field.label || field.id,
        inputValue: inputEl.value,
        currentEntries: vaultEntries,
        previewItems,
        pendingMissingIds
      });
      if (!saveResult.ok) {
        if (saveResult.blocked) {
          skippedSensitiveCount = Math.max(1, skippedSensitiveCount);
          updateBanners();
        }
        setScanStatus(saveResult.warning || CALM_SENSITIVE_NOTICE, "warn");
        return;
      }
      vaultEntries = saveResult.entries;
      pendingMissingIds = saveResult.pendingMissingIds;
      previewItems = saveResult.previewItems;
      await persistVaultEntries();
      renderVaultList();
      renderMissingDetails();
      updateActionButtonStates();
      const targetTabId = activeTabInfo.tabId || (await getActiveTab().catch(() => null))?.id;
      if (targetTabId) {
        activeTabInfo.tabId = targetTabId;
        await sendMessageToTab(targetTabId, { type: "PD_PREVIEW", filled: previewItems }).catch(() => {});
        if (activeAppliedCount > 0) {
          await sendMessageToTab(targetTabId, { type: "PD_APPLY", filled: previewItems }).catch(() => {});
        }
      }
      await persistCurrentSessionState();
      setScanStatus(
        `Saved "${saveResult.entry.label}" to your Profile & filled on form.`,
        "ok"
      );
    };

    missingSaveBtn.addEventListener("click", () => {
      commitRowSave().catch(() => {});
    });

    inputEl.addEventListener("keydown", (evt) => {
      if (evt.key === "Enter" && !isMultiLine) {
        evt.preventDefault();
        commitRowSave().catch(() => {});
      }
    });

    inputEl.addEventListener("input", () => {
      const nextVal = inputEl.value;
      if (isSensitiveText(`${field.label || ""} ${nextVal}`)) {
        skippedSensitiveCount = Math.max(1, skippedSensitiveCount);
        updateBanners();
        setScanStatus(getSensitiveWarning(`${field.label || ""} ${nextVal}`), "warn");
      }
      upsertPreviewItem({ id: field.id, value: nextVal, trust: "draft", source: "manual" });
      if (activeTabInfo.tabId) {
        sendMessageToTab(activeTabInfo.tabId, { type: "PD_PREVIEW", filled: previewItems }).catch(() => {});
      }
    });

    row.appendChild(inputEl);
    els.missingPills.appendChild(row);
  }
}

function upsertPreviewItem({ id, value, trust = "draft", source = "manual" } = {}) {
  if (!id) return;
  const trimmed = String(value ?? "").trim();
  const idx = previewItems.findIndex((item) => item && item.id === id);
  if (!trimmed) {
    if (idx >= 0) previewItems.splice(idx, 1);
  } else if (idx >= 0) {
    previewItems[idx] = {
      ...previewItems[idx],
      value: trimmed,
      trust: previewItems[idx].trust || trust,
      source: previewItems[idx].source || source
    };
  } else {
    previewItems.push({ id, value: trimmed, trust, source });
  }
  updateActionButtonStates();
  persistCurrentSessionState().catch(() => {});
}

function syncPreviewFromInputs(shouldPersist = true, { refreshMissing = true } = {}) {
  if (els.missingPills && typeof els.missingPills.querySelectorAll === "function") {
    const missingInputs = els.missingPills.querySelectorAll("[data-missing-field-id]");
    for (const input of missingInputs) {
      const id = input.dataset.missingFieldId;
      const val = String(input.value ?? "").trim();
      const idx = previewItems.findIndex((item) => item && item.id === id);
      if (!val) {
        if (idx >= 0) previewItems.splice(idx, 1);
      } else if (idx >= 0) {
        previewItems[idx] = { ...previewItems[idx], value: val };
      } else {
        previewItems.push({ id, value: val, trust: "draft", source: "manual" });
      }
    }
  }
  updateActionButtonStates();
  if (refreshMissing) {
    renderMissingDetails();
  }
  if (shouldPersist) {
    persistCurrentSessionState().catch(() => {});
  }
}

function applyScanViewLayout() {
  syncPostScanView({
    scanCardEl: els.scanCard,
    introHeadEl: els.scanIntroHead,
    flowStepsEl: els.flowSteps,
    screenshotWrapEl: els.screenshotWrap,
    draftActionRowEl: els.draftActionRow,
    detailsHelperNoteEl: els.detailsHelperNote,
    missingWrapEl: els.missingWrap,
    approveRowEl: els.approveRow,
    fieldsCount: scannedFields.length,
    hasScreenshotResults: screenshotQuestions.length > 0,
    isFallbackMode: lastScanFailed || (scannedFields.length === 0 && iframeCount > 0)
  });
}

function renderScannedFields(fields) {
  els.fieldCountPill.textContent = `${fields.length} ${fields.length === 1 ? "field" : "fields"}`;
  renderMissingDetails();
  applyScanViewLayout();
}

function renderScreenshotResults() {
  if (!els.screenshotWrap) return;
  const hasQuestions = screenshotQuestions.length > 0;
  els.screenshotWrap.classList.toggle("hidden", !hasQuestions);
  els.copyAllScreenshotBtn?.classList.toggle("hidden", !hasQuestions);
  els.screenshotSummary.textContent = screenshotSummary || "";
  els.screenshotList.textContent = "";
  applyScanViewLayout();
  if (!hasQuestions) return;

  els.screenshotWrap.scrollTop = 0;
  if (typeof window !== "undefined" && typeof window.scrollTo === "function") {
    window.scrollTo(0, 0);
  }

  for (const [idx, item] of screenshotQuestions.entries()) {
    const li = document.createElement("li");
    li.className = "field-item has-draft";

    const top = document.createElement("div");
    top.className = "field-top";

    const lbl = document.createElement("span");
    lbl.className = "field-label";
    lbl.textContent = item.label || "Question";

    const tools = document.createElement("div");
    tools.className = "field-tools";

    const isNotInResume = /^not in resume\b/i.test(String(item.draft || "").trim());

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "btn btn-secondary btn-xs";
    copyBtn.textContent = "Copy";

    const fillCardBtn = document.createElement("button");
    fillCardBtn.type = "button";
    fillCardBtn.className = "btn btn-primary btn-xs";
    fillCardBtn.textContent = "Fill";
    fillCardBtn.dataset.inlineFillBtn = String(idx);

    const regenBtn = document.createElement("button");
    regenBtn.type = "button";
    regenBtn.className = "btn btn-ghost btn-xs";
    regenBtn.textContent = "↻";
    regenBtn.title = "Regenerate answer with Gemini";

    if (isNotInResume) {
      tools.append(fillCardBtn, regenBtn);
    } else {
      tools.append(copyBtn, regenBtn);
    }
    top.append(lbl, tools);

    if (isNotInResume) {
      const notFoundRow = document.createElement("div");
      notFoundRow.className = "not-in-resume-row";
      const badge = document.createElement("span");
      badge.className = "pill pill-muted";
      badge.textContent = NOT_IN_RESUME_MARKER;
      const hint = document.createElement("span");
      hint.className = "muted";
      hint.textContent = "Click Fill to add & save for future forms.";
      notFoundRow.append(badge, hint);

      const inlineRow = document.createElement("div");
      inlineRow.className = "inline-fill-row hidden";
      const inlineInput = document.createElement("input");
      inlineInput.type = "text";
      inlineInput.className = "preview-input";
      inlineInput.placeholder = `Enter ${item.label || "value"}...`;
      const saveInlineBtn = document.createElement("button");
      saveInlineBtn.type = "button";
      saveInlineBtn.className = "btn btn-primary btn-xs";
      saveInlineBtn.textContent = "Save";
      saveInlineBtn.dataset.inlineSaveBtn = String(idx);
      const cancelInlineBtn = document.createElement("button");
      cancelInlineBtn.type = "button";
      cancelInlineBtn.className = "btn btn-ghost btn-xs";
      cancelInlineBtn.textContent = "Cancel";

      const commitInlineSave = async () => {
        const res = saveInlineDetailToMemory({
          label: item.label || "Detail",
          value: inlineInput.value,
          currentEntries: vaultEntries
        });
        if (!res.ok) {
          if (res.blocked) {
            skippedSensitiveCount = Math.max(1, skippedSensitiveCount);
            updateBanners();
          }
          setStatus(els.scanStatus, res.warning || CALM_SENSITIVE_NOTICE, "warn");
          return;
        }
        vaultEntries = res.entries;
        await persistVaultEntries();
        renderVaultList();
        item.draft = res.entry.value;
        item.needsReview = false;
        item.groundingAdjusted = false;
        renderScreenshotResults();
        await persistCurrentSessionState();
        setStatus(
          els.scanStatus,
          `Saved "${res.entry.label}" (${res.entry.value}) to your profile.`,
          "ok"
        );
      };

      fillCardBtn.addEventListener("click", () => {
        notFoundRow.classList.add("hidden");
        inlineRow.classList.remove("hidden");
        inlineInput.focus();
      });
      cancelInlineBtn.addEventListener("click", () => {
        inlineRow.classList.add("hidden");
        notFoundRow.classList.remove("hidden");
      });
      saveInlineBtn.addEventListener("click", () => commitInlineSave().catch(() => {}));
      inlineInput.addEventListener("keydown", (evt) => {
        if (evt.key === "Enter") {
          evt.preventDefault();
          commitInlineSave().catch(() => {});
        }
      });

      inlineRow.append(inlineInput, saveInlineBtn, cancelInlineBtn);
      li.append(top, notFoundRow, inlineRow);
      els.screenshotList.appendChild(li);
      continue;
    }

    const ta = document.createElement("textarea");
    ta.className = "preview-input";
    ta.rows = Math.min(4, Math.max(2, String(item.draft || "").split(/\r?\n/).length));
    ta.value = String(item.draft || "");
    ta.addEventListener("input", () => {
      item.draft = ta.value;
      persistCurrentSessionState().catch(() => {});
    });

    copyBtn.addEventListener("click", async () => {
      const ok = await copyTextWithFallback(ta.value);
      setStatus(els.scanStatus, ok ? `Copied "${item.label}".` : "Copy unavailable.", ok ? "ok" : "warn");
    });

    regenBtn.addEventListener("click", async () => {
      setStatus(els.scanStatus, `Regenerating "${item.label}"...`);
      try {
        const answerPreferences = parseAnswerPreferences({
          tone: els.toneSelect?.value || draftTone,
          customInstructions: els.gapInput.value.trim()
        });
        const res = await chrome.runtime.sendMessage({
          type: "PD_REGENERATE_FIELD",
          fields: [{ id: `shot_${idx}`, tag: "textarea", type: "textarea", label: item.label || "Question" }],
          vaultEntries,
          profileVaultText: vaultEntriesToText(vaultEntries),
          gapInstruction: answerPreferences.customInstructions,
          tone: answerPreferences.tone,
          answerPreferences,
          targetFieldId: `shot_${idx}`,
          forceGemini: true
        });
        const nextVal = res?.plan?.filled?.[0]?.value;
        if (nextVal) {
          item.draft = nextVal;
          ta.value = nextVal;
          await persistCurrentSessionState();
          setStatus(els.scanStatus, `Regenerated "${item.label}".`, "ok");
        } else {
          setStatus(els.scanStatus, "Connect Gemini AI or add an instruction to regenerate.", "warn");
        }
      } catch (err) {
        setStatus(els.scanStatus, err?.message || "Regenerate failed.", "err");
      }
    });

    li.append(top, ta);
    els.screenshotList.appendChild(li);
  }
}

async function persistVaultEntries() {
  await chrome.storage.local.set({ [STORAGE_KEYS.VAULT_ENTRIES]: vaultEntries });
  updateVaultSummary();
  updateOnboardingVisibility();
}

function renderVaultList() {
  els.vaultList.textContent = "";
  updateVaultSummary();

  if (vaultEntries.length === 0) {
    const empty = document.createElement("li");
    empty.className = "empty-note";
    empty.textContent = 'No saved info yet. Click "+ Upload Document" or "+ Add Field".';
    els.vaultList.appendChild(empty);
    return;
  }

  vaultEntries.forEach((entry, index) => {
    const li = document.createElement("li");
    li.className = "vault-item";

    const top = document.createElement("div");
    top.className = "vault-top";

    const toggleLabel = document.createElement("label");
    toggleLabel.className = "vault-toggle-label";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = entry.enabled !== false;
    checkbox.addEventListener("change", async () => {
      vaultEntries[index].enabled = checkbox.checked;
      await persistVaultEntries();
      setStatus(els.vaultStatus, `${entry.label} ${checkbox.checked ? "enabled" : "disabled"}.`);
    });

    const labelText = document.createElement("span");
    labelText.textContent = entry.label;
    toggleLabel.append(checkbox, labelText);

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "btn btn-ghost btn-xs";
    removeBtn.textContent = "Remove";
    removeBtn.addEventListener("click", async () => {
      vaultEntries.splice(index, 1);
      await persistVaultEntries();
      renderVaultList();
      setStatus(els.vaultStatus, "Removed saved field.", "warn");
    });

    top.append(toggleLabel, removeBtn);

    const valueInput = document.createElement("input");
    valueInput.type = "text";
    valueInput.value = entry.value;
    valueInput.addEventListener("change", async () => {
      const nextVal = valueInput.value.trim();
      if (isSensitiveText(`${entry.label} ${nextVal}`)) {
        valueInput.value = entry.value;
        setStatus(els.vaultStatus, getSensitiveWarning(`${entry.label} ${nextVal}`), "err");
        return;
      }
      vaultEntries[index].value = nextVal;
      const lang = detectTextLanguage(nextVal);
      vaultEntries[index].sourceLang = lang;
      vaultEntries[index].detectedLang = lang;
      await persistVaultEntries();
      setStatus(els.vaultStatus, `Updated ${entry.label}.`, "ok");
    });

    li.append(top, valueInput);
    els.vaultList.appendChild(li);
  });
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error("No active browser tab found.");
  if (tab.url && /^(chrome|edge|brave|opera|about|devtools):/i.test(tab.url)) {
    const err = new Error("Browser internal page detected — open a web form tab first.");
    err.isInternalBrowserPage = true;
    throw err;
  }
  return tab;
}

async function sendMessageToTab(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (_err) {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
    return chrome.tabs.sendMessage(tabId, message);
  }
}

async function hydrate() {
  const localArea = getLocalOnboardingStorageArea();
  const data = await localArea.get([
    STORAGE_KEYS.VAULT_ENTRIES,
    STORAGE_KEYS.ONBOARDING_DISMISSED,
    STORAGE_KEYS.ONBOARDING_SEEN,
    STORAGE_KEYS.ONBOARDING_COMPLETED,
    STORAGE_KEYS.API_KEY,
    STORAGE_KEYS.TONE
  ]);

  vaultEntries = Array.isArray(data[STORAGE_KEYS.VAULT_ENTRIES]) ? data[STORAGE_KEYS.VAULT_ENTRIES] : [];
  onboardingDismissed = Boolean(data[STORAGE_KEYS.ONBOARDING_DISMISSED]);
  onboardingCompleted = Boolean(data[STORAGE_KEYS.ONBOARDING_COMPLETED]);
  onboardingSeen = Boolean(data[STORAGE_KEYS.ONBOARDING_SEEN]);
  manualOnboardingOpen = false;
  draftTone = typeof data[STORAGE_KEYS.TONE] === "string" ? data[STORAGE_KEYS.TONE] : "concise";

  if (els.toneSelect) {
    els.toneSelect.value = draftTone === "formal" ? "professional" : draftTone;
  }

  const savedKey = typeof data[STORAGE_KEYS.API_KEY] === "string" ? data[STORAGE_KEYS.API_KEY] : "";
  els.apiKeyInput.value = savedKey;
  if (els.obApiKeyInput && savedKey) els.obApiKeyInput.value = savedKey;

  updateApiPills(savedKey);
  const onboardingGate = await openFirstTimeOnboardingOnHydrate(data, localArea);
  onboardingSeen = onboardingGate.onboardingSeen;
  onboardingCompleted = onboardingGate.onboardingCompleted;
  updateOnboardingVisibility(onboardingGate.showOnboarding);
  renderStagedOnboardingList();
  renderStagedSettingsList();
  renderVaultList();

  try {
    const tab = await getActiveTab();
    activeTabInfo = { tabId: tab.id, pageUrl: tab.url || "" };
    const sessionState = await loadPopupSessionState();
    const matchesTab =
      sessionState &&
      (sessionState.tabId === tab.id || (sessionState.pageUrl && sessionState.pageUrl === (tab.url || "")));

    if (matchesTab && sessionState.gapInstruction && els.gapInput) {
      els.gapInput.value = sessionState.gapInstruction;
      updatePresetChips();
    }

    if (matchesTab && (sessionState.scannedFields.length > 0 || (sessionState.screenshotQuestions || []).length > 0 || sessionState.scanFailed)) {
      scannedFields = sessionState.scannedFields;
      previewItems = Array.isArray(sessionState.previewItems) ? sessionState.previewItems : [];
      missingDetails = Array.isArray(sessionState.missingFields) ? sessionState.missingFields : [];
      pendingMissingIds = Array.isArray(sessionState.pendingMissingIds)
        ? sessionState.pendingMissingIds
        : computePendingMissingIds(scannedFields, previewItems, missingDetails);
      screenshotQuestions = Array.isArray(sessionState.screenshotQuestions) ? sessionState.screenshotQuestions : [];
      screenshotSummary = sessionState.screenshotSummary || "";
      skippedSensitiveCount = Number(sessionState.skippedSensitiveCount || 0);
      iframeCount = Number(sessionState.iframeCount || 0);
      lastScanFailed = Boolean(sessionState.scanFailed);
      fallbackDismissed = Boolean(sessionState.fallbackDismissed);
      els.gapInput.value = sessionState.gapInstruction || "";
      updatePresetChips();
      activeAppliedCount = Number(sessionState.appliedCount || 0);
      if (sessionState.statusMessage) {
        activeStatusMessage = sessionState.statusMessage;
        activeStatusTone = sessionState.statusTone || "";
        setScanStatus(activeStatusMessage, activeStatusTone, {
          missingApiKey: activeStatusMessage === MISSING_GEMINI_KEY_ERROR
        });
      }
      updateBanners();
      renderScannedFields(scannedFields, previewItems);
      renderScreenshotResults();
      applyPlanSourceBadge(sessionState.planSource || "");
      updateActionButtonStates();
    }
  } catch (_err) {
    // Active tab may be browser-internal; keep UI clean.
  }
}

async function handleIgnoreOnboarding() {
  onboardingSeen = true;
  onboardingCompleted = true;
  onboardingDismissed = true;
  manualOnboardingOpen = false;
  await markOnboardingCompleted(getLocalOnboardingStorageArea());
  updateOnboardingVisibility();
  switchTab("fill");
}

async function handleOnboardingSaveAndTest() {
  const apiKey = els.obApiKeyInput.value.trim();
  if (!apiKey) {
    setStatus(els.obApiStatus, "Paste your Gemini API key first, or click Skip for now.", "warn");
    return;
  }
  setStatus(els.obApiStatus, `Testing ${GEMINI_DEFAULT_MODEL}...`);
  try {
    const res = await chrome.runtime.sendMessage({
      type: "PD_TEST_CONNECTION",
      apiKey,
      model: GEMINI_DEFAULT_MODEL
    });
    if (!res?.ok) {
      throw new Error(res?.error || "Connection test failed.");
    }
    onboardingSeen = true;
    onboardingCompleted = true;
    onboardingDismissed = true;
    await chrome.storage.local.set({
      [STORAGE_KEYS.API_KEY]: apiKey,
      [STORAGE_KEYS.MODEL]: GEMINI_DEFAULT_MODEL,
      [STORAGE_KEYS.ONBOARDING_SEEN]: true,
      [STORAGE_KEYS.ONBOARDING_COMPLETED]: true,
      [STORAGE_KEYS.ONBOARDING_DISMISSED]: true
    });
    els.apiKeyInput.value = apiKey;
    updateApiPills(apiKey);
    setStatus(els.obApiStatus, `Connected (${GEMINI_DEFAULT_MODEL}, ${res.latencyMs}ms).`, "ok");
  } catch (err) {
    setStatus(els.obApiStatus, err?.message || "Connection test failed.", "err");
  }
}

function mergeSafeVaultEntries(incomingEntries) {
  const byKey = new Map(
    vaultEntries.map((item, idx) => [String(item.label || "").trim().toLowerCase(), idx])
  );
  let added = 0;
  for (const item of incomingEntries) {
    const label = String(item?.label || "").trim();
    const value = String(item?.value || "").trim();
    if (!label || !value || isSensitiveText(`${label} ${value}`)) continue;
    const key = label.toLowerCase();
    const lang = detectTextLanguage(value, item?.sourceLang || item?.detectedLang);
    if (byKey.has(key)) {
      vaultEntries[byKey.get(key)].value = value;
      vaultEntries[byKey.get(key)].enabled = true;
      vaultEntries[byKey.get(key)].sourceLang = lang;
      vaultEntries[byKey.get(key)].detectedLang = lang;
    } else {
      const idx = vaultEntries.length;
      vaultEntries.push({
        id: `v_${Date.now()}_${idx}`,
        label,
        value,
        enabled: true,
        sourceLang: lang,
        detectedLang: lang
      });
      byKey.set(key, idx);
    }
    added += 1;
  }
  return added;
}

async function handleDocumentExtract({ textContent = "", fileBase64 = "", mimeType = "text/plain" }) {
  const targetStatus = docUploadTarget === "settings" ? els.vaultStatus : els.onboardingStatus;
  setStatus(targetStatus, "Reading document safely...");

  try {
    const res = await chrome.runtime.sendMessage({
      type: "PD_IMPORT_DOCUMENT",
      textContent,
      fileBase64,
      mimeType,
      apiKey: els.obApiKeyInput?.value?.trim() || els.apiKeyInput?.value?.trim() || undefined
    });

    if (!res?.ok) {
      setStatus(targetStatus, res?.error || "Could not extract details from document.", "err");
      return;
    }

    const extracted = Array.isArray(res.entries)
      ? res.entries.filter((e) => e && e.label && e.value && !isSensitiveText(`${e.label} ${e.value}`))
      : [];

    if (extracted.length === 0) {
      setStatus(targetStatus, res.summary || "No safe fields found—add info manually.", "warn");
      return;
    }

    const targetList =
      docUploadTarget === "settings" ? stagedSettingsEntries : stagedOnboardingEntries;
    for (const item of extracted) {
      const idx = targetList.findIndex(
        (e) => e.label.toLowerCase() === item.label.toLowerCase()
      );
      if (idx >= 0) targetList[idx].value = item.value;
      else targetList.push({ label: item.label, value: item.value });
    }

    if (docUploadTarget === "settings") {
      renderStagedSettingsList();
      setStatus(
        els.vaultStatus,
        res.summary || `Previewing ${extracted.length} field(s) — click Save Selected Info to store.`,
        "ok"
      );
    } else {
      renderStagedOnboardingList();
      setStatus(els.onboardingStatus, res.summary || `Loaded ${extracted.length} field(s) to review.`, "ok");
    }
  } catch (err) {
    setStatus(targetStatus, err?.message || "Document import failed.", "err");
  }
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

async function handleFileSelected(file) {
  if (!file) return;
  const name = String(file.name || "").toLowerCase();
  const isTextLike =
    file.type.startsWith("text/") || /\.(txt|md|csv|json)$/i.test(name);

  if (isTextLike) {
    const textContent = await file.text();
    await handleDocumentExtract({ textContent, mimeType: "text/plain" });
    return;
  }

  const buf = await file.arrayBuffer();
  const fileBase64 = arrayBufferToBase64(buf);
  const mimeType =
    file.type ||
    (name.endsWith(".pdf") ? "application/pdf" : "application/octet-stream");
  await handleDocumentExtract({ fileBase64, mimeType });
}

function handleOnboardingCommitCustomField() {
  const label = els.obNewLabel.value.trim();
  const value = els.obNewValue.value.trim();
  if (!label || !value) return;

  if (isSensitiveText(`${label} ${value}`)) {
    setStatus(els.onboardingStatus, getSensitiveWarning(`${label} ${value}`), "err");
    return;
  }

  const existingIdx = stagedOnboardingEntries.findIndex(
    (e) => e.label.toLowerCase() === label.toLowerCase()
  );
  if (existingIdx >= 0) stagedOnboardingEntries[existingIdx].value = value;
  else stagedOnboardingEntries.push({ label, value });

  els.obNewLabel.value = "";
  els.obNewValue.value = "";
  els.obAddFieldForm.classList.add("hidden");
  renderStagedOnboardingList();
  setStatus(els.onboardingStatus, `Added "${label}". Click Save Selected Info when ready.`, "ok");
}

async function handleSaveOnboarding() {
    const validItems = stagedOnboardingEntries
    .map((item) => {
      const label = String(item.label || "").trim();
      const value = String(item.value || "").trim();
      const lang = detectTextLanguage(value, item.sourceLang || item.detectedLang);
      return {
        label,
        value,
        sourceLang: lang,
        detectedLang: lang
      };
    })
    .filter((item) => item.label && item.value);

  if (validItems.length === 0) {
    setStatus(els.onboardingStatus, 'Add or upload info above, or click "Skip for now".', "warn");
    return;
  }

  for (const item of validItems) {
    if (isSensitiveText(`${item.label} ${item.value}`)) {
      setStatus(els.onboardingStatus, getSensitiveWarning(`${item.label} ${item.value}`), "err");
      return;
    }
  }

  mergeSafeVaultEntries(validItems);
  onboardingSeen = true;
  onboardingCompleted = true;
  onboardingDismissed = true;
  manualOnboardingOpen = false;
  await chrome.storage.local.set({
    [STORAGE_KEYS.VAULT_ENTRIES]: vaultEntries,
    [STORAGE_KEYS.ONBOARDING_SEEN]: true,
    [STORAGE_KEYS.ONBOARDING_COMPLETED]: true,
    [STORAGE_KEYS.ONBOARDING_DISMISSED]: true
  });

  stagedOnboardingEntries = [];
  renderStagedOnboardingList();
  renderVaultList();
  updateOnboardingVisibility();
  setStatus(els.vaultStatus, "Saved your info locally.", "ok");
}

async function handleAddVaultSubmit(event) {
  event.preventDefault();
  const label = els.newFieldLabel.value.trim();
  const value = els.newFieldValue.value.trim();
  if (!label || !value) return;

  if (isSensitiveText(`${label} ${value}`)) {
    setStatus(els.vaultStatus, getSensitiveWarning(`${label} ${value}`), "err");
    return;
  }

  mergeSafeVaultEntries([{ label, value }]);
  await persistVaultEntries();
  renderVaultList();
  els.addVaultForm.reset();
  els.addVaultForm.classList.add("hidden");
  setStatus(els.vaultStatus, `Saved "${label}".`, "ok");
}

async function handleWipeData() {
  await chrome.storage.local.remove([
    STORAGE_KEYS.VAULT_ENTRIES,
    STORAGE_KEYS.API_KEY,
    STORAGE_KEYS.MODEL,
    STORAGE_KEYS.TONE
  ]);
  await clearPopupSessionState();
  vaultEntries = [];
  stagedOnboardingEntries = [];
  stagedSettingsEntries = [];
  onboardingSeen = true;
  onboardingCompleted = true;
  onboardingDismissed = true;
  manualOnboardingOpen = false;
  await markOnboardingCompleted(getLocalOnboardingStorageArea());
  draftTone = "concise";
  scannedFields = [];
  previewItems = [];
  missingDetails = [];
  pendingMissingIds = [];
  screenshotQuestions = [];
  screenshotSummary = "";
  skippedSensitiveCount = 0;
  iframeCount = 0;
  activeAppliedCount = 0;
  els.apiKeyInput.value = "";
  if (els.obApiKeyInput) els.obApiKeyInput.value = "";
  lastScanFailed = false;
  fallbackDismissed = false;
  if (els.toneSelect) {
    els.toneSelect.value = draftTone === "formal" ? "professional" : draftTone;
  }
  updateBanners();
  applyPlanSourceBadge("");
  renderStagedOnboardingList();
  renderStagedSettingsList();
  renderScannedFields([]);
  renderScreenshotResults();
  updateActionButtonStates();
  updateApiPills("");
  renderVaultList();
  updateOnboardingVisibility();
  setStatus(els.vaultStatus, "Cleared your saved info and API settings.", "warn");
}

function openConnectGeminiSetup() {
  switchTab("settings");
  const target = els.apiKeyInput || (typeof document !== "undefined" ? document.getElementById("apiHeading") : null);
  target?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  els.apiKeyInput?.focus?.();
}

export function renderMissingKeyBanner(statusEl, onOpenSetup) {
  if (!statusEl) return;
  statusEl.textContent = `${MISSING_GEMINI_KEY_ERROR} `;
  statusEl.className = "status-line err";
  if (typeof document !== "undefined" && typeof statusEl.appendChild === "function") {
    const jumpBtn = document.createElement("button");
    jumpBtn.type = "button";
    jumpBtn.className = "btn-link";
    jumpBtn.textContent = "Open My Profile & Setup → Connect Gemini AI";
    jumpBtn.addEventListener("click", () => onOpenSetup?.());
    statusEl.appendChild(jumpBtn);
  }
}

function setScanStatus(text, tone = "", { missingApiKey = false } = {}) {
  activeStatusMessage = text;
  activeStatusTone = missingApiKey ? "err" : tone;
  if (missingApiKey) {
    activeStatusMessage = MISSING_GEMINI_KEY_ERROR;
    renderMissingKeyBanner(els.scanStatus, openConnectGeminiSetup);
    return;
  }
  setStatus(els.scanStatus, text, tone);
}

async function handleScanPage() {
  setScanStatus("Scanning this form...");
  applyPlanSourceBadge("");
  previewItems = [];
  missingDetails = [];
  pendingMissingIds = [];
  activeAppliedCount = 0;
  lastScanFailed = false;
  fallbackDismissed = false;
  updateActionButtonStates();
  updateBanners();

  try {
    const tab = await getActiveTab();
    activeTabInfo = { tabId: tab.id, pageUrl: tab.url || "" };
    const res = await sendMessageToTab(tab.id, { type: "PD_SCAN" });
    scannedFields = Array.isArray(res?.fields) ? res.fields : [];
    skippedSensitiveCount = Number(res?.skippedSensitiveCount || 0);
    iframeCount = Number(res?.iframeCount || 0);
    if (scannedFields.length > 0) {
      screenshotQuestions = [];
      screenshotSummary = "";
      renderScreenshotResults();
    }
    pendingMissingIds = scannedFields.map((f) => f.id);
    renderScannedFields(scannedFields);
    updateActionButtonStates();

    if (scannedFields.length === 0) {
      updateBanners();
      if (shouldAutoCaptureFallback({ scannedCount: 0, iframeCount, scanFailed: false })) {
        await handleCaptureFallback({ fromAutoScan: true });
      } else {
        setScanStatus("No fillable fields detected here — capture below for copy-ready answers.", "warn");
        await persistCurrentSessionState();
      }
      return;
    }

    updateBanners();
    await handleDraftMissingOrRegenerate({ forceGemini: false });
  } catch (err) {
    scannedFields = [];
    lastScanFailed = true;
    renderScannedFields([]);
    updateActionButtonStates();
    if (shouldAutoCaptureFallback({
      scannedCount: 0,
      iframeCount,
      scanFailed: true,
      isInternalPage: Boolean(err?.isInternalBrowserPage)
    })) {
      updateBanners();
      await handleCaptureFallback({ fromAutoScan: true });
      return;
    }
    setScanStatus(err?.message || "This form could not be scanned directly.", "warn");
    updateBanners();
    await persistCurrentSessionState();
  }
}

async function handleDraftMissingOrRegenerate({ targetFieldId = "", forceGemini = false } = {}) {
  if (scannedFields.length === 0) return;
  syncPreviewFromInputs(false);

  if ((forceGemini || targetFieldId) && !hasSavedKey) {
    setScanStatus(MISSING_GEMINI_KEY_ERROR, "err", { missingApiKey: true });
    await persistCurrentSessionState();
    return;
  }

  setScanStatus(
    targetFieldId ? "Rewriting answer with Gemini..." : "Preparing answers & highlights..."
  );

  try {
    const answerPreferences = parseAnswerPreferences({
      tone: els.toneSelect?.value || draftTone,
      customInstructions: els.gapInput.value.trim()
    });
    const response = await chrome.runtime.sendMessage({
      type: targetFieldId ? "PD_REGENERATE_FIELD" : "PD_PLAN_FILL",
      fields: scannedFields,
      vaultEntries,
      profileVaultText: vaultEntriesToText(vaultEntries),
      gapInstruction: answerPreferences.customInstructions,
      tone: answerPreferences.tone,
      answerPreferences,
      existingFills: previewItems,
      targetFieldId,
      forceGemini
    });

    if (response?.missingApiKey && !response?.ok) {
      setScanStatus(response.error || MISSING_GEMINI_KEY_ERROR, "err", { missingApiKey: true });
      await persistCurrentSessionState();
      return;
    }

    if (!response?.ok || !response.plan) {
      throw new Error(response?.error || "Could not prepare answers.");
    }

    const plan = response.plan;
    previewItems = (plan.filled || []).map(({ id, value, trust, source }) => ({
      id,
      value,
      trust: trust || "draft",
      source: source || "vault"
    }));
    missingDetails = Array.isArray(plan.missing) ? plan.missing : [];
    pendingMissingIds = computePendingMissingIds(scannedFields, previewItems, missingDetails);
    activeAppliedCount = 0;

    renderScannedFields(scannedFields, previewItems);
    syncPreviewFromInputs(false);

    const tab = await getActiveTab();
    activeTabInfo = { tabId: tab.id, pageUrl: tab.url || "" };
    await sendMessageToTab(tab.id, { type: "PD_PREVIEW", filled: previewItems });

    applyPlanSourceBadge(response.source);
    if (response.missingApiKey) {
      setScanStatus(MISSING_GEMINI_KEY_ERROR, "err", { missingApiKey: true });
    } else {
      const baseMsg = plan.summary || `Ready: ${previewItems.length} answer(s) highlighted in Amber.`;
      const suffix = response.fallbackReason ? ` (${response.fallbackReason})` : "";
      setScanStatus(`${baseMsg}${suffix}`, previewItems.length > 0 ? "ok" : "warn");
    }
    updateActionButtonStates();
    await persistCurrentSessionState();
  } catch (err) {
    setScanStatus(err?.message || "Could not write answers.", "err");
  }
}

async function handleCaptureFallback({ fromAutoScan = false } = {}) {
  if (!hasSavedKey) {
    setScanStatus(MISSING_GEMINI_KEY_ERROR, "err", { missingApiKey: true });
    await persistCurrentSessionState();
    return;
  }

  setScanStatus(
    fromAutoScan
      ? iframeCount > 0
        ? "Form is inside a restricted frame — reading screenshot with Gemini..."
        : "Direct scan blocked or empty — reading screenshot with Gemini..."
      : "Capturing screenshot & reading form questions..."
  );
  try {
    const answerPreferences = parseAnswerPreferences({
      tone: els.toneSelect?.value || draftTone,
      customInstructions: els.gapInput.value.trim()
    });
    const res = await chrome.runtime.sendMessage({
      type: "PD_CAPTURE_AND_EXTRACT",
      vaultEntries,
      profileVaultText: vaultEntriesToText(vaultEntries),
      userInstruction: answerPreferences.customInstructions,
      tone: answerPreferences.tone,
      answerPreferences
    });

    const incomingQuestions = Array.isArray(res?.questions) ? res.questions : [];
    const hadPreviousBatch = screenshotQuestions.length > 0;
    const merged = hadPreviousBatch
      ? mergeScreenshotQuestions(screenshotQuestions, incomingQuestions)
      : { questions: incomingQuestions, addedCount: incomingQuestions.length, updatedCount: 0 };

    screenshotQuestions = merged.questions;
    if (hadPreviousBatch && res?.ok && incomingQuestions.length > 0) {
      screenshotSummary = `Showing ${screenshotQuestions.length} total answer(s) (${merged.addedCount} new, ${merged.updatedCount} updated at top).`;
    } else {
      screenshotSummary = res?.summary || res?.error || "";
    }
    renderScreenshotResults();
    updateBanners();
    els.copyAllScreenshotBtn?.focus?.();

    if (res?.missingApiKey) {
      setScanStatus(res.error || MISSING_GEMINI_KEY_ERROR, "err", { missingApiKey: true });
    } else if (res?.ok && screenshotQuestions.length > 0) {
      setScanStatus(
        screenshotSummary || `Extracted ${screenshotQuestions.length} copy-ready answer(s).`,
        "ok"
      );
    } else if (screenshotQuestions.length > 0) {
      setScanStatus(res?.error || "Showing your saved info for copy & paste.", "warn");
    } else {
      setScanStatus(res?.error || "No questions found in screenshot.", "warn");
    }
    await persistCurrentSessionState();
  } catch (err) {
    setScanStatus(err?.message || "Screenshot capture failed.", "err");
  }
}

async function handleApproveAndFill() {
  syncPreviewFromInputs(false, { refreshMissing: false });
  if (previewItems.length === 0) {
    if (!hasSavedKey) {
      setScanStatus(MISSING_GEMINI_KEY_ERROR, "err", { missingApiKey: true });
      await persistCurrentSessionState();
    }
    return;
  }

  const hasNonLocalFill = previewItems.some((item) => item.source === "gemini");
  if (!hasSavedKey && hasNonLocalFill) {
    setScanStatus(MISSING_GEMINI_KEY_ERROR, "err", { missingApiKey: true });
    await persistCurrentSessionState();
    return;
  }

  const fieldById = new Map(scannedFields.map((f) => [f.id, f]));
  const safePreviewItems = [];
  let blockedSensitiveTyped = 0;
  let blockedPasswordTyped = 0;
  for (const item of previewItems) {
    const f = fieldById.get(item.id);
    const combined = `${f?.label || ""} ${item.value}`;
    if (isSensitiveText(combined)) {
      blockedSensitiveTyped += 1;
      if (isPasswordText(combined)) blockedPasswordTyped += 1;
    } else {
      safePreviewItems.push(item);
    }
  }
  if (blockedSensitiveTyped > 0) {
    skippedSensitiveCount += blockedSensitiveTyped;
    updateBanners();
  }

  const effectiveWarning =
    blockedPasswordTyped > 0 ? PASSWORD_WARNING_NOTICE : CALM_SENSITIVE_NOTICE;
  if (safePreviewItems.length === 0) {
    if (blockedSensitiveTyped > 0) {
      setScanStatus(effectiveWarning, "warn");
    }
    return;
  }

  try {
    const tab = await getActiveTab();
    const res = await sendMessageToTab(tab.id, { type: "PD_APPLY", filled: safePreviewItems });
    activeAppliedCount = Number(res?.applied || 0);
    const sensitiveNote = blockedSensitiveTyped > 0 ? ` ${effectiveWarning}` : "";
    const msg =
      activeAppliedCount > 0
        ? `Filled ${activeAppliedCount} field(s).${sensitiveNote} Check the page before you submit.`
        : "Could not write directly — use per-field Copy buttons.";
    updateActionButtonStates();
    if (!hasSavedKey && pendingMissingIds.length > 0 && blockedSensitiveTyped === 0) {
      setScanStatus(MISSING_GEMINI_KEY_ERROR, "err", { missingApiKey: true });
    } else {
      setScanStatus(msg, activeAppliedCount > 0 ? "ok" : "warn");
    }
    await persistCurrentSessionState();
  } catch (err) {
    setScanStatus(err?.message || "Direct fill blocked — use Copy buttons.", "err");
  }
}

async function handleUndo() {
  try {
    const tab = await getActiveTab();
    const res = await sendMessageToTab(tab.id, { type: "PD_UNDO" });
    activeAppliedCount = 0;
    updateActionButtonStates();
    setScanStatus(`Undid ${Number(res?.undone || 0)} field(s) back to Amber preview.`, "warn");
    await persistCurrentSessionState();
  } catch (err) {
    setScanStatus(err?.message || "Undo failed.", "err");
  }
}

async function handleClearHighlights() {
  try {
    const tab = await getActiveTab();
    await sendMessageToTab(tab.id, { type: "PD_CLEAR_HIGHLIGHTS" });
  } catch (_err) {
    // Ignore tab clear errors on blocked pages.
  }
  const cleared = await clearScanSessionOnly();
  scannedFields = cleared.scannedFields;
  previewItems = cleared.previewItems;
  missingDetails = cleared.missingDetails;
  pendingMissingIds = cleared.pendingMissingIds;
  screenshotQuestions = cleared.screenshotQuestions;
  screenshotSummary = cleared.screenshotSummary;
  skippedSensitiveCount = cleared.skippedSensitiveCount;
  iframeCount = cleared.iframeCount;
  lastScanFailed = cleared.lastScanFailed;
  fallbackDismissed = cleared.fallbackDismissed;
  activeAppliedCount = cleared.activeAppliedCount;
  if (els.gapInput) els.gapInput.value = "";
  updatePresetChips();
  applyPlanSourceBadge("");
  updateBanners();
  renderScannedFields([]);
  renderScreenshotResults();
  updateActionButtonStates();
  updateVaultSummary();
  setScanStatus("Cleared current scan and drafts (saved profile kept).");
}

async function handleSaveApi() {
  const apiKey = els.apiKeyInput.value.trim();

  onboardingSeen = true;
  onboardingCompleted = true;
  onboardingDismissed = true;
  await chrome.storage.local.set({
    [STORAGE_KEYS.API_KEY]: apiKey,
    [STORAGE_KEYS.MODEL]: GEMINI_DEFAULT_MODEL,
    [STORAGE_KEYS.ONBOARDING_SEEN]: true,
    [STORAGE_KEYS.ONBOARDING_COMPLETED]: true,
    [STORAGE_KEYS.ONBOARDING_DISMISSED]: true
  });
  updateApiPills(apiKey);
  updateOnboardingVisibility();
  setStatus(els.apiStatus, "Saved Gemini setup in your browser.", "ok");
}

async function handleTestApi() {
  const apiKey = els.apiKeyInput.value.trim();
  setStatus(els.apiStatus, `Testing ${GEMINI_DEFAULT_MODEL}...`);

  try {
    const res = await chrome.runtime.sendMessage({
      type: "PD_TEST_CONNECTION",
      apiKey,
      model: GEMINI_DEFAULT_MODEL
    });
    if (!res?.ok) {
      throw new Error(res?.error || "Connection test failed.");
    }
    setStatus(els.apiStatus, `Connected (${res.model}, ${res.latencyMs}ms).`, "ok");
  } catch (err) {
    setStatus(els.apiStatus, err?.message || "Connection test failed.", "err");
  }
}

if (typeof document !== "undefined") {
  initElements();

  els.tabFill.addEventListener("click", () => switchTab("fill"));
  els.tabSettings.addEventListener("click", () => switchTab("settings"));
  els.ignoreOnboardingBtn.addEventListener("click", handleIgnoreOnboarding);
  els.obSaveTestBtn?.addEventListener("click", () => handleOnboardingSaveAndTest().catch(() => {}));
  els.obUploadDocBtn?.addEventListener("click", () => {
    docUploadTarget = "onboarding";
    els.docFileInput?.click();
  });
  els.settingsUploadDocBtn?.addEventListener("click", () => {
    docUploadTarget = "settings";
    els.docFileInput?.click();
  });
  els.settingsPasteToggleBtn?.addEventListener("click", () => {
    const isHidden = els.settingsPasteWrap?.classList.contains("hidden");
    if (isHidden) {
      els.settingsPasteWrap.classList.remove("hidden");
      els.settingsPasteToggleBtn?.setAttribute("aria-expanded", "true");
      els.settingsPasteText?.focus();
    } else {
      closePasteTextBox({
        wrapEl: els.settingsPasteWrap,
        statusEl: els.vaultStatus,
        triggerBtn: els.settingsPasteToggleBtn,
        shouldFocusTrigger: false
      });
    }
  });
  const dismissSettingsPaste = () =>
    closePasteTextBox({
      wrapEl: els.settingsPasteWrap,
      statusEl: els.vaultStatus,
      triggerBtn: els.settingsPasteToggleBtn,
      shouldFocusTrigger: true
    });
  els.settingsPasteCloseBtn?.addEventListener("click", dismissSettingsPaste);
  els.settingsPasteCancelBtn?.addEventListener("click", dismissSettingsPaste);
  els.settingsPasteWrap?.addEventListener("keydown", (evt) => {
    if (evt.key === "Escape") {
      evt.preventDefault();
      dismissSettingsPaste();
    }
  });
  els.settingsExtractPasteBtn?.addEventListener("click", () => {
    docUploadTarget = "settings";
    handleDocumentExtract({ textContent: els.settingsPasteText.value }).catch(() => {});
  });
  els.saveSettingsImportBtn?.addEventListener("click", async () => {
    const valid = stagedSettingsEntries
      .map((item) => ({
        label: String(item.label || "").trim(),
        value: String(item.value || "").trim()
      }))
      .filter((item) => item.label && item.value);
    for (const item of valid) {
      if (isSensitiveText(`${item.label} ${item.value}`)) {
        setStatus(els.vaultStatus, getSensitiveWarning(`${item.label} ${item.value}`), "err");
        return;
      }
    }
    const count = mergeSafeVaultEntries(valid);
    stagedSettingsEntries = [];
    if (els.settingsPasteText) els.settingsPasteText.value = "";
    els.settingsPasteWrap?.classList.add("hidden");
    await persistVaultEntries();
    renderStagedSettingsList();
    renderVaultList();
    setStatus(els.vaultStatus, `Saved ${count} extracted field(s) locally.`, "ok");
  });
  els.discardSettingsImportBtn?.addEventListener("click", () => {
    stagedSettingsEntries = [];
    renderStagedSettingsList();
    setStatus(els.vaultStatus, "Discarded extracted preview.");
  });
  els.docFileInput?.addEventListener("change", async (evt) => {
    const file = evt.target?.files?.[0];
    if (file) {
      await handleFileSelected(file);
      evt.target.value = "";
    }
  });
  els.obPasteToggleBtn?.addEventListener("click", () => {
    els.obPasteWrap.classList.toggle("hidden");
    els.obPasteText.focus();
  });
  els.obExtractPasteBtn?.addEventListener("click", () => {
    handleDocumentExtract({ textContent: els.obPasteText.value }).catch(() => {});
  });
  els.obAddFieldBtn?.addEventListener("click", () => {
    els.obAddFieldForm.classList.toggle("hidden");
    els.obNewLabel.focus();
  });
  els.obCommitFieldBtn?.addEventListener("click", handleOnboardingCommitCustomField);
  els.obCancelFieldBtn?.addEventListener("click", () => {
    els.obAddFieldForm.classList.add("hidden");
  });
  els.saveOnboardingBtn.addEventListener("click", () => handleSaveOnboarding().catch(() => {}));

  els.reopenOnboardingBtn.addEventListener("click", () => {
    manualOnboardingOpen = true;
    updateOnboardingVisibility();
    switchTab("fill");
  });
  els.addVaultFieldBtn.addEventListener("click", () => {
    els.addVaultForm.classList.toggle("hidden");
    els.newFieldLabel.focus();
  });
  els.cancelAddFieldBtn.addEventListener("click", () => {
    els.addVaultForm.reset();
    els.addVaultForm.classList.add("hidden");
  });
  els.addVaultForm.addEventListener("submit", handleAddVaultSubmit);
  els.wipeDataBtn.addEventListener("click", handleWipeData);

  els.scanPageBtn.addEventListener("click", () => handleScanPage().catch(() => {}));
  els.gapInput?.addEventListener("input", () => {
    updatePresetChips();
    persistCurrentSessionState().catch(() => {});
  });
  for (const btn of document.querySelectorAll("[data-preset]")) {
    btn.addEventListener("click", async () => {
      els.gapInput.value = applyInstructionPreset(els.gapInput.value, btn.dataset.preset);
      updatePresetChips();
      await persistCurrentSessionState();
    });
  }
  els.previewBtn.addEventListener("click", () =>
    handleDraftMissingOrRegenerate({ forceGemini: true }).catch(() => {})
  );
  els.toneSelect?.addEventListener("change", async () => {
    draftTone = els.toneSelect.value;
    await chrome.storage.local.set({ [STORAGE_KEYS.TONE]: draftTone });
  });
  els.copyAllScreenshotBtn?.addEventListener("click", async () => {
    const clipText = buildScreenshotCopyAllText(screenshotQuestions);
    const ok = await copyTextWithFallback(clipText);
    setStatus(
      els.scanStatus,
      ok ? `Copied ${screenshotQuestions.length} answer(s) to clipboard.` : "Copy unavailable.",
      ok ? "ok" : "warn"
    );
  });
  els.clearScreenshotBtn?.addEventListener("click", async () => {
    screenshotQuestions = [];
    screenshotSummary = "";
    renderScreenshotResults();
    await persistCurrentSessionState();
  });
  els.approveFillBtn.addEventListener("click", () => handleApproveAndFill().catch(() => {}));
  els.undoFillBtn.addEventListener("click", handleUndo);
  els.clearHighlightsBtn.addEventListener("click", handleClearHighlights);

  els.toggleKeyBtn.addEventListener("click", () => {
    const hidden = els.apiKeyInput.type === "password";
    els.apiKeyInput.type = hidden ? "text" : "password";
    els.toggleKeyBtn.textContent = hidden ? "Hide" : "Show";
    els.toggleKeyBtn.setAttribute("aria-pressed", String(hidden));
    els.toggleKeyBtn.setAttribute(
      "aria-label",
      hidden ? "Hide Gemini API key" : "Show Gemini API key"
    );
  });
  els.saveApiBtn.addEventListener("click", handleSaveApi);
  els.testApiBtn.addEventListener("click", handleTestApi);

  hydrate().catch((err) => {
    setStatus(els.scanStatus, err?.message || "Failed to initialize popup.", "err");
  });
}
