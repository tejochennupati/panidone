import { buildLocalPreviewPlan } from "./matcher.js";

const STORAGE_KEYS = {
  VAULT: "profileVault",
  API_KEY: "sarvamApiKey",
  PROXY_URL: "sarvamProxyUrl"
};

export const EXAMPLE_VAULT_TEXT = `Example (replace with your own details):
My name is Surya. I am from Hyderabad, Telangana.
Email: surya.student@example.com | Phone: 9876543210
Education: B.Tech 3rd Year CSE, JNTU Hyderabad.
Date of Birth: 14 August 2004.
Preferred tone for letters/forms: Polite, concise, professional English.`;

let scannedFields = [];
let previewItems = [];

const els = {
  vaultBadge: document.getElementById("vaultBadge"),
  vaultInput: document.getElementById("vaultInput"),
  loadExampleBtn: document.getElementById("loadExampleBtn"),
  saveVaultBtn: document.getElementById("saveVaultBtn"),
  clearVaultBtn: document.getElementById("clearVaultBtn"),
  vaultStatus: document.getElementById("vaultStatus"),
  scanPageBtn: document.getElementById("scanPageBtn"),
  clearHighlightsBtn: document.getElementById("clearHighlightsBtn"),
  gapInput: document.getElementById("gapInput"),
  previewBtn: document.getElementById("previewBtn"),
  approveFillBtn: document.getElementById("approveFillBtn"),
  undoFillBtn: document.getElementById("undoFillBtn"),
  fieldCountBadge: document.getElementById("fieldCountBadge"),
  scanStatus: document.getElementById("scanStatus"),
  missingSummary: document.getElementById("missingSummary"),
  missingCountBadge: document.getElementById("missingCountBadge"),
  missingText: document.getElementById("missingText"),
  fieldList: document.getElementById("fieldList"),
  keyBadge: document.getElementById("keyBadge"),
  apiKeyInput: document.getElementById("apiKeyInput"),
  proxyUrlInput: document.getElementById("proxyUrlInput"),
  toggleKeyBtn: document.getElementById("toggleKeyBtn"),
  saveKeyBtn: document.getElementById("saveKeyBtn"),
  clearKeyBtn: document.getElementById("clearKeyBtn"),
  keyStatus: document.getElementById("keyStatus")
};

function setFeedback(el, message, tone = "") {
  el.textContent = message;
  el.className = tone ? `feedback ${tone}` : "feedback";
}

function updateVaultBadge(savedText) {
  const hasSaved = Boolean(savedText && savedText.trim());
  els.vaultBadge.textContent = hasSaved ? "Vault ready" : "Vault empty";
  els.vaultBadge.className = `status-pill ${hasSaved ? "status-ready" : "status-pending"}`;
}

function updateConfigBadge(savedKey, savedProxy) {
  const hasConfig = Boolean((savedKey && savedKey.trim()) || (savedProxy && savedProxy.trim()));
  els.keyBadge.textContent = hasConfig ? "Configured" : "Not set";
  els.keyBadge.className = `status-pill ${hasConfig ? "status-ready" : "status-muted"}`;
}

function updateMissingSummary() {
  if (scannedFields.length === 0) {
    els.missingSummary.classList.add("hidden");
    els.missingText.textContent = "";
    els.missingCountBadge.textContent = "0 left";
    return;
  }

  const filledIds = new Set(previewItems.map((item) => item.id));
  const missingFields = scannedFields.filter((f) => !filledIds.has(f.id));

  if (missingFields.length === 0) {
    els.missingSummary.classList.add("hidden");
    els.missingText.textContent = "";
    els.missingCountBadge.textContent = "0 left";
    return;
  }

  els.missingSummary.classList.remove("hidden");
  els.missingCountBadge.textContent = `${missingFields.length} left`;
  const labels = missingFields.map((f) => f.label || f.id);
  const previewLabels = labels.slice(0, 4).join(", ");
  const extra = labels.length > 4 ? ` (+${labels.length - 4} more)` : "";
  els.missingText.textContent = `Still needed: ${previewLabels}${extra}. Add in Gap-Fill Note or type below.`;
}

function renderFields(fields, currentPlan = []) {
  const planById = new Map(currentPlan.map((item) => [item.id, item]));
  els.fieldCountBadge.textContent = `${fields.length} ${fields.length === 1 ? "field" : "fields"}`;
  els.fieldList.textContent = "";

  if (fields.length === 0) {
    const empty = document.createElement("li");
    empty.className = "empty-state";
    empty.textContent = "No visible, non-sensitive editable fields detected on this page.";
    els.fieldList.appendChild(empty);
    updateMissingSummary();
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
    previewInput.placeholder = "Leave blank or type value to preview & apply";
    previewInput.value = match ? match.value : "";

    previewInput.addEventListener("input", () => {
      syncPreviewFromInputs();
    });

    li.appendChild(previewInput);
    els.fieldList.appendChild(li);
  }

  updateMissingSummary();
}

function syncPreviewFromInputs() {
  const inputs = els.fieldList.querySelectorAll("input.preview-input");
  const updated = [];
  for (const input of inputs) {
    const value = input.value.trim();
    if (value) {
      updated.push({
        id: input.dataset.fieldId,
        value
      });
    }
  }
  previewItems = updated;
  els.approveFillBtn.disabled = previewItems.length === 0;
  updateMissingSummary();
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) {
    throw new Error("No active browser tab found.");
  }
  if (tab.url && /^(chrome|edge|brave|opera|about|devtools):/i.test(tab.url)) {
    throw new Error("Browser internal pages cannot be scanned. Open a standard webpage.");
  }
  return tab;
}

async function sendMessageToTab(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (_err) {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content.js"]
    });
    return chrome.tabs.sendMessage(tabId, message);
  }
}

async function hydrateFromStorage() {
  const data = await chrome.storage.local.get([
    STORAGE_KEYS.VAULT,
    STORAGE_KEYS.API_KEY,
    STORAGE_KEYS.PROXY_URL
  ]);
  const savedVault = typeof data[STORAGE_KEYS.VAULT] === "string" ? data[STORAGE_KEYS.VAULT] : "";
  const savedKey = typeof data[STORAGE_KEYS.API_KEY] === "string" ? data[STORAGE_KEYS.API_KEY] : "";
  const savedProxy = typeof data[STORAGE_KEYS.PROXY_URL] === "string" ? data[STORAGE_KEYS.PROXY_URL] : "";

  els.vaultInput.value = savedVault || EXAMPLE_VAULT_TEXT;
  updateVaultBadge(savedVault);

  els.apiKeyInput.value = savedKey;
  els.proxyUrlInput.value = savedProxy;
  updateConfigBadge(savedKey, savedProxy);
}

async function handleSaveVault() {
  const text = els.vaultInput.value.trim();
  if (!text) {
    setFeedback(els.vaultStatus, "Enter details before saving, or use Clear Vault.", "warn");
    return;
  }

  await chrome.storage.local.set({ [STORAGE_KEYS.VAULT]: text });
  updateVaultBadge(text);
  setFeedback(els.vaultStatus, "Vault saved locally in chrome.storage.local.", "ok");
}

async function handleClearVault() {
  await chrome.storage.local.remove(STORAGE_KEYS.VAULT);
  els.vaultInput.value = "";
  updateVaultBadge("");
  setFeedback(els.vaultStatus, "Vault cleared from local storage.", "warn");
}

function handleResetExample() {
  els.vaultInput.value = EXAMPLE_VAULT_TEXT;
  setFeedback(els.vaultStatus, "Example block loaded. Replace with your own details and click Save Vault.");
}

async function handleScanPage() {
  setFeedback(els.scanStatus, "Scanning active page...");
  previewItems = [];
  els.approveFillBtn.disabled = true;
  els.undoFillBtn.disabled = true;

  try {
    const tab = await getActiveTab();
    const res = await sendMessageToTab(tab.id, { type: "PD_SCAN" });
    scannedFields = Array.isArray(res?.fields) ? res.fields : [];
    els.previewBtn.disabled = scannedFields.length === 0;
    renderFields(scannedFields);

    setFeedback(
      els.scanStatus,
      scannedFields.length > 0
        ? `Scanned ${scannedFields.length} editable field(s). Click Preview Matches to highlight.`
        : "Page scanned. No editable form fields found.",
      scannedFields.length > 0 ? "ok" : "warn"
    );
  } catch (err) {
    scannedFields = [];
    els.previewBtn.disabled = true;
    renderFields([]);
    setFeedback(els.scanStatus, err?.message || "Could not scan this page.", "err");
  }
}

async function handlePreviewMatches() {
  if (scannedFields.length === 0) {
    setFeedback(els.scanStatus, "Scan a page first.", "warn");
    return;
  }

  const plan = buildLocalPreviewPlan({
    fields: scannedFields,
    profileVault: els.vaultInput.value,
    gapInstruction: els.gapInput.value
  });

  previewItems = plan.filled.map(({ id, value }) => ({ id, value }));
  renderFields(scannedFields, plan.filled);
  syncPreviewFromInputs();

  try {
    const tab = await getActiveTab();
    await sendMessageToTab(tab.id, { type: "PD_PREVIEW", filled: previewItems });
    setFeedback(
      els.scanStatus,
      previewItems.length > 0
        ? `${plan.voice_summary} Highlighted Amber on page — review and click Approve & Fill.`
        : "No automatic Vault matches. Type values below or in Gap-Fill Note.",
      previewItems.length > 0 ? "ok" : "warn"
    );
  } catch (err) {
    setFeedback(els.scanStatus, err?.message || "Could not highlight preview on this tab.", "err");
  }
}

async function handleApproveAndFill() {
  syncPreviewFromInputs();
  if (previewItems.length === 0) {
    setFeedback(els.scanStatus, "Nothing to fill yet. Preview or type at least one value.", "warn");
    return;
  }

  try {
    const tab = await getActiveTab();
    const res = await sendMessageToTab(tab.id, { type: "PD_APPLY", filled: previewItems });
    const applied = Number(res?.applied || 0);
    els.undoFillBtn.disabled = applied === 0;
    setFeedback(
      els.scanStatus,
      `Applied ${applied} field(s) (highlighted Green). Review and click Submit yourself.`,
      "ok"
    );
  } catch (err) {
    setFeedback(els.scanStatus, err?.message || "Could not apply values to this tab.", "err");
  }
}

async function handleUndoFill() {
  try {
    const tab = await getActiveTab();
    const res = await sendMessageToTab(tab.id, { type: "PD_UNDO" });
    const undone = Number(res?.undone || 0);
    els.undoFillBtn.disabled = true;
    setFeedback(
      els.scanStatus,
      undone > 0
        ? `Reverted ${undone} field(s) back to Amber preview state.`
        : "No applied changes to undo.",
      "warn"
    );
  } catch (err) {
    setFeedback(els.scanStatus, err?.message || "Could not undo changes on this tab.", "err");
  }
}

async function handleClearHighlights() {
  try {
    const tab = await getActiveTab();
    await sendMessageToTab(tab.id, { type: "PD_CLEAR_HIGHLIGHTS" });
    previewItems = [];
    els.approveFillBtn.disabled = true;
    els.undoFillBtn.disabled = true;
    renderFields(scannedFields);
    setFeedback(els.scanStatus, "Cleared page highlights.");
  } catch (err) {
    setFeedback(els.scanStatus, err?.message || "Could not clear highlights on this tab.", "err");
  }
}

async function handleSaveSettings() {
  const key = els.apiKeyInput.value.trim();
  const proxyUrl = els.proxyUrlInput.value.trim();

  if (!key && !proxyUrl) {
    setFeedback(els.keyStatus, "Enter a Sarvam API key or Proxy URL, or click Clear.", "warn");
    return;
  }

  if (proxyUrl && !/^https?:\/\//i.test(proxyUrl)) {
    setFeedback(els.keyStatus, "Proxy URL must start with http:// or https://.", "err");
    return;
  }

  await chrome.storage.local.set({
    [STORAGE_KEYS.API_KEY]: key,
    [STORAGE_KEYS.PROXY_URL]: proxyUrl
  });
  updateConfigBadge(key, proxyUrl);
  setFeedback(els.keyStatus, "BYOK / proxy settings saved locally.", "ok");
}

async function handleClearSettings() {
  await chrome.storage.local.remove([STORAGE_KEYS.API_KEY, STORAGE_KEYS.PROXY_URL]);
  els.apiKeyInput.value = "";
  els.proxyUrlInput.value = "";
  updateConfigBadge("", "");
  setFeedback(els.keyStatus, "BYOK and proxy settings removed from local storage.", "warn");
}

function handleToggleKey() {
  const isPassword = els.apiKeyInput.type === "password";
  els.apiKeyInput.type = isPassword ? "text" : "password";
  els.toggleKeyBtn.textContent = isPassword ? "Hide" : "Show";
}

els.saveVaultBtn.addEventListener("click", handleSaveVault);
els.clearVaultBtn.addEventListener("click", handleClearVault);
els.loadExampleBtn.addEventListener("click", handleResetExample);
els.scanPageBtn.addEventListener("click", handleScanPage);
els.previewBtn.addEventListener("click", handlePreviewMatches);
els.approveFillBtn.addEventListener("click", handleApproveAndFill);
els.undoFillBtn.addEventListener("click", handleUndoFill);
els.clearHighlightsBtn.addEventListener("click", handleClearHighlights);
els.saveKeyBtn.addEventListener("click", handleSaveSettings);
els.clearKeyBtn.addEventListener("click", handleClearSettings);
els.toggleKeyBtn.addEventListener("click", handleToggleKey);

hydrateFromStorage().catch((err) => {
  setFeedback(els.vaultStatus, err?.message || "Failed to load local vault.", "err");
});
