import { isSensitiveText, vaultEntriesToText } from "./matcher.js";

const STORAGE_KEYS = {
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

export const SESSION_STORAGE_KEY = "pdPopupSessionState";

const memorySessionFallback = new Map();

/**
 * Returns `chrome.storage.session` when available, falling back to `chrome.storage.local`
 * or an in-memory map so popup state never crashes if session storage is absent.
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

/**
 * Persists non-secret scan/preview state across popup close/reopen.
 */
export async function savePopupSessionState(state, storageArea = getSessionStorageArea()) {
  if (!storageArea || typeof storageArea.set !== "function") return null;
  const payload = {
    tabId: state?.tabId ?? null,
    pageUrl: String(state?.pageUrl || ""),
    scannedFields: Array.isArray(state?.scannedFields) ? state.scannedFields : [],
    previewItems: Array.isArray(state?.previewItems) ? state.previewItems : [],
    missingFields: Array.isArray(state?.missingFields) ? state.missingFields : [],
    gapInstruction: String(state?.gapInstruction || ""),
    planSource: String(state?.planSource || ""),
    statusMessage: String(state?.statusMessage || ""),
    statusTone: String(state?.statusTone || ""),
    appliedCount: Number(state?.appliedCount || 0),
    updatedAt: Date.now()
  };
  await storageArea.set({ [SESSION_STORAGE_KEY]: payload });
  return payload;
}

/**
 * Loads previously saved scan/preview session state.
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
 * Formats planned field values as `Label: Value` lines for clipboard fallback on stubborn SPAs.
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
let onboardingDismissed = false;
let voiceReadbackEnabled = true;
let selectedPet = null;
let petSleeping = false;
let companionEnabled = true;
let autoGreetEnabled = false;
let scannedFields = [];
let previewItems = [];
let missingDetails = [];
let activeTabInfo = { tabId: null, pageUrl: "" };
let activePlanSource = "";
let activeStatusMessage = "";
let activeStatusTone = "";
let activeAppliedCount = 0;
let lastSpokenText = "";
let mediaRecorder = null;
let mediaStream = null;
let recordedChunks = [];
let activeAudioPlayer = null;

let els = {};

function initElements() {
  els = {
    vaultSummaryPill: document.getElementById("vaultSummaryPill"),
    tabFill: document.getElementById("tabFill"),
    tabSettings: document.getElementById("tabSettings"),
    fillView: document.getElementById("fillView"),
    settingsView: document.getElementById("settingsView"),
    petOnboardingBar: document.getElementById("petOnboardingBar"),
    skipPetPickerBtn: document.getElementById("skipPetPickerBtn"),
    onboardingCard: document.getElementById("onboardingCard"),
    ignoreOnboardingBtn: document.getElementById("ignoreOnboardingBtn"),
    saveOnboardingBtn: document.getElementById("saveOnboardingBtn"),
    onboardingStatus: document.getElementById("onboardingStatus"),
    obName: document.getElementById("obName"),
    obEmail: document.getElementById("obEmail"),
    obRole: document.getElementById("obRole"),
    obLinks: document.getElementById("obLinks"),
    obBio: document.getElementById("obBio"),
    fieldCountPill: document.getElementById("fieldCountPill"),
    scanPageBtn: document.getElementById("scanPageBtn"),
    clearHighlightsBtn: document.getElementById("clearHighlightsBtn"),
    gapInput: document.getElementById("gapInput"),
    previewBtn: document.getElementById("previewBtn"),
    voiceRecordBtn: document.getElementById("voiceRecordBtn"),
    voiceUploadBtn: document.getElementById("voiceUploadBtn"),
    voiceFileInput: document.getElementById("voiceFileInput"),
    voiceReadbackToggle: document.getElementById("voiceReadbackToggle"),
    speakSummaryBtn: document.getElementById("speakSummaryBtn"),
    voiceStatus: document.getElementById("voiceStatus"),
    scanStatus: document.getElementById("scanStatus"),
    planSourcePill: document.getElementById("planSourcePill"),
    missingWrap: document.getElementById("missingWrap"),
    missingPills: document.getElementById("missingPills"),
    fieldList: document.getElementById("fieldList"),
    approveFillBtn: document.getElementById("approveFillBtn"),
    fillCopyFallbackBtn: document.getElementById("fillCopyFallbackBtn"),
    undoFillBtn: document.getElementById("undoFillBtn"),
    reopenOnboardingBtn: document.getElementById("reopenOnboardingBtn"),
    addVaultFieldBtn: document.getElementById("addVaultFieldBtn"),
    addVaultForm: document.getElementById("addVaultForm"),
    newFieldLabel: document.getElementById("newFieldLabel"),
    newFieldValue: document.getElementById("newFieldValue"),
    cancelAddFieldBtn: document.getElementById("cancelAddFieldBtn"),
    vaultList: document.getElementById("vaultList"),
    wipeDataBtn: document.getElementById("wipeDataBtn"),
    vaultStatus: document.getElementById("vaultStatus"),
    companionEnabledToggle: document.getElementById("companionEnabledToggle"),
    autoGreetToggle: document.getElementById("autoGreetToggle"),
    companionSleepBtn: document.getElementById("companionSleepBtn"),
    companionStatus: document.getElementById("companionStatus"),
    apiStatusPill: document.getElementById("apiStatusPill"),
    apiKeyInput: document.getElementById("apiKeyInput"),
    proxyUrlInput: document.getElementById("proxyUrlInput"),
    toggleKeyBtn: document.getElementById("toggleKeyBtn"),
    saveApiBtn: document.getElementById("saveApiBtn"),
    testApiBtn: document.getElementById("testApiBtn"),
    apiStatus: document.getElementById("apiStatus")
  };
}

function setStatus(el, text, tone = "") {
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

function updateOnboardingVisibility() {
  const shouldShow = !onboardingDismissed && vaultEntries.length === 0;
  els.onboardingCard.classList.toggle("hidden", !shouldShow);
}

function updateVaultSummary() {
  const activeCount = vaultEntries.filter((e) => e.enabled !== false && String(e.value || "").trim()).length;
  els.vaultSummaryPill.textContent = `${activeCount} vault ${activeCount === 1 ? "field" : "fields"}`;
  els.vaultSummaryPill.className = `pill ${activeCount > 0 ? "pill-sage" : "pill-muted"}`;
}

function updateApiPill(apiKey, proxyUrl) {
  const hasProxy = Boolean(proxyUrl && proxyUrl.trim());
  const hasKey = Boolean(apiKey && apiKey.trim());
  if (hasProxy) {
    els.apiStatusPill.textContent = "Proxy ready";
    els.apiStatusPill.className = "pill pill-sage";
  } else if (hasKey) {
    els.apiStatusPill.textContent = "Sarvam 105B ready";
    els.apiStatusPill.className = "pill pill-sage";
  } else {
    els.apiStatusPill.textContent = "Local mode";
    els.apiStatusPill.className = "pill pill-muted";
  }
}

function applyPlanSourceBadge(source) {
  activePlanSource = String(source || "");
  if (!activePlanSource) {
    els.planSourcePill.classList.add("hidden");
    return;
  }
  els.planSourcePill.classList.remove("hidden");
  if (activePlanSource === "sarvam-105b" || activePlanSource === "sarvam-105b-proxy") {
    els.planSourcePill.textContent = "Sarvam 105B";
    els.planSourcePill.className = "pill pill-sage";
  } else if (activePlanSource === "fallback-local") {
    els.planSourcePill.textContent = "Local Fallback";
    els.planSourcePill.className = "pill pill-amber";
  } else {
    els.planSourcePill.textContent = "Local Vault";
    els.planSourcePill.className = "pill pill-muted";
  }
}

function updateActionButtonStates() {
  const hasPreview = previewItems.length > 0;
  els.previewBtn.disabled = scannedFields.length === 0;
  els.approveFillBtn.disabled = !hasPreview;
  els.fillCopyFallbackBtn.disabled = !hasPreview;
  els.undoFillBtn.disabled = activeAppliedCount <= 0;
  if (els.speakSummaryBtn) {
    els.speakSummaryBtn.disabled = !(lastSpokenText || activeStatusMessage);
  }
}

async function persistCurrentSessionState() {
  await savePopupSessionState({
    tabId: activeTabInfo.tabId,
    pageUrl: activeTabInfo.pageUrl,
    scannedFields,
    previewItems,
    missingFields: missingDetails,
    gapInstruction: els.gapInput.value.trim(),
    planSource: activePlanSource,
    statusMessage: activeStatusMessage,
    statusTone: activeStatusTone,
    appliedCount: activeAppliedCount
  });
}

function renderMissingPills() {
  els.missingPills.textContent = "";
  if (scannedFields.length === 0) {
    els.missingWrap.classList.add("hidden");
    return;
  }

  const reasonById = new Map(missingDetails.map((m) => [m.id, m.reason || m.question || ""]));
  const filledIds = new Set(previewItems.map((i) => i.id));
  const missing = scannedFields.filter((f) => !filledIds.has(f.id));
  if (missing.length === 0) {
    els.missingWrap.classList.add("hidden");
    return;
  }

  els.missingWrap.classList.remove("hidden");
  for (const field of missing) {
    const pill = document.createElement("span");
    pill.className = "pill pill-amber";
    pill.textContent = field.label || field.id;
    const reason = reasonById.get(field.id);
    if (reason) {
      pill.title = reason;
    }
    els.missingPills.appendChild(pill);
  }
}

function syncPreviewFromInputs(shouldPersist = true) {
  const inputs = els.fieldList.querySelectorAll(".preview-input");
  const updated = [];
  for (const input of inputs) {
    const value = input.value.trim();
    if (value) {
      updated.push({ id: input.dataset.fieldId, value });
    }
  }
  previewItems = updated;
  updateActionButtonStates();
  renderMissingPills();
  if (shouldPersist) {
    persistCurrentSessionState().catch(() => {});
  }
}

function renderScannedFields(fields, planItems = []) {
  const planById = new Map(planItems.map((i) => [i.id, i]));
  els.fieldCountPill.textContent = `${fields.length} ${fields.length === 1 ? "field" : "fields"}`;
  els.fieldList.textContent = "";

  if (fields.length === 0) {
    const empty = document.createElement("li");
    empty.className = "empty-note";
    empty.textContent = "No visible, non-sensitive editable fields detected on this page.";
    els.fieldList.appendChild(empty);
    renderMissingPills();
    return;
  }

  for (const field of fields) {
    const match = planById.get(field.id);
    const li = document.createElement("li");
    li.className = match ? "field-item has-preview" : "field-item";

    const top = document.createElement("div");
    top.className = "field-top";

    const labelSpan = document.createElement("span");
    labelSpan.className = "field-label";
    labelSpan.textContent = field.label || field.id;
    labelSpan.title = field.placeholder ? `${field.label} (${field.placeholder})` : field.label;

    const metaSpan = document.createElement("span");
    metaSpan.className = "field-meta";
    metaSpan.textContent = `${field.id} · ${field.type}`;

    top.append(labelSpan, metaSpan);
    li.appendChild(top);

    const proposedValue = match ? String(match.value ?? "") : "";
    const isMultiLine =
      field.tag === "textarea" ||
      field.tag === "contenteditable" ||
      /\r?\n/.test(proposedValue);

    const previewInput = document.createElement(isMultiLine ? "textarea" : "input");
    if (isMultiLine) {
      previewInput.rows = Math.min(4, Math.max(2, proposedValue.split(/\r?\n/).length));
    } else {
      previewInput.type = "text";
    }
    previewInput.className = "preview-input";
    previewInput.dataset.fieldId = field.id;
    previewInput.placeholder = "Proposed or manual value";
    previewInput.value = proposedValue;
    previewInput.addEventListener("input", syncPreviewFromInputs);

    li.appendChild(previewInput);
    els.fieldList.appendChild(li);
  }

  renderMissingPills();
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
    empty.textContent = "No saved fields yet. Click + to add one.";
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
    removeBtn.className = "btn btn-ghost btn-sm";
    removeBtn.textContent = "Remove";
    removeBtn.addEventListener("click", async () => {
      vaultEntries.splice(index, 1);
      await persistVaultEntries();
      renderVaultList();
      setStatus(els.vaultStatus, "Removed vault entry.", "warn");
    });

    top.append(toggleLabel, removeBtn);

    const valueInput = document.createElement("input");
    valueInput.type = "text";
    valueInput.value = entry.value;
    valueInput.addEventListener("change", async () => {
      const nextVal = valueInput.value.trim();
      if (isSensitiveText(`${entry.label} ${nextVal}`)) {
        valueInput.value = entry.value;
        setStatus(els.vaultStatus, "Sensitive IDs, passwords, OTPs, or CVVs cannot be stored.", "err");
        return;
      }
      vaultEntries[index].value = nextVal;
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
    throw new Error("Browser internal pages cannot be scanned. Open a standard webpage.");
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

function updateCompanionUI() {
  const resolved = selectedPet || "panda";
  if (els.petOnboardingBar) {
    els.petOnboardingBar.classList.toggle("hidden", Boolean(selectedPet));
  }
  if (els.companionEnabledToggle) {
    els.companionEnabledToggle.checked = companionEnabled;
  }
  if (els.autoGreetToggle) {
    els.autoGreetToggle.checked = autoGreetEnabled;
  }
  if (els.companionSleepBtn) {
    els.companionSleepBtn.textContent = petSleeping ? "☀️ Wake Pet" : "💤 Sleep";
  }
  if (typeof document !== "undefined") {
    for (const btn of document.querySelectorAll("[data-pet-setting]")) {
      btn.classList.toggle("active", btn.dataset.petSetting === resolved);
    }
    for (const btn of document.querySelectorAll("[data-pet-pick]")) {
      btn.classList.toggle("active", btn.dataset.petPick === resolved);
    }
  }
}

async function syncCompanionPrefs(updates = {}) {
  const res = await chrome.runtime.sendMessage({
    type: "PD_SET_COMPANION_PREFS",
    ...updates
  });
  const prefs = res?.prefs || {
    selectedPet: updates.selectedPet ?? selectedPet,
    resolvedPet: updates.selectedPet ?? selectedPet ?? "panda",
    petSleeping: updates.petSleeping ?? petSleeping,
    companionEnabled: updates.companionEnabled ?? companionEnabled,
    autoGreetEnabled: updates.autoGreetEnabled ?? autoGreetEnabled,
    voiceReadbackEnabled
  };
  selectedPet = prefs.selectedPet;
  petSleeping = Boolean(prefs.petSleeping);
  companionEnabled = prefs.companionEnabled !== false;
  autoGreetEnabled = Boolean(prefs.autoGreetEnabled);
  updateCompanionUI();

  try {
    const tab = await getActiveTab();
    await sendMessageToTab(tab.id, { type: "PD_COMPANION_SYNC", prefs });
  } catch (_err) {
    // Active tab may be browser-internal or not scannable.
  }
}

async function hydrate() {
  const data = await chrome.storage.local.get([
    STORAGE_KEYS.VAULT_ENTRIES,
    STORAGE_KEYS.ONBOARDING_DISMISSED,
    STORAGE_KEYS.API_KEY,
    STORAGE_KEYS.PROXY_URL,
    STORAGE_KEYS.VOICE_READBACK,
    STORAGE_KEYS.SELECTED_PET,
    STORAGE_KEYS.PET_SLEEPING,
    STORAGE_KEYS.COMPANION_ENABLED,
    STORAGE_KEYS.AUTO_GREET
  ]);

  vaultEntries = Array.isArray(data[STORAGE_KEYS.VAULT_ENTRIES]) ? data[STORAGE_KEYS.VAULT_ENTRIES] : [];
  onboardingDismissed = Boolean(data[STORAGE_KEYS.ONBOARDING_DISMISSED]);
  voiceReadbackEnabled = data[STORAGE_KEYS.VOICE_READBACK] !== false;
  selectedPet = ["panda", "dog", "cat", "bear"].includes(data[STORAGE_KEYS.SELECTED_PET])
    ? data[STORAGE_KEYS.SELECTED_PET]
    : null;
  petSleeping = Boolean(data[STORAGE_KEYS.PET_SLEEPING]);
  companionEnabled = data[STORAGE_KEYS.COMPANION_ENABLED] !== false;
  autoGreetEnabled = Boolean(data[STORAGE_KEYS.AUTO_GREET]);

  if (els.voiceReadbackToggle) {
    els.voiceReadbackToggle.checked = voiceReadbackEnabled;
  }
  updateCompanionUI();

  const savedKey = typeof data[STORAGE_KEYS.API_KEY] === "string" ? data[STORAGE_KEYS.API_KEY] : "";
  const savedProxy = typeof data[STORAGE_KEYS.PROXY_URL] === "string" ? data[STORAGE_KEYS.PROXY_URL] : "";
  els.apiKeyInput.value = savedKey;
  els.proxyUrlInput.value = savedProxy;

  updateApiPill(savedKey, savedProxy);
  updateOnboardingVisibility();
  renderVaultList();

  try {
    const tab = await getActiveTab();
    activeTabInfo = { tabId: tab.id, pageUrl: tab.url || "" };
    const sessionState = await loadPopupSessionState();
    const matchesTab =
      sessionState &&
      (sessionState.tabId === tab.id || (sessionState.pageUrl && sessionState.pageUrl === (tab.url || "")));

    if (matchesTab && sessionState.scannedFields.length > 0) {
      scannedFields = sessionState.scannedFields;
      previewItems = Array.isArray(sessionState.previewItems) ? sessionState.previewItems : [];
      missingDetails = Array.isArray(sessionState.missingFields) ? sessionState.missingFields : [];
      els.gapInput.value = sessionState.gapInstruction || "";
      activeAppliedCount = Number(sessionState.appliedCount || 0);
      if (sessionState.statusMessage) {
        activeStatusMessage = sessionState.statusMessage;
        activeStatusTone = sessionState.statusTone || "";
        lastSpokenText = sessionState.statusMessage;
        setStatus(els.scanStatus, activeStatusMessage, activeStatusTone);
      }
      renderScannedFields(scannedFields, previewItems);
      applyPlanSourceBadge(sessionState.planSource || "");
      updateActionButtonStates();
    }
  } catch (_err) {
    // Active tab may be a browser-internal page; ignore session restore in that case.
  }
}

async function handleIgnoreOnboarding() {
  onboardingDismissed = true;
  await chrome.storage.local.set({ [STORAGE_KEYS.ONBOARDING_DISMISSED]: true });
  updateOnboardingVisibility();
}

async function handleSaveOnboarding() {
  const candidates = [
    { label: "Name", value: els.obName.value.trim() },
    { label: "Email", value: els.obEmail.value.trim() },
    { label: "Role", value: els.obRole.value.trim() },
    { label: "Links", value: els.obLinks.value.trim() },
    { label: "Bio", value: els.obBio.value.trim() }
  ].filter((item) => item.value.length > 0);

  if (candidates.length === 0) {
    setStatus(els.onboardingStatus, "Enter at least one field or click Ignore to skip.", "warn");
    return;
  }

  for (const item of candidates) {
    if (isSensitiveText(`${item.label} ${item.value}`)) {
      setStatus(els.onboardingStatus, "Sensitive IDs, passwords, OTPs, or CVVs are not allowed.", "err");
      return;
    }
  }

  vaultEntries = candidates.map((item, idx) => ({
    id: `v_${Date.now()}_${idx}`,
    label: item.label,
    value: item.value,
    enabled: true
  }));
  onboardingDismissed = true;
  await chrome.storage.local.set({
    [STORAGE_KEYS.VAULT_ENTRIES]: vaultEntries,
    [STORAGE_KEYS.ONBOARDING_DISMISSED]: true
  });

  renderVaultList();
  updateOnboardingVisibility();
  setStatus(els.vaultStatus, "Profile saved locally.", "ok");
}

async function handleAddVaultSubmit(event) {
  event.preventDefault();
  const label = els.newFieldLabel.value.trim();
  const value = els.newFieldValue.value.trim();
  if (!label || !value) return;

  if (isSensitiveText(`${label} ${value}`)) {
    setStatus(els.vaultStatus, "Blocked: never store Aadhaar/govt IDs, passwords, OTPs, or CVVs.", "err");
    return;
  }

  vaultEntries.push({
    id: `v_${Date.now()}`,
    label,
    value,
    enabled: true
  });
  await persistVaultEntries();
  renderVaultList();
  els.addVaultForm.reset();
  els.addVaultForm.classList.add("hidden");
  setStatus(els.vaultStatus, `Added "${label}" to local vault.`, "ok");
}

async function handleWipeData() {
  await chrome.storage.local.remove([
    STORAGE_KEYS.VAULT_ENTRIES,
    STORAGE_KEYS.ONBOARDING_DISMISSED,
    STORAGE_KEYS.API_KEY,
    STORAGE_KEYS.PROXY_URL,
    STORAGE_KEYS.VOICE_READBACK,
    STORAGE_KEYS.SELECTED_PET,
    STORAGE_KEYS.PET_SLEEPING,
    STORAGE_KEYS.COMPANION_ENABLED,
    STORAGE_KEYS.AUTO_GREET
  ]);
  await clearPopupSessionState();
  vaultEntries = [];
  onboardingDismissed = false;
  voiceReadbackEnabled = true;
  selectedPet = null;
  petSleeping = false;
  companionEnabled = true;
  autoGreetEnabled = false;
  scannedFields = [];
  previewItems = [];
  missingDetails = [];
  activeAppliedCount = 0;
  lastSpokenText = "";
  els.apiKeyInput.value = "";
  els.proxyUrlInput.value = "";
  if (els.voiceReadbackToggle) els.voiceReadbackToggle.checked = true;
  if (els.voiceStatus) setStatus(els.voiceStatus, "");
  updateCompanionUI();
  applyPlanSourceBadge("");
  renderScannedFields([]);
  updateActionButtonStates();
  updateApiPill("", "");
  renderVaultList();
  updateOnboardingVisibility();
  setStatus(els.vaultStatus, "All local vault and API settings wiped.", "warn");
}

function setScanStatus(text, tone = "") {
  activeStatusMessage = text;
  activeStatusTone = tone;
  setStatus(els.scanStatus, text, tone);
}

async function handleScanPage() {
  setScanStatus("Scanning active tab...");
  applyPlanSourceBadge("");
  previewItems = [];
  missingDetails = [];
  activeAppliedCount = 0;
  updateActionButtonStates();

  try {
    const tab = await getActiveTab();
    activeTabInfo = { tabId: tab.id, pageUrl: tab.url || "" };
    const res = await sendMessageToTab(tab.id, { type: "PD_SCAN" });
    scannedFields = Array.isArray(res?.fields) ? res.fields : [];
    renderScannedFields(scannedFields);
    updateActionButtonStates();
    setScanStatus(
      scannedFields.length > 0
        ? `Found ${scannedFields.length} editable field(s). Click Preview Plan.`
        : "No editable form, input, or textarea fields found.",
      scannedFields.length > 0 ? "ok" : "warn"
    );
    await persistCurrentSessionState();
  } catch (err) {
    scannedFields = [];
    renderScannedFields([]);
    updateActionButtonStates();
    setScanStatus(err?.message || "Could not scan this page.", "err");
  }
}

async function handlePreviewPlan() {
  if (scannedFields.length === 0) return;
  setScanStatus("Planning preview...");

  try {
    const response = await chrome.runtime.sendMessage({
      type: "PD_PLAN_FILL",
      fields: scannedFields,
      vaultEntries,
      profileVaultText: vaultEntriesToText(vaultEntries),
      gapInstruction: els.gapInput.value.trim(),
      pet: selectedPet || "panda",
      situation: scannedFields.length >= 6 ? "long-form" : "standard"
    });

    if (!response?.ok || !response.plan) {
      throw new Error(response?.error || "Failed to generate preview plan.");
    }

    const plan = response.plan;
    previewItems = (plan.filled || []).map(({ id, value }) => ({ id, value }));
    missingDetails = Array.isArray(plan.missing) ? plan.missing : [];
    activeAppliedCount = 0;
    renderScannedFields(scannedFields, plan.filled || []);
    syncPreviewFromInputs(false);

    const tab = await getActiveTab();
    activeTabInfo = { tabId: tab.id, pageUrl: tab.url || "" };
    await sendMessageToTab(tab.id, { type: "PD_PREVIEW", filled: previewItems });

    applyPlanSourceBadge(response.source);
    const baseMsg = plan.companionLine || plan.voice_summary || `Prepared ${previewItems.length} field(s).`;
    const suffix = response.fallbackReason ? ` (Fallback: ${response.fallbackReason})` : "";
    lastSpokenText = baseMsg;
    setScanStatus(`${baseMsg}${suffix}`, previewItems.length > 0 ? "ok" : "warn");
    updateActionButtonStates();
    await persistCurrentSessionState();
    if (voiceReadbackEnabled) {
      speakSummary(baseMsg).catch(() => {});
    }
  } catch (err) {
    setScanStatus(err?.message || "Preview failed.", "err");
  }
}

async function copyTextWithFallback(text) {
  if (!text) return false;
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_err) {
      // Fall through to DOM textarea copy fallback.
    }
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  const ok = typeof document.execCommand === "function" ? document.execCommand("copy") : false;
  document.body.removeChild(ta);
  return ok;
}

async function handleApproveAndFill() {
  syncPreviewFromInputs(false);
  if (previewItems.length === 0) return;

  try {
    const tab = await getActiveTab();
    const res = await sendMessageToTab(tab.id, { type: "PD_APPLY", filled: previewItems });
    activeAppliedCount = Number(res?.applied || 0);
    const msg =
      activeAppliedCount > 0
        ? `Applied ${activeAppliedCount} field(s). Review the page and submit manually.`
        : "0 fields applied. Re-click Scan Page if the page reloaded.";
    lastSpokenText = msg;
    updateActionButtonStates();
    setScanStatus(msg, activeAppliedCount > 0 ? "ok" : "warn");
    await persistCurrentSessionState();
    if (voiceReadbackEnabled && activeAppliedCount > 0) {
      speakSummary(msg).catch(() => {});
    }
  } catch (err) {
    setScanStatus(err?.message || "Failed to apply values.", "err");
  }
}

async function handleFillAndCopyFallback() {
  syncPreviewFromInputs(false);
  if (previewItems.length === 0) return;

  try {
    const tab = await getActiveTab();
    const res = await sendMessageToTab(tab.id, { type: "PD_APPLY", filled: previewItems });
    activeAppliedCount = Number(res?.applied || 0);

    const clipText = buildCopyFallbackText({ scannedFields, previewItems });
    const copied = await copyTextWithFallback(clipText);
    const msg = copied
      ? `Applied ${activeAppliedCount} field(s) and copied ${previewItems.length} fallback value(s) to clipboard.`
      : `Applied ${activeAppliedCount} field(s). Clipboard copy unavailable.`;
    lastSpokenText = msg;
    updateActionButtonStates();
    setScanStatus(msg, copied ? "ok" : "warn");
    await persistCurrentSessionState();
    if (voiceReadbackEnabled) {
      speakSummary(msg).catch(() => {});
    }
  } catch (err) {
    setScanStatus(err?.message || "Fill + Copy Fallback failed.", "err");
  }
}

async function handleUndo() {
  try {
    const tab = await getActiveTab();
    const res = await sendMessageToTab(tab.id, { type: "PD_UNDO" });
    activeAppliedCount = 0;
    updateActionButtonStates();
    setScanStatus(`Reverted ${Number(res?.undone || 0)} field(s) to preview.`, "warn");
    await persistCurrentSessionState();
  } catch (err) {
    setScanStatus(err?.message || "Undo failed.", "err");
  }
}

async function handleClearHighlights() {
  try {
    const tab = await getActiveTab();
    await sendMessageToTab(tab.id, { type: "PD_CLEAR_HIGHLIGHTS" });
    previewItems = [];
    missingDetails = [];
    activeAppliedCount = 0;
    applyPlanSourceBadge("");
    renderScannedFields(scannedFields);
    updateActionButtonStates();
    setScanStatus("Cleared highlights.");
    await persistCurrentSessionState();
  } catch (err) {
    setScanStatus(err?.message || "Could not clear highlights.", "err");
  }
}

async function ensureProxyPermission(proxyUrl) {
  if (!proxyUrl) return true;
  if (!/^https?:\/\//i.test(proxyUrl)) {
    setStatus(els.apiStatus, "Proxy URL must start with http:// or https://.", "err");
    return false;
  }
  if (typeof chrome !== "undefined" && chrome.permissions?.request) {
    const originPattern = `${new URL(proxyUrl).origin}/*`;
    const granted = await chrome.permissions.request({ origins: [originPattern] });
    if (!granted) {
      setStatus(els.apiStatus, "Host permission denied for custom proxy URL.", "err");
      return false;
    }
  }
  return true;
}

async function handleSaveApi() {
  const apiKey = els.apiKeyInput.value.trim();
  const proxyUrl = els.proxyUrlInput.value.trim();

  if (!(await ensureProxyPermission(proxyUrl))) {
    return;
  }

  await chrome.storage.local.set({
    [STORAGE_KEYS.API_KEY]: apiKey,
    [STORAGE_KEYS.PROXY_URL]: proxyUrl
  });
  updateApiPill(apiKey, proxyUrl);
  setStatus(els.apiStatus, "API settings saved locally.", "ok");
}

async function handleTestApi() {
  const apiKey = els.apiKeyInput.value.trim();
  const proxyUrl = els.proxyUrlInput.value.trim();
  if (!(await ensureProxyPermission(proxyUrl))) {
    return;
  }
  setStatus(els.apiStatus, "Testing Sarvam 105B connection...");

  try {
    const res = await chrome.runtime.sendMessage({
      type: "PD_TEST_CONNECTION",
      apiKey,
      proxyUrl
    });
    if (!res?.ok) {
      throw new Error(res?.error || "Connection test failed.");
    }
    setStatus(
      els.apiStatus,
      `Connected (${res.model} via ${res.mode}, ${res.latencyMs}ms).`,
      "ok"
    );
  } catch (err) {
    setStatus(els.apiStatus, err?.message || "Connection test failed.", "err");
  }
}

async function blobToBase64(blob) {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function transcribeAudioBlob(blob, fileName = "voice-note.webm") {
  if (!blob || blob.size === 0) {
    setStatus(els.voiceStatus, "No audio recorded.", "warn");
    return;
  }

  setStatus(els.voiceStatus, "Transcribing with Sarvam Saaras...");
  try {
    const audioBase64 = await blobToBase64(blob);
    const res = await chrome.runtime.sendMessage({
      type: "PD_VOICE_STT",
      audioBase64,
      mimeType: blob.type || "audio/webm",
      fileName
    });

    if (!res?.ok || !res.transcript) {
      setStatus(els.voiceStatus, res?.error || "Voice transcription unavailable; type in Gap-Fill Note.", "warn");
      return;
    }

    const existing = els.gapInput.value.trim();
    els.gapInput.value = existing ? `${existing}; ${res.transcript}` : res.transcript;
    setStatus(els.voiceStatus, `Saaras (${res.model}): "${res.transcript}"`, "ok");
    await persistCurrentSessionState();

    if (scannedFields.length > 0) {
      await handlePreviewPlan();
    }
  } catch (err) {
    setStatus(els.voiceStatus, err?.message || "Voice transcription failed.", "err");
  }
}

function stopActiveRecording() {
  if (mediaRecorder && mediaRecorder.state !== "inactive") {
    mediaRecorder.stop();
  }
  if (mediaStream) {
    for (const track of mediaStream.getTracks()) {
      track.stop();
    }
    mediaStream = null;
  }
  if (els.voiceRecordBtn) {
    els.voiceRecordBtn.textContent = "Voice Input (Saaras)";
    els.voiceRecordBtn.classList.remove("btn-recording");
  }
}

async function handleToggleVoiceRecord() {
  if (mediaRecorder && mediaRecorder.state === "recording") {
    stopActiveRecording();
    return;
  }

  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    setStatus(els.voiceStatus, "Mic recording unavailable here — use Audio File upload instead.", "warn");
    return;
  }

  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recordedChunks = [];
    const preferredMime = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
    mediaRecorder = preferredMime
      ? new MediaRecorder(mediaStream, { mimeType: preferredMime })
      : new MediaRecorder(mediaStream);

    mediaRecorder.ondataavailable = (evt) => {
      if (evt.data && evt.data.size > 0) {
        recordedChunks.push(evt.data);
      }
    };

    mediaRecorder.onstop = () => {
      const mimeType = mediaRecorder?.mimeType || "audio/webm";
      const blob = new Blob(recordedChunks, { type: mimeType });
      recordedChunks = [];
      mediaRecorder = null;
      transcribeAudioBlob(blob, "voice-note.webm").catch(() => {});
    };

    mediaRecorder.start();
    els.voiceRecordBtn.textContent = "Stop & Transcribe";
    els.voiceRecordBtn.classList.add("btn-recording");
    setStatus(els.voiceStatus, "Listening... click Stop & Transcribe when done.");
  } catch (_err) {
    stopActiveRecording();
    setStatus(
      els.voiceStatus,
      "Use the Floating Companion mic on the page, or upload an Audio File.",
      "warn"
    );
  }
}

async function speakWithBrowserFallback(text) {
  if (typeof window !== "undefined" && window.speechSynthesis && typeof SpeechSynthesisUtterance !== "undefined") {
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
    return true;
  }
  return false;
}

async function speakSummary(text) {
  const cleanText = String(text || lastSpokenText || activeStatusMessage || "").trim();
  if (!cleanText) return;

  if (activeAudioPlayer) {
    activeAudioPlayer.pause();
    activeAudioPlayer = null;
  }

  setStatus(els.voiceStatus, "Synthesizing readback with Sarvam Bulbul...");
  try {
    const res = await chrome.runtime.sendMessage({
      type: "PD_VOICE_TTS",
      text: cleanText
    });

    if (res?.ok && res.audioDataUrl && typeof Audio !== "undefined") {
      activeAudioPlayer = new Audio(res.audioDataUrl);
      await activeAudioPlayer.play();
      setStatus(els.voiceStatus, `Readback played (${res.model}).`, "ok");
      return;
    }

    const spokeLocal = await speakWithBrowserFallback(cleanText);
    setStatus(
      els.voiceStatus,
      spokeLocal
        ? "Played via browser speech fallback."
        : res?.error || "Voice readback unavailable.",
      "warn"
    );
  } catch (_err) {
    const spokeLocal = await speakWithBrowserFallback(cleanText);
    setStatus(
      els.voiceStatus,
      spokeLocal ? "Played via browser speech fallback." : "Voice readback failed.",
      "warn"
    );
  }
}

if (typeof document !== "undefined") {
  initElements();

  els.tabFill.addEventListener("click", () => switchTab("fill"));
  els.tabSettings.addEventListener("click", () => switchTab("settings"));
  els.ignoreOnboardingBtn.addEventListener("click", handleIgnoreOnboarding);
  els.saveOnboardingBtn.addEventListener("click", handleSaveOnboarding);
  els.reopenOnboardingBtn.addEventListener("click", async () => {
    onboardingDismissed = false;
    await chrome.storage.local.set({ [STORAGE_KEYS.ONBOARDING_DISMISSED]: false });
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

  els.scanPageBtn.addEventListener("click", handleScanPage);
  els.previewBtn.addEventListener("click", handlePreviewPlan);
  els.voiceRecordBtn.addEventListener("click", handleToggleVoiceRecord);
  els.voiceUploadBtn.addEventListener("click", () => els.voiceFileInput.click());
  els.voiceFileInput.addEventListener("change", async (evt) => {
    const file = evt.target?.files?.[0];
    if (file) {
      await transcribeAudioBlob(file, file.name || "audio.webm");
      evt.target.value = "";
    }
  });
  els.voiceReadbackToggle.addEventListener("change", async () => {
    voiceReadbackEnabled = els.voiceReadbackToggle.checked;
    await chrome.storage.local.set({ [STORAGE_KEYS.VOICE_READBACK]: voiceReadbackEnabled });
    setStatus(
      els.voiceStatus,
      voiceReadbackEnabled ? "Bulbul voice readback enabled." : "Bulbul voice readback muted."
    );
  });
  els.speakSummaryBtn.addEventListener("click", () => {
    speakSummary(lastSpokenText || activeStatusMessage).catch(() => {});
  });
  els.approveFillBtn.addEventListener("click", handleApproveAndFill);
  els.fillCopyFallbackBtn.addEventListener("click", handleFillAndCopyFallback);
  els.undoFillBtn.addEventListener("click", handleUndo);
  els.clearHighlightsBtn.addEventListener("click", handleClearHighlights);

  els.toggleKeyBtn.addEventListener("click", () => {
    const hidden = els.apiKeyInput.type === "password";
    els.apiKeyInput.type = hidden ? "text" : "password";
    els.toggleKeyBtn.textContent = hidden ? "Hide" : "Show";
  });
  els.saveApiBtn.addEventListener("click", handleSaveApi);
  els.testApiBtn.addEventListener("click", handleTestApi);

  els.skipPetPickerBtn?.addEventListener("click", async () => {
    await syncCompanionPrefs({ selectedPet: "panda" });
  });
  for (const btn of document.querySelectorAll("[data-pet-pick]")) {
    btn.addEventListener("click", async () => {
      await syncCompanionPrefs({ selectedPet: btn.dataset.petPick, petSleeping: false });
    });
  }
  for (const btn of document.querySelectorAll("[data-pet-setting]")) {
    btn.addEventListener("click", async () => {
      await syncCompanionPrefs({ selectedPet: btn.dataset.petSetting, petSleeping: false });
      setStatus(els.companionStatus, `Switched companion to ${btn.textContent.trim()}.`, "ok");
    });
  }
  els.companionEnabledToggle?.addEventListener("change", async () => {
    await syncCompanionPrefs({ companionEnabled: els.companionEnabledToggle.checked });
    setStatus(
      els.companionStatus,
      els.companionEnabledToggle.checked ? "Companion visible on pages." : "Companion hidden."
    );
  });
  els.autoGreetToggle?.addEventListener("change", async () => {
    await syncCompanionPrefs({ autoGreetEnabled: els.autoGreetToggle.checked });
    setStatus(
      els.companionStatus,
      els.autoGreetToggle.checked ? "Auto-greet enabled on open." : "Auto-greet muted."
    );
  });
  els.companionSleepBtn?.addEventListener("click", async () => {
    const nextSleeping = !petSleeping;
    await syncCompanionPrefs({ petSleeping: nextSleeping });
    setStatus(
      els.companionStatus,
      nextSleeping ? "Companion is napping in its Pet House." : "Companion is awake!"
    );
  });

  hydrate().catch((err) => {
    setStatus(els.scanStatus, err?.message || "Failed to initialize popup.", "err");
  });
}
