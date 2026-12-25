import { isSensitiveText, vaultEntriesToText } from "./matcher.js";

const STORAGE_KEYS = {
  VAULT_ENTRIES: "vaultEntries",
  ONBOARDING_DISMISSED: "onboardingDismissed",
  API_KEY: "sarvamApiKey",
  PROXY_URL: "sarvamProxyUrl"
};

let vaultEntries = [];
let onboardingDismissed = false;
let scannedFields = [];
let previewItems = [];

const els = {
  vaultSummaryPill: document.getElementById("vaultSummaryPill"),
  tabFill: document.getElementById("tabFill"),
  tabSettings: document.getElementById("tabSettings"),
  fillView: document.getElementById("fillView"),
  settingsView: document.getElementById("settingsView"),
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
  scanStatus: document.getElementById("scanStatus"),
  planSourcePill: document.getElementById("planSourcePill"),
  missingWrap: document.getElementById("missingWrap"),
  missingPills: document.getElementById("missingPills"),
  fieldList: document.getElementById("fieldList"),
  approveFillBtn: document.getElementById("approveFillBtn"),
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
  apiStatusPill: document.getElementById("apiStatusPill"),
  apiKeyInput: document.getElementById("apiKeyInput"),
  proxyUrlInput: document.getElementById("proxyUrlInput"),
  toggleKeyBtn: document.getElementById("toggleKeyBtn"),
  saveApiBtn: document.getElementById("saveApiBtn"),
  testApiBtn: document.getElementById("testApiBtn"),
  apiStatus: document.getElementById("apiStatus")
};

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

function renderMissingPills() {
  els.missingPills.textContent = "";
  if (scannedFields.length === 0) {
    els.missingWrap.classList.add("hidden");
    return;
  }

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
    els.missingPills.appendChild(pill);
  }
}

function syncPreviewFromInputs() {
  const inputs = els.fieldList.querySelectorAll("input.preview-input");
  const updated = [];
  for (const input of inputs) {
    const value = input.value.trim();
    if (value) {
      updated.push({ id: input.dataset.fieldId, value });
    }
  }
  previewItems = updated;
  els.approveFillBtn.disabled = previewItems.length === 0;
  renderMissingPills();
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

    const previewInput = document.createElement("input");
    previewInput.type = "text";
    previewInput.className = "preview-input";
    previewInput.dataset.fieldId = field.id;
    previewInput.placeholder = "Proposed or manual value";
    previewInput.value = match ? match.value : "";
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

async function hydrate() {
  const data = await chrome.storage.local.get([
    STORAGE_KEYS.VAULT_ENTRIES,
    STORAGE_KEYS.ONBOARDING_DISMISSED,
    STORAGE_KEYS.API_KEY,
    STORAGE_KEYS.PROXY_URL
  ]);

  vaultEntries = Array.isArray(data[STORAGE_KEYS.VAULT_ENTRIES]) ? data[STORAGE_KEYS.VAULT_ENTRIES] : [];
  onboardingDismissed = Boolean(data[STORAGE_KEYS.ONBOARDING_DISMISSED]);

  const savedKey = typeof data[STORAGE_KEYS.API_KEY] === "string" ? data[STORAGE_KEYS.API_KEY] : "";
  const savedProxy = typeof data[STORAGE_KEYS.PROXY_URL] === "string" ? data[STORAGE_KEYS.PROXY_URL] : "";
  els.apiKeyInput.value = savedKey;
  els.proxyUrlInput.value = savedProxy;

  updateApiPill(savedKey, savedProxy);
  updateOnboardingVisibility();
  renderVaultList();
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
    STORAGE_KEYS.PROXY_URL
  ]);
  vaultEntries = [];
  onboardingDismissed = false;
  els.apiKeyInput.value = "";
  els.proxyUrlInput.value = "";
  updateApiPill("", "");
  renderVaultList();
  updateOnboardingVisibility();
  setStatus(els.vaultStatus, "All local vault and API settings wiped.", "warn");
}

async function handleScanPage() {
  setStatus(els.scanStatus, "Scanning active tab...");
  els.planSourcePill.classList.add("hidden");
  previewItems = [];
  els.approveFillBtn.disabled = true;
  els.undoFillBtn.disabled = true;

  try {
    const tab = await getActiveTab();
    const res = await sendMessageToTab(tab.id, { type: "PD_SCAN" });
    scannedFields = Array.isArray(res?.fields) ? res.fields : [];
    els.previewBtn.disabled = scannedFields.length === 0;
    renderScannedFields(scannedFields);
    setStatus(
      els.scanStatus,
      scannedFields.length > 0
        ? `Found ${scannedFields.length} editable field(s). Click Preview Plan.`
        : "No editable form, input, or textarea fields found.",
      scannedFields.length > 0 ? "ok" : "warn"
    );
  } catch (err) {
    scannedFields = [];
    els.previewBtn.disabled = true;
    renderScannedFields([]);
    setStatus(els.scanStatus, err?.message || "Could not scan this page.", "err");
  }
}

async function handlePreviewPlan() {
  if (scannedFields.length === 0) return;
  setStatus(els.scanStatus, "Planning preview...");

  try {
    const response = await chrome.runtime.sendMessage({
      type: "PD_PLAN_FILL",
      fields: scannedFields,
      vaultEntries,
      profileVaultText: vaultEntriesToText(vaultEntries),
      gapInstruction: els.gapInput.value.trim()
    });

    if (!response?.ok || !response.plan) {
      throw new Error(response?.error || "Failed to generate preview plan.");
    }

    const plan = response.plan;
    previewItems = (plan.filled || []).map(({ id, value }) => ({ id, value }));
    renderScannedFields(scannedFields, plan.filled || []);
    syncPreviewFromInputs();

    const tab = await getActiveTab();
    await sendMessageToTab(tab.id, { type: "PD_PREVIEW", filled: previewItems });

    els.planSourcePill.classList.remove("hidden");
    if (response.source === "sarvam-105b" || response.source === "sarvam-105b-proxy") {
      els.planSourcePill.textContent = "Sarvam 105B";
      els.planSourcePill.className = "pill pill-sage";
    } else if (response.source === "fallback-local") {
      els.planSourcePill.textContent = "Local Fallback";
      els.planSourcePill.className = "pill pill-amber";
    } else {
      els.planSourcePill.textContent = "Local Vault";
      els.planSourcePill.className = "pill pill-muted";
    }

    const baseMsg = plan.voice_summary || `Prepared ${previewItems.length} field(s).`;
    const suffix = response.fallbackReason ? ` (Fallback: ${response.fallbackReason})` : "";
    setStatus(els.scanStatus, `${baseMsg}${suffix}`, previewItems.length > 0 ? "ok" : "warn");
  } catch (err) {
    setStatus(els.scanStatus, err?.message || "Preview failed.", "err");
  }
}

async function handleApproveAndFill() {
  syncPreviewFromInputs();
  if (previewItems.length === 0) return;

  try {
    const tab = await getActiveTab();
    const res = await sendMessageToTab(tab.id, { type: "PD_APPLY", filled: previewItems });
    const applied = Number(res?.applied || 0);
    els.undoFillBtn.disabled = applied === 0;
    setStatus(
      els.scanStatus,
      `Applied ${applied} field(s). Review the page and submit manually.`,
      "ok"
    );
  } catch (err) {
    setStatus(els.scanStatus, err?.message || "Failed to apply values.", "err");
  }
}

async function handleUndo() {
  try {
    const tab = await getActiveTab();
    const res = await sendMessageToTab(tab.id, { type: "PD_UNDO" });
    els.undoFillBtn.disabled = true;
    setStatus(els.scanStatus, `Reverted ${Number(res?.undone || 0)} field(s) to preview.`, "warn");
  } catch (err) {
    setStatus(els.scanStatus, err?.message || "Undo failed.", "err");
  }
}

async function handleClearHighlights() {
  try {
    const tab = await getActiveTab();
    await sendMessageToTab(tab.id, { type: "PD_CLEAR_HIGHLIGHTS" });
    previewItems = [];
    els.approveFillBtn.disabled = true;
    els.undoFillBtn.disabled = true;
    els.planSourcePill.classList.add("hidden");
    renderScannedFields(scannedFields);
    setStatus(els.scanStatus, "Cleared highlights.");
  } catch (err) {
    setStatus(els.scanStatus, err?.message || "Could not clear highlights.", "err");
  }
}

async function handleSaveApi() {
  const apiKey = els.apiKeyInput.value.trim();
  const proxyUrl = els.proxyUrlInput.value.trim();

  if (proxyUrl && !/^https?:\/\//i.test(proxyUrl)) {
    setStatus(els.apiStatus, "Proxy URL must start with http:// or https://.", "err");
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
els.approveFillBtn.addEventListener("click", handleApproveAndFill);
els.undoFillBtn.addEventListener("click", handleUndo);
els.clearHighlightsBtn.addEventListener("click", handleClearHighlights);

els.toggleKeyBtn.addEventListener("click", () => {
  const hidden = els.apiKeyInput.type === "password";
  els.apiKeyInput.type = hidden ? "text" : "password";
  els.toggleKeyBtn.textContent = hidden ? "Hide" : "Show";
});
els.saveApiBtn.addEventListener("click", handleSaveApi);
els.testApiBtn.addEventListener("click", handleTestApi);

hydrate().catch((err) => {
  setStatus(els.scanStatus, err?.message || "Failed to initialize popup.", "err");
});
