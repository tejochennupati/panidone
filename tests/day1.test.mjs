import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import {
  SYSTEM_PROMPT,
  buildSarvamMappingPayload,
  parseMappingResponse
} from "../panidone-extension/prompts.js";
import {
  isSensitiveText,
  vaultEntriesToText,
  buildLocalPreviewPlan
} from "../panidone-extension/matcher.js";
import {
  SARVAM_CHAT_ENDPOINT,
  SARVAM_STT_ENDPOINT,
  SARVAM_TTS_ENDPOINT,
  SARVAM_MODEL,
  SARVAM_STT_MODEL,
  SARVAM_TTS_MODEL,
  buildSarvamSttRequest,
  buildSarvamTtsRequest,
  transcribeWithSaaras,
  synthesizeWithBulbul,
  planFillWithSarvam,
  testSarvamConnection
} from "../panidone-extension/background.js";
import {
  SESSION_STORAGE_KEY,
  getSessionStorageArea,
  savePopupSessionState,
  loadPopupSessionState,
  clearPopupSessionState,
  buildCopyFallbackText
} from "../panidone-extension/popup.js";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const extDir = path.join(repoRoot, "panidone-extension");

const contentHelpers = require("../panidone-extension/content.js");

function makeMockElement({
  tagName = "INPUT",
  type = "text",
  id = "",
  name = "",
  placeholder = "",
  ariaLabel = "",
  ariaLabelledBy = "",
  autocomplete = "",
  contentEditable = false,
  disabled = false,
  readOnly = false,
  visible = true,
  parentLabel = null,
  previousElementSibling = null,
  options = [],
  initialValue = ""
} = {}) {
  const events = [];
  const attrs = new Map();
  if (ariaLabel) attrs.set("aria-label", ariaLabel);
  if (ariaLabelledBy) attrs.set("aria-labelledby", ariaLabelledBy);
  if (autocomplete) attrs.set("autocomplete", autocomplete);
  if (contentEditable) attrs.set("contenteditable", "true");

  return {
    tagName,
    type,
    id,
    name,
    placeholder,
    disabled,
    readOnly,
    isContentEditable: contentEditable,
    hidden: false,
    offsetParent: visible ? {} : null,
    value: initialValue,
    textContent: contentEditable ? initialValue : "",
    options,
    previousElementSibling,
    style: { outline: "" },
    title: "",
    events,
    attrs,
    getAttribute(key) {
      return attrs.has(key) ? attrs.get(key) : null;
    },
    setAttribute(key, val) {
      attrs.set(key, String(val));
    },
    removeAttribute(key) {
      attrs.delete(key);
    },
    closest(selector) {
      if (selector === "label" && parentLabel) {
        return typeof parentLabel === "string" ? { innerText: parentLabel } : parentLabel;
      }
      return null;
    },
    dispatchEvent(evt) {
      events.push(evt.type);
      return true;
    }
  };
}

test("repo stays lean without ADR.md, PANIDONE_SPEC.md, docs/, or media/", () => {
  assert.equal(fs.existsSync(path.join(repoRoot, "ADR.md")), false);
  assert.equal(fs.existsSync(path.join(repoRoot, "PANIDONE_SPEC.md")), false);
  assert.equal(fs.existsSync(path.join(repoRoot, "docs")), false);
  assert.equal(fs.existsSync(path.join(repoRoot, "media")), false);
  assert.equal(fs.existsSync(path.join(repoRoot, "README.md")), true);
  assert.equal(fs.existsSync(path.join(repoRoot, ".gitignore")), true);
  assert.equal(fs.existsSync(path.join(repoRoot, ".env.example")), true);

  const readmeLines = fs.readFileSync(path.join(repoRoot, "README.md"), "utf8").split(/\r?\n/);
  assert.ok(readmeLines.length <= 80, `README.md should stay <= 80 lines (got ${readmeLines.length})`);
});

test("manifest.json follows Manifest V3 contract and icons exist as valid PNGs", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(extDir, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, "PaniDone");
  assert.deepEqual(manifest.permissions, ["activeTab", "storage", "scripting"]);
  assert.deepEqual(manifest.host_permissions, ["https://api.sarvam.ai/*"]);
  assert.deepEqual(manifest.optional_host_permissions, ["https://*/*", "http://*/*"]);
  assert.equal(manifest.action.default_popup, "popup.html");
  assert.equal(manifest.background.service_worker, "background.js");
  assert.deepEqual(manifest.content_scripts[0].js, ["content.js"]);

  for (const iconPath of Object.values(manifest.icons)) {
    const buf = fs.readFileSync(path.join(extDir, iconPath));
    assert.equal(buf.subarray(0, 4).toString("hex"), "89504e47", `${iconPath} must be PNG`);
  }
});

test("prompts.js validates strict JSON schema, deduplicates IDs, and clamps confidence", () => {
  assert.match(SYSTEM_PROMPT, /"filled"/);
  assert.match(SYSTEM_PROMPT, /"missing"/);
  assert.match(SYSTEM_PROMPT, /"voice_summary"/);

  const payload = JSON.parse(
    buildSarvamMappingPayload({
      fields: [{ id: "pd_0", tag: "input", type: "text", label: "Full Name", placeholder: "" }],
      profileVault: "Name: Surya",
      userInstruction: "Fill my name"
    })
  );
  assert.equal(payload.fields[0].id, "pd_0");
  assert.equal(payload.profile_vault, "Name: Surya");

  const parsed = parseMappingResponse(
    '```json\n{"filled":[{"id":"pd_0","value":"Surya","confidence":1.7},{"id":"pd_0","value":"Dup","confidence":0.5}],"missing":[{"id":"pd_0","label":"Ignored"},{"id":"pd_1","label":"Reason"}],"voice_summary":"Ready to fill 1 field."}\n```'
  );
  assert.equal(parsed.filled.length, 1);
  assert.equal(parsed.filled[0].value, "Surya");
  assert.equal(parsed.filled[0].confidence, 1);
  assert.equal(parsed.missing.length, 1);
  assert.equal(parsed.missing[0].id, "pd_1");
  assert.match(parsed.missing[0].reason, /Not available/i);

  assert.throws(() => parseMappingResponse(""), /Empty mapping response/);
  assert.throws(() => parseMappingResponse("{invalid-json"), SyntaxError);
  assert.throws(() => parseMappingResponse("[]"), /JSON object/);
  assert.throws(() => parseMappingResponse('{"filled":"bad","missing":[]}'), /"filled" and "missing" arrays/);
});

test("matcher.js filters sensitive entries, respects enabled toggles, and matches structured Vault", () => {
  assert.equal(isSensitiveText("Aadhaar Number"), true);
  assert.equal(isSensitiveText("Card CVV"), true);
  assert.equal(isSensitiveText("Portfolio Link"), false);

  const text = vaultEntriesToText([
    { label: "Name", value: "Surya", enabled: true },
    { label: "Email", value: "surya@example.com", enabled: true },
    { label: "Role", value: "B.Tech CSE Student", enabled: false },
    { label: "Aadhaar", value: "1234-5678-9012", enabled: true }
  ]);
  assert.match(text, /Name: Surya/);
  assert.match(text, /Email: surya@example.com/);
  assert.doesNotMatch(text, /B\.Tech CSE Student/);
  assert.doesNotMatch(text, /1234-5678-9012/);

  const plan = buildLocalPreviewPlan({
    fields: [
      { id: "pd_0", tag: "input", type: "text", label: "Full Name", placeholder: "" },
      { id: "pd_1", tag: "input", type: "email", label: "Email", placeholder: "" },
      { id: "pd_2", tag: "textarea", type: "textarea", label: "Reason for Leave", placeholder: "" },
      { id: "pd_3", tag: "input", type: "text", label: "Aadhaar Number", placeholder: "" },
      { id: "pd_4", tag: "input", type: "text", label: "Company Name", placeholder: "" },
      { id: "pd_5", tag: "input", type: "text", label: "Father's Name", placeholder: "" },
      { id: "pd_6", tag: "input", type: "text", label: "College Name", placeholder: "" }
    ],
    profileVault: `${text}\nEducation: IIT Hyderabad`,
    gapInstruction: "Reason for Leave: Attending Sarvam hackathon"
  });

  assert.equal(plan.filled.length, 4);
  assert.equal(plan.missing.length, 2);
  assert.deepEqual(
    plan.filled.map((item) => ({ id: item.id, value: item.value })),
    [
      { id: "pd_0", value: "Surya" },
      { id: "pd_1", value: "surya@example.com" },
      { id: "pd_2", value: "Attending Sarvam hackathon" },
      { id: "pd_6", value: "IIT Hyderabad" }
    ]
  );
  assert.deepEqual(
    plan.missing.map((item) => item.id),
    ["pd_4", "pd_5"]
  );
});

test("background.js wires PD_PLAN_FILL and PD_TEST_CONNECTION to Sarvam 105B with fallback", async () => {
  let capturedUrl = "";
  let capturedHeaders = {};
  let capturedBody = {};

  const mockFetchOk = async (url, init) => {
    capturedUrl = url;
    capturedHeaders = init.headers;
    capturedBody = JSON.parse(init.body);
    return {
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  filled: [{ id: "pd_0", value: "Surya", confidence: 0.96 }],
                  missing: [{ id: "pd_1", label: "Reason", question: "Why are you applying?" }],
                  voice_summary: "1 ready, 1 missing."
                })
              }
            }
          ]
        });
      }
    };
  };

  const conn = await testSarvamConnection({ apiKey: "test-key" }, mockFetchOk);
  assert.equal(conn.ok, true);
  assert.equal(conn.model, SARVAM_MODEL);
  assert.equal(capturedUrl, SARVAM_CHAT_ENDPOINT);
  assert.equal(capturedHeaders["api-subscription-key"], "test-key");
  assert.equal(capturedBody.model, "sarvam-105b");

  const sarvamPlan = await planFillWithSarvam(
    {
      fields: [
        { id: "pd_0", tag: "input", type: "text", label: "Name", placeholder: "" },
        { id: "pd_1", tag: "textarea", type: "textarea", label: "Reason", placeholder: "" }
      ],
      vaultEntries: [{ label: "Name", value: "Surya", enabled: true }],
      apiKey: "test-key"
    },
    mockFetchOk
  );
  assert.equal(sarvamPlan.source, "sarvam-105b");
  assert.equal(sarvamPlan.plan.filled[0].value, "Surya");
  assert.equal(sarvamPlan.plan.missing[0].id, "pd_1");

  const failingFetch = async () => ({
    ok: false,
    status: 401,
    async text() {
      return JSON.stringify({ error: { message: "Invalid key sk_dummy_secret_value_12345" } });
    }
  });

  const fallbackResult = await planFillWithSarvam(
    {
      fields: [{ id: "pd_0", tag: "input", type: "text", label: "Name", placeholder: "" }],
      vaultEntries: [{ label: "Name", value: "Surya", enabled: true }],
      apiKey: "sk_dummy_secret_value_12345"
    },
    failingFetch
  );
  assert.equal(fallbackResult.source, "fallback-local");
  assert.match(fallbackResult.fallbackReason, /401/);
  assert.doesNotMatch(fallbackResult.fallbackReason, /sk_dummy_secret_value_12345/);
  assert.equal(fallbackResult.plan.filled[0].value, "Surya");

  await assert.rejects(
    () => testSarvamConnection({ apiKey: "sk_dummy_secret_value_12345" }, failingFetch),
    (err) => !String(err?.message || "").includes("sk_dummy_secret_value_12345")
  );

  // Offline / no-key local matcher fallback
  const noKeyResult = await planFillWithSarvam({
    fields: [
      { id: "pd_0", tag: "input", type: "text", label: "Full Name", placeholder: "" },
      { id: "pd_1", tag: "input", type: "text", label: "Reason", placeholder: "" }
    ],
    vaultEntries: [{ label: "Name", value: "Surya", enabled: true }],
    apiKey: "",
    proxyUrl: ""
  });
  assert.equal(noKeyResult.source, "local-matcher");
  assert.equal(noKeyResult.plan.filled[0].value, "Surya");
  assert.equal(noKeyResult.plan.missing[0].id, "pd_1");
  assert.ok(noKeyResult.plan.missing[0].reason.length > 0);

  // Retry/backoff on transient 429/5xx eventually succeeds
  let retryCalls = 0;
  const retryThenOkFetch = async (url, init) => {
    retryCalls += 1;
    if (retryCalls === 1) {
      return { ok: false, status: 429, async text() { return "rate limit"; } };
    }
    if (retryCalls === 2) {
      return { ok: false, status: 503, async text() { return "upstream busy"; } };
    }
    return mockFetchOk(url, init);
  };
  const retriedPlan = await planFillWithSarvam(
    {
      fields: [{ id: "pd_0", tag: "input", type: "text", label: "Name", placeholder: "" }],
      vaultEntries: [{ label: "Name", value: "Surya", enabled: true }],
      apiKey: "test-key",
      maxRetries: 2,
      retryDelayMs: 0
    },
    retryThenOkFetch
  );
  assert.equal(retryCalls, 3);
  assert.equal(retriedPlan.source, "sarvam-105b");

  // Retry exhaustion falls back to local matcher cleanly
  const always502Fetch = async () => ({ ok: false, status: 502, async text() { return "bad gateway"; } });
  const exhaustedPlan = await planFillWithSarvam(
    {
      fields: [{ id: "pd_0", tag: "input", type: "text", label: "Name", placeholder: "" }],
      vaultEntries: [{ label: "Name", value: "Surya", enabled: true }],
      apiKey: "test-key",
      maxRetries: 1,
      retryDelayMs: 0
    },
    always502Fetch
  );
  assert.equal(exhaustedPlan.source, "fallback-local");
  assert.match(exhaustedPlan.fallbackReason, /502/);
  assert.equal(exhaustedPlan.plan.filled[0].value, "Surya");
});

test("API key isolation: content.js never accesses storage/keys and background.js rejects tab senders", () => {
  const contentSource = fs.readFileSync(path.join(extDir, "content.js"), "utf8");
  assert.doesNotMatch(contentSource, /chrome\.storage/);
  assert.doesNotMatch(contentSource, /sarvamApiKey/);
  assert.doesNotMatch(contentSource, /api-subscription-key/);

  const backgroundSource = fs.readFileSync(path.join(extDir, "background.js"), "utf8");
  assert.match(backgroundSource, /sender\?\.tab/);
  assert.match(backgroundSource, /PD_VOICE_STT/);
  assert.match(backgroundSource, /PD_VOICE_TTS/);

  const popupHtml = fs.readFileSync(path.join(extDir, "popup.html"), "utf8");
  assert.match(popupHtml, /id="apiKeyInput"[\s\S]*type="password"/);

  const popupJs = fs.readFileSync(path.join(extDir, "popup.js"), "utf8");
  assert.match(popupJs, /document\.createElement\(isMultiLine \? "textarea" : "input"\)/);
  assert.match(popupJs, /querySelectorAll\("\.preview-input"\)/);
});

test("content.js resolves labels, filters sensitive fields, and previews/applies/undoes with editorial colors", () => {
  const nameInput = makeMockElement({ id: "full_name", type: "text", placeholder: "Your name", initialValue: "Old Name" });
  const emailInput = makeMockElement({ id: "email", type: "email", ariaLabelledBy: "lbl_email" });
  const cityInput = makeMockElement({
    id: "city",
    type: "text",
    previousElementSibling: { tagName: "SPAN", innerText: "City / Town" }
  });
  const branchSelect = makeMockElement({
    tagName: "SELECT",
    id: "branch",
    parentLabel: {
      childNodes: [
        { tagName: "", textContent: "Branch " },
        { tagName: "SELECT", textContent: "CSE ECE" }
      ]
    },
    options: [
      { value: "", textContent: "Choose" },
      { value: "cse", textContent: "Computer Science" },
      { value: "ece", textContent: "Electronics" }
    ]
  });
  const bioEditable = makeMockElement({ tagName: "DIV", contentEditable: true, ariaLabel: "Bio Summary" });

  const passwordInput = makeMockElement({ id: "pass", type: "password", placeholder: "Password" });
  const otpInput = makeMockElement({ id: "otp_code", type: "text", autocomplete: "one-time-code", placeholder: "OTP" });
  const aadhaarInput = makeMockElement({ id: "aadhaar_no", type: "text", placeholder: "Aadhaar Number" });
  const panInput = makeMockElement({ id: "pan_no", type: "text", placeholder: "PAN Card" });
  const govIdInput = makeMockElement({ id: "gov_id", type: "text", placeholder: "Government ID" });
  const bankAccInput = makeMockElement({ id: "bank_acc", type: "text", placeholder: "Bank Account Number" });
  const cvvInput = makeMockElement({ id: "card_cvv", type: "text", placeholder: "CVV" });
  const checkboxInput = makeMockElement({ id: "agree", type: "checkbox" });
  const hiddenInput = makeMockElement({ id: "csrf", type: "hidden" });

  const labels = { 'label[for="full_name"]': { innerText: "Full Name" } };
  const byId = { lbl_email: { innerText: "Student Email" } };

  const mockDocument = {
    querySelector(sel) {
      return labels[sel] || null;
    },
    querySelectorAll() {
      return [
        nameInput,
        emailInput,
        cityInput,
        branchSelect,
        bioEditable,
        passwordInput,
        otpInput,
        aadhaarInput,
        panInput,
        govIdInput,
        bankAccInput,
        cvvInput,
        checkboxInput,
        hiddenInput
      ];
    },
    getElementById(id) {
      return byId[id] || null;
    }
  };

  const fields = contentHelpers.scanFields(mockDocument);
  assert.equal(fields.length, 5);

  const previewCount = contentHelpers.previewPlan([
    { id: "pd_0", value: "Surya" },
    { id: "pd_3", value: "Computer Science" },
    { id: "pd_4", value: "B.Tech student" }
  ]);
  assert.equal(previewCount, 3);
  assert.equal(nameInput.style.outline, "2px solid #E09F1F");

  const appliedCount = contentHelpers.applyPendingPlan([
    { id: "pd_0", value: "Surya K." },
    { id: "pd_3", value: "Computer Science" },
    { id: "pd_4", value: "B.Tech CSE student" }
  ]);
  assert.equal(appliedCount, 3);
  assert.equal(nameInput.value, "Surya K.");
  assert.equal(branchSelect.value, "cse");
  assert.equal(bioEditable.textContent, "B.Tech CSE student");
  assert.equal(nameInput.style.outline, "2px solid #2A7B6F");
  assert.equal(nameInput.getAttribute("data-panidone-status"), "applied");

  const undoneCount = contentHelpers.undoLastApply();
  assert.equal(undoneCount, 3);
  assert.equal(nameInput.value, "Old Name");
  assert.equal(nameInput.style.outline, "2px solid #E09F1F");
  assert.equal(nameInput.getAttribute("data-panidone-status"), "preview");
  assert.equal(contentHelpers.undoLastApply(), 0);

  contentHelpers.clearHighlights();
  assert.equal(nameInput.style.outline, "");
  assert.equal(nameInput.getAttribute("data-panidone-status"), null);
});

test("popup.js session state persistence helpers and Fill + Copy Fallback formatter work offline", async () => {
  const sessionStore = new Map();
  const mockChromeSession = {
    storage: {
      session: {
        async get(key) {
          return { [key]: sessionStore.get(key) };
        },
        async set(obj) {
          for (const [k, v] of Object.entries(obj)) sessionStore.set(k, v);
        },
        async remove(key) {
          sessionStore.delete(key);
        }
      }
    }
  };

  const area = getSessionStorageArea(mockChromeSession);
  await savePopupSessionState(
    {
      tabId: 42,
      pageUrl: "https://example.com/form",
      scannedFields: [
        { id: "pd_0", label: "Full Name" },
        { id: "pd_1", label: "Bio" }
      ],
      previewItems: [
        { id: "pd_0", value: "Surya" },
        { id: "pd_1", value: "Builder" }
      ],
      planSource: "local-matcher"
    },
    area
  );

  const loaded = await loadPopupSessionState(area);
  assert.equal(loaded.tabId, 42);
  assert.equal(loaded.scannedFields.length, 2);
  assert.equal(loaded.previewItems.length, 2);
  assert.equal(sessionStore.has(SESSION_STORAGE_KEY), true);

  const copyText = buildCopyFallbackText({
    scannedFields: loaded.scannedFields,
    previewItems: loaded.previewItems
  });
  assert.equal(copyText, "Full Name: Surya\nBio: Builder");

  await clearPopupSessionState(area);
  assert.equal(await loadPopupSessionState(area), null);

  // Fallback when chrome.storage.session is unavailable
  const localArea = getSessionStorageArea({
    storage: {
      local: {
        async get() { return {}; },
        async set() {},
        async remove() {}
      }
    }
  });
  assert.equal(typeof localArea.get, "function");
  const memArea = getSessionStorageArea(undefined);
  await savePopupSessionState({ tabId: 7, scannedFields: [{ id: "pd_0", label: "Name" }], previewItems: [] }, memArea);
  const memLoaded = await loadPopupSessionState(memArea);
  assert.equal(memLoaded.tabId, 7);
  await clearPopupSessionState(memArea);
});

test("background.js wires PD_VOICE_STT (Saaras) and PD_VOICE_TTS (Bulbul) with redaction and fallbacks", async () => {
  const sampleBase64 = Buffer.from("RIFFtestWAVE").toString("base64");

  const sttReq = buildSarvamSttRequest({
    audioBase64: sampleBase64,
    mimeType: "audio/wav",
    fileName: "clip.wav",
    apiKey: "test-voice-key"
  });
  assert.equal(sttReq.endpoint, SARVAM_STT_ENDPOINT);
  assert.equal(sttReq.headers["api-subscription-key"], "test-voice-key");
  assert.equal(sttReq.headers["Content-Type"], undefined);
  assert.equal(sttReq.formData.get("model"), SARVAM_STT_MODEL);
  assert.equal(sttReq.formData.get("mode"), "transcribe");

  const proxySttReq = buildSarvamSttRequest({
    audioBase64: sampleBase64,
    proxyUrl: "https://proxy.example.com/v1/chat/completions"
  });
  assert.equal(proxySttReq.endpoint, "https://proxy.example.com/speech-to-text");

  const noKeyStt = await transcribeWithSaaras({ audioBase64: sampleBase64 });
  assert.equal(noKeyStt.ok, false);
  assert.equal(noKeyStt.fallback, "manual-text");

  const mockSttOk = async () => ({
    ok: true,
    status: 200,
    async text() {
      return JSON.stringify({ transcript: "City is Hyderabad", language_code: "en-IN" });
    }
  });
  const sttOk = await transcribeWithSaaras(
    { audioBase64: sampleBase64, apiKey: "test-voice-key", retryDelayMs: 0 },
    mockSttOk
  );
  assert.equal(sttOk.ok, true);
  assert.equal(sttOk.model, SARVAM_STT_MODEL);
  assert.equal(sttOk.transcript, "City is Hyderabad");

  const mockVoiceFail = async () => ({
    ok: false,
    status: 401,
    async text() {
      return JSON.stringify({ error: "Rejected key sk_dummy_secret_value_98765" });
    }
  });
  const sttFail = await transcribeWithSaaras(
    { audioBase64: sampleBase64, apiKey: "sk_dummy_secret_value_98765", retryDelayMs: 0 },
    mockVoiceFail
  );
  assert.equal(sttFail.ok, false);
  assert.equal(sttFail.fallback, "manual-text");
  assert.match(sttFail.error, /401/);
  assert.doesNotMatch(sttFail.error, /sk_dummy_secret_value_98765/);

  const ttsReq = buildSarvamTtsRequest({
    text: "Prepared 3 fields; 1 remaining.",
    apiKey: "test-voice-key"
  });
  assert.equal(ttsReq.endpoint, SARVAM_TTS_ENDPOINT);
  assert.equal(ttsReq.headers["api-subscription-key"], "test-voice-key");
  assert.equal(ttsReq.body.model, SARVAM_TTS_MODEL);
  assert.equal(ttsReq.body.output_audio_codec, "wav");

  const noKeyTts = await synthesizeWithBulbul({ text: "Hello" });
  assert.equal(noKeyTts.ok, false);
  assert.equal(noKeyTts.fallback, "browser-speech");

  const mockTtsOk = async () => ({
    ok: true,
    status: 200,
    async text() {
      return JSON.stringify({ request_id: "req_1", audios: [sampleBase64] });
    }
  });
  const ttsOk = await synthesizeWithBulbul(
    { text: "Ready to fill.", apiKey: "test-voice-key", retryDelayMs: 0 },
    mockTtsOk
  );
  assert.equal(ttsOk.ok, true);
  assert.equal(ttsOk.model, SARVAM_TTS_MODEL);
  assert.equal(ttsOk.audioBase64, sampleBase64);
  assert.equal(ttsOk.audioDataUrl, `data:audio/wav;base64,${sampleBase64}`);

  const ttsFail = await synthesizeWithBulbul(
    { text: "Ready to fill.", apiKey: "sk_dummy_secret_value_98765", retryDelayMs: 0 },
    mockVoiceFail
  );
  assert.equal(ttsFail.ok, false);
  assert.equal(ttsFail.fallback, "browser-speech");
  assert.match(ttsFail.error, /401/);
  assert.doesNotMatch(ttsFail.error, /sk_dummy_secret_value_98765/);
});

test("matcher.js parses natural spoken Saaras gap instructions alongside key-value notes", () => {
  const plan = buildLocalPreviewPlan({
    fields: [
      { id: "pd_0", tag: "input", type: "text", label: "City", placeholder: "" },
      { id: "pd_1", tag: "textarea", type: "textarea", label: "Reason for Leave", placeholder: "" }
    ],
    profileVault: "",
    gapInstruction: "My city is Hyderabad and reason is attending Sarvam hackathon"
  });
  assert.equal(plan.filled.length, 2);
  assert.equal(plan.filled[0].value, "Hyderabad");
  assert.equal(plan.filled[1].value, "attending Sarvam hackathon");
});

test("popup.html and popup.css implement editorial palette, skippable onboarding, + vault, and wired Sarvam voice controls", () => {
  const html = fs.readFileSync(path.join(extDir, "popup.html"), "utf8");
  const css = fs.readFileSync(path.join(extDir, "popup.css"), "utf8");

  assert.match(css, /#F6F3EC/i);
  assert.match(css, /#182026/i);
  assert.match(css, /#D95D39/i);
  assert.match(css, /#2A7B6F/i);
  assert.match(css, /#E09F1F/i);

  assert.match(html, /Quick Profile Setup/);
  assert.match(html, /Ignore/);
  assert.match(html, /Add vault field/);
  assert.match(html, /Wipe Local Data/);
  assert.match(html, /Test Connection/);
  assert.match(html, /Missing fields/);
  assert.match(html, /Approve &amp; Fill/);
  assert.match(html, /Fill \+ Copy Fallback/);
  assert.match(html, /Voice Input \(Saaras\)/);
  assert.match(html, /Voice Readback \(Bulbul\)/);
});
