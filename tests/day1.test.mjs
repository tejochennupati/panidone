import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import {
  GEMINI_DEFAULT_MODEL,
  MISSING_GEMINI_KEY_ERROR,
  normalizeGeminiModel,
  parseAnswerPreferences,
  SYSTEM_INSTRUCTION,
  SCREENSHOT_EXTRACT_PROMPT,
  DOCUMENT_IMPORT_PROMPT,
  buildGeminiMappingRequestBody,
  buildGeminiScreenshotRequestBody,
  buildGeminiDocumentImportBody,
  extractGeminiResponseText,
  parseMappingResponse,
  parseScreenshotResponse,
  parseDocumentImportResponse
} from "../panidone-extension/prompts.js";
import {
  CALM_SENSITIVE_NOTICE,
  PASSWORD_WARNING_NOTICE,
  NOT_IN_RESUME_MARKER,
  buildResumeMemory,
  detectTextLanguage,
  getSensitiveWarning,
  isSensitiveText,
  normalizeProfileLabel,
  partitionSafeProfileSaves,
  repairRoleGroundingDraft,
  resolveCanonicalFieldKey,
  validateGroundedFieldValue,
  vaultEntriesToText,
  buildLocalPreviewPlan
} from "../panidone-extension/matcher.js";
import {
  GEMINI_API_BASE,
  GEMINI_MODEL,
  resolveGeminiTransport,
  sanitizeErrorMessage,
  testGeminiConnection,
  planFillWithGemini,
  captureAndExtractQuestions,
  extractProfileFromDocument
} from "../panidone-extension/background.js";
import {
  SESSION_STORAGE_KEY,
  getSessionStorageArea,
  savePopupSessionState,
  loadPopupSessionState,
  clearPopupSessionState,
  buildCopyFallbackText,
  shouldOfferScreenshotFallback,
  applyInstructionPreset,
  formatProfileBadge,
  canDraftBlankQuestions,
  computePendingMissingIds,
  clearScanSessionOnly,
  closePasteTextBox,
  renderMissingKeyBanner,
  syncPostScanView,
  mergeScreenshotQuestions,
  shouldAutoCaptureFallback,
  buildScreenshotCopyAllText,
  saveInlineDetailToMemory,
  NOT_IN_PROFILE_LABEL,
  commitDirectMissingRowSave,
  getLocalOnboardingStorageArea,
  shouldShowFirstTimeOnboarding,
  markOnboardingCompleted,
  openFirstTimeOnboardingOnHydrate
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

test("repo stays lean without old Sarvam deps, extra docs, or media folders", () => {
  assert.equal(fs.existsSync(path.join(repoRoot, "ADR.md")), false);
  assert.equal(fs.existsSync(path.join(repoRoot, "PANIDONE_SPEC.md")), false);
  assert.equal(fs.existsSync(path.join(repoRoot, "docs")), false);
  assert.equal(fs.existsSync(path.join(repoRoot, "media")), false);
  assert.equal(fs.existsSync(path.join(repoRoot, "scripts")), false);
  assert.equal(fs.existsSync(path.join(repoRoot, "README.md")), true);
  assert.equal(fs.existsSync(path.join(repoRoot, ".gitignore")), true);
  assert.equal(fs.existsSync(path.join(repoRoot, ".env.example")), true);

  const readme = fs.readFileSync(path.join(repoRoot, "README.md"), "utf8");
  assert.ok(readme.split(/\r?\n/).length <= 80, "README.md must stay concise (<= 80 lines)");
  assert.doesNotMatch(readme, /\b(sarvam|saaras|bulbul)\b/i);

  const envExample = fs.readFileSync(path.join(repoRoot, ".env.example"), "utf8");
  assert.match(envExample, /GEMINI_API_KEY=your_key_here/);
  assert.match(envExample, /GEMINI_PROXY_URL=/);
  assert.doesNotMatch(envExample, /AIza[A-Za-z0-9_-]{10,}/);
});

test("manifest.json uses Gemini BYOK MV3 contract without Sarvam permissions", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(extDir, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, "PaniDone");
  assert.deepEqual(manifest.permissions, ["activeTab", "storage", "scripting"]);
  assert.deepEqual(manifest.host_permissions, ["https://generativelanguage.googleapis.com/*"]);
  assert.deepEqual(manifest.optional_host_permissions, ["https://*/*", "http://*/*"]);
  assert.equal(manifest.action.default_popup, "popup.html");
  assert.equal(manifest.background.service_worker, "background.js");
  assert.deepEqual(manifest.content_scripts[0].js, ["content.js"]);

  for (const iconPath of Object.values(manifest.icons)) {
    const buf = fs.readFileSync(path.join(extDir, iconPath));
    assert.equal(buf.subarray(0, 4).toString("hex"), "89504e47", `${iconPath} must be PNG`);
  }
});

test("prompts.js builds strict Gemini generateContent payloads and validates JSON responses", () => {
  assert.equal(GEMINI_DEFAULT_MODEL, "gemini-3.5-flash-lite");
  assert.deepEqual(normalizeGeminiModel("models/gemini-3.5-flash-lite"), {
    model: "gemini-3.5-flash-lite",
    migratedFrom: ""
  });
  assert.deepEqual(normalizeGeminiModel("gemini-2.5-flash"), {
    model: "gemini-3.5-flash-lite",
    migratedFrom: "gemini-2.5-flash"
  });
  assert.deepEqual(normalizeGeminiModel("models/gemini-2.5-flash"), {
    model: "gemini-3.5-flash-lite",
    migratedFrom: "gemini-2.5-flash"
  });
  assert.match(SYSTEM_INSTRUCTION, /"filled"/);
  assert.match(SCREENSHOT_EXTRACT_PROMPT, /"questions"/);

  const reqBody = buildGeminiMappingRequestBody({
    fields: [{ id: "pd_0", tag: "textarea", type: "textarea", label: "What do you know about LLMs?" }],
    profileVault: "Projects: Built RAG pipeline with Python",
    userInstruction: "Focus on retrieval tuning",
    tone: "concise"
  });
  assert.equal(reqBody.generationConfig.responseMimeType, "application/json");
  assert.match(reqBody.contents[0].parts[0].text, /What do you know about LLMs\?/);

  const shotBody = buildGeminiScreenshotRequestBody({
    imageBase64: "iVBORw0KGgo=",
    mimeType: "image/png",
    profileVault: "Name: Surya"
  });
  assert.equal(shotBody.contents[0].parts[0].inline_data.mime_type, "image/png");

  const apiText = extractGeminiResponseText({
    candidates: [
      {
        content: {
          parts: [
            {
              text: '```json\n{"filled":[{"id":"pd_0","value":"Built RAG search.","confidence":1.4,"needs_review":true}],"missing":[{"id":"pd_1","label":"Salary"}],"summary":"Drafted 1 answer."}\n```'
            }
          ]
        }
      }
    ]
  });
  const parsed = parseMappingResponse(apiText);
  assert.equal(parsed.filled.length, 1);
  assert.equal(parsed.filled[0].confidence, 1);
  assert.equal(parsed.filled[0].needsReview, true);
  assert.equal(parsed.missing[0].id, "pd_1");

  const shotParsed = parseScreenshotResponse(
    JSON.stringify({
      questions: [{ label: "Why this role?", draft: "Enjoy shipping student tools.", confidence: 0.9 }],
      summary: "Extracted 1 question."
    })
  );
  assert.equal(shotParsed.questions.length, 1);
  assert.equal(shotParsed.questions[0].label, "Why this role?");
});

test("matcher.js excludes sensitive entries, separates verified vs draft items, and avoids name bleed", () => {
  assert.equal(isSensitiveText("Aadhaar Number"), true);
  assert.equal(isSensitiveText("Bank Account IFSC"), true);
  assert.equal(isSensitiveText("Card CVV"), true);
  assert.equal(isSensitiveText("Projects & Skills"), false);
  assert.equal(CALM_SENSITIVE_NOTICE, "Please don't give bank details, passwords, or private IDs.");

  const text = vaultEntriesToText([
    { label: "Name", value: "Surya", enabled: true },
    { label: "Email", value: "surya@example.com", enabled: true },
    { label: "Education", value: "B.Tech CSE, IIIT", enabled: true },
    { label: "Projects", value: "Built RAG PDF Q&A assistant", enabled: true },
    { label: "Aadhaar", value: "1234-5678-9012", enabled: true }
  ]);
  assert.doesNotMatch(text, /1234-5678-9012/);

  const plan = buildLocalPreviewPlan({
    fields: [
      { id: "pd_0", tag: "input", type: "text", label: "Full Name", placeholder: "" },
      { id: "pd_1", tag: "input", type: "email", label: "Email", placeholder: "" },
      { id: "pd_2", tag: "input", type: "text", label: "College Name", placeholder: "" },
      { id: "pd_3", tag: "input", type: "text", label: "Company Name", placeholder: "" },
      { id: "pd_4", tag: "textarea", type: "textarea", label: "Projects Summary", placeholder: "" },
      { id: "pd_5", tag: "textarea", type: "textarea", label: "What do you know about LLMs?", placeholder: "" },
      { id: "pd_6", tag: "input", type: "text", label: "Bank Account", placeholder: "" },
      { id: "pd_7", tag: "input", type: "text", label: "Project Name", placeholder: "" },
      { id: "pd_8", tag: "input", type: "text", label: "Domain Name", placeholder: "" },
      { id: "pd_9", tag: "input", type: "text", label: "Father's Name", placeholder: "" }
    ],
    profileVault: text
  });

  assert.equal(plan.filled.find((i) => i.id === "pd_0")?.trust, "verified");
  assert.equal(plan.filled.find((i) => i.id === "pd_1")?.trust, "verified");
  assert.equal(plan.filled.find((i) => i.id === "pd_2")?.value, "B.Tech CSE, IIIT");
  assert.equal(plan.filled.find((i) => i.id === "pd_4")?.trust, "draft");
  assert.deepEqual(plan.missing.map((m) => m.id), ["pd_3", "pd_5", "pd_7", "pd_8", "pd_9"]);
});

test("background.js routes Verified Vault fast-path, Gemini BYOK drafting, single-screenshot fallback, and key isolation", async () => {
  const transport = resolveGeminiTransport({
    apiKey: "AIzaDummyKeyValue1234567890",
    model: "models/gemini-3.5-flash-lite"
  });
  assert.equal(transport.endpoint, `${GEMINI_API_BASE}/gemini-3.5-flash-lite:generateContent`);
  assert.equal(transport.headers["x-goog-api-key"], "AIzaDummyKeyValue1234567890");
  assert.doesNotMatch(transport.endpoint, /AIzaDummyKeyValue/);

  const migratedTransport = resolveGeminiTransport({
    apiKey: "AIzaDummyKeyValue1234567890",
    model: "gemini-2.5-flash"
  });
  assert.equal(migratedTransport.model, "gemini-3.5-flash-lite");
  assert.equal(migratedTransport.endpoint, `${GEMINI_API_BASE}/gemini-3.5-flash-lite:generateContent`);

  let deprecatedAttempts = 0;
  await assert.rejects(
    () =>
      testGeminiConnection(
        { apiKey: "AIzaDummySecret8888888888", model: "gemini-2.5-pro" },
        async () => {
          deprecatedAttempts += 1;
          return {
            ok: false,
            status: 404,
            async text() {
              return JSON.stringify({
                error: { message: "models/gemini-2.5-pro is no longer available to new users AIzaDummySecret8888888888" }
              });
            }
          };
        }
      ),
    (err) =>
      /404/.test(err.message) &&
      /gemini-3\.5-flash-lite/.test(err.message) &&
      !/AIzaDummySecret8888888888/.test(err.message)
  );
  assert.equal(deprecatedAttempts, 1);

  // 1. Fast path (<10ms): all fields resolved from Vault -> zero Gemini API call
  let fetchCalled = false;
  const vaultOnly = await planFillWithGemini(
    {
      fields: [
        { id: "pd_0", tag: "input", type: "text", label: "Full Name" },
        { id: "pd_1", tag: "input", type: "email", label: "Email" }
      ],
      vaultEntries: [
        { label: "Name", value: "Surya", enabled: true },
        { label: "Email", value: "surya@example.com", enabled: true }
      ],
      apiKey: "AIzaDummyKeyValue1234567890"
    },
    async () => {
      fetchCalled = true;
      throw new Error("Should not fetch when Vault covers all fields");
    }
  );
  assert.equal(fetchCalled, false);
  assert.equal(vaultOnly.source, "vault-local");
  assert.equal(vaultOnly.plan.filled.length, 2);

  // 1b. Missing Gemini API key guard: blocks AI call cleanly with exact English error + setup guidance
  let missingKeyFetchCalled = false;
  const missingPlanRes = await planFillWithGemini(
    {
      fields: [
        { id: "pd_0", tag: "textarea", type: "textarea", label: "Why join?" }
      ],
      vaultEntries: [],
      apiKey: ""
    },
    async () => {
      missingKeyFetchCalled = true;
      throw new Error("Should not fetch when Gemini key is missing");
    }
  );
  assert.equal(missingKeyFetchCalled, false);
  assert.equal(missingPlanRes.missingApiKey, true);
  assert.equal(
    missingPlanRes.error,
    "Your Gemini API key was not inserted yet. Open My Profile & Setup -> Connect Gemini AI, paste your key, click Save Config, and try again."
  );

  const missingForcedRes = await planFillWithGemini(
    {
      fields: [{ id: "pd_0", tag: "textarea", type: "textarea", label: "Why join?" }],
      vaultEntries: [],
      forceGemini: true,
      apiKey: ""
    },
    async () => {
      throw new Error("Should not fetch when forced without API key");
    }
  );
  assert.equal(missingForcedRes.ok, false);
  assert.equal(missingForcedRes.missingApiKey, true);
  assert.equal(missingForcedRes.error, MISSING_GEMINI_KEY_ERROR);

  const missingShotRes = await captureAndExtractQuestions({
    imageDataUrl: "data:image/png;base64,iVBORw0KGgo=",
    apiKey: ""
  });
  assert.equal(missingShotRes.ok, false);
  assert.equal(missingShotRes.missingApiKey, true);
  assert.equal(missingShotRes.error, MISSING_GEMINI_KEY_ERROR);

  // 2. Gap-fill / LLM question drafting via Gemini BYOK + Test Connection
  const ping = await testGeminiConnection(
    { apiKey: "AIzaDummyKeyValue1234567890" },
    async () => ({
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({ candidates: [{ content: { parts: [{ text: "OK" }] } }] });
      }
    })
  );
  assert.equal(ping.ok, true);
  assert.equal(ping.model, GEMINI_MODEL);

  const hybridPlan = await planFillWithGemini(
    {
      fields: [
        { id: "pd_0", tag: "input", type: "text", label: "Full Name" },
        { id: "pd_1", tag: "textarea", type: "textarea", label: "What do you know about LLMs?" }
      ],
      vaultEntries: [{ label: "Name", value: "Surya", enabled: true }],
      apiKey: "AIzaDummyKeyValue1234567890"
    },
    async () => ({
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      filled: [{ id: "pd_1", value: "I build RAG pipelines and eval harnesses.", confidence: 0.9, needs_review: true }],
                      missing: [],
                      summary: "1 verified, 1 Gemini draft."
                    })
                  }
                ]
              }
            }
          ]
        });
      }
    })
  );
  assert.equal(hybridPlan.source, "gemini-byok");
  assert.equal(hybridPlan.plan.verifiedFacts.length, 1);
  assert.equal(hybridPlan.plan.llmDrafts.length, 1);
  assert.equal(hybridPlan.plan.filled[0].trust, "verified");
  assert.equal(hybridPlan.plan.filled[0].value, "Surya");
  assert.equal(hybridPlan.plan.filled[1].trust, "draft");
  assert.match(hybridPlan.plan.filled[1].value, /RAG pipelines/);

  // Targeted regenerate preserves edited existingFills even for Vault fields
  const regenPlan = await planFillWithGemini(
    {
      fields: [
        { id: "pd_0", tag: "input", type: "text", label: "Full Name" },
        { id: "pd_1", tag: "textarea", type: "textarea", label: "What do you know about LLMs?" }
      ],
      vaultEntries: [{ label: "Name", value: "Surya", enabled: true }],
      existingFills: [
        { id: "pd_0", value: "Surya Kanth", trust: "verified", source: "manual" },
        { id: "pd_1", value: "Old draft", trust: "draft", source: "gemini" }
      ],
      targetFieldId: "pd_1",
      forceGemini: true,
      apiKey: "AIzaDummyKeyValue1234567890"
    },
    async () => ({
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      filled: [{ id: "pd_1", value: "Updated LLM draft.", confidence: 0.92, needs_review: true }],
                      missing: [],
                      summary: "Regenerated 1 draft."
                    })
                  }
                ]
              }
            }
          ]
        });
      }
    })
  );
  assert.equal(regenPlan.plan.filled[0].value, "Surya Kanth");
  assert.equal(regenPlan.plan.filled[1].value, "Updated LLM draft.");

  // 3. Screenshot fallback retries on 429, extracts non-sensitive questions, and redacts leaked keys
  let capturedShotBody = null;
  let shotAttempts = 0;
  const shotResult = await captureAndExtractQuestions(
    {
      imageDataUrl: "data:image/png;base64,iVBORw0KGgo=",
      vaultEntries: [{ label: "Name", value: "Surya", enabled: true }],
      userInstruction: "Answer in 2-3 lines only in Telugu",
      tone: "formal",
      apiKey: "AIzaDummyKeyValue1234567890",
      maxRetries: 1,
      retryDelayMs: 0
    },
    async (_url, init) => {
      capturedShotBody = JSON.parse(init.body);
      shotAttempts += 1;
      if (shotAttempts === 1) {
        return {
          ok: false,
          status: 429,
          async text() {
            return JSON.stringify({ error: { message: "Rate limit AIzaDummyKeyValue1234567890" } });
          }
        };
      }
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        questions: [
                          { label: "Why join?", draft: "Passionate about applied AI.", confidence: 0.88 },
                          { label: "Bank Account Number", draft: "123456789", confidence: 0.9 }
                        ],
                        summary: "Extracted 1 safe question."
                      })
                    }
                  ]
                }
              }
            ]
          });
        }
      };
    }
  );
  assert.equal(shotAttempts, 2);
  assert.equal(shotResult.ok, true);
  assert.match(capturedShotBody.contents[0].parts[1].text, /Answer in 2-3 lines only in Telugu/);
  assert.match(capturedShotBody.contents[0].parts[1].text, /"tone":"formal"/);
  const parsedShotText = JSON.parse(capturedShotBody.contents[0].parts[1].text);
  assert.equal(parsedShotText.answer_preferences.languagePreference, "Telugu");
  assert.equal(parsedShotText.answer_preferences.lengthConstraint, "2-3 lines");
  assert.equal(shotResult.questions.length, 1);
  assert.equal(shotResult.questions[0].label, "Why join?");

  const prefsCheck = parseAnswerPreferences({
    tone: "professional",
    customInstructions: "2-3 lines; Simple Telugu; Python code; formal job form"
  });
  assert.deepEqual(prefsCheck, {
    tone: "professional",
    customInstructions: "2-3 lines; Simple Telugu; Python code; formal job form",
    lengthConstraint: "2-3 lines",
    languagePreference: "Telugu",
    codeLanguage: "Python",
    contextStyle: "job application"
  });

  let capturedFillBody = null;
  await planFillWithGemini(
    {
      fields: [{ id: "pd_0", tag: "textarea", type: "textarea", label: "Write a reverse string function" }],
      vaultEntries: [{ label: "Name", value: "Teja", enabled: true }],
      gapInstruction: prefsCheck.customInstructions,
      tone: "professional",
      answerPreferences: prefsCheck,
      apiKey: "AIzaDummyKeyValue1234567890"
    },
    async (_url, init) => {
      capturedFillBody = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify({ filled: [{ id: "pd_0", value: "def rev(s): return s[::-1]", confidence: 0.9 }], missing: [], summary: "Done" }) }] } }]
          });
        }
      };
    }
  );
  const fillPayload = JSON.parse(capturedFillBody.contents[0].parts[0].text);
  assert.equal(fillPayload.answer_preferences.languagePreference, "Telugu");
  assert.equal(fillPayload.answer_preferences.lengthConstraint, "2-3 lines");
  assert.equal(fillPayload.answer_preferences.codeLanguage, "Python");
  assert.equal(fillPayload.answer_preferences.tone, "professional");

  // 3b. Restricted iframe LLM quiz fixture + open-ended & MCQ screenshot extraction with preset chips
  const iframeFixturePath = path.join(repoRoot, "tests", "iframe-llm-quiz-fixture.html");
  assert.equal(fs.existsSync(iframeFixturePath), true);
  const iframeFixtureHtml = fs.readFileSync(iframeFixturePath, "utf8");
  assert.match(iframeFixtureHtml, /<iframe[^>]*srcdoc=/i);
  assert.match(iframeFixtureHtml, /What is LLM\?/);
  assert.match(iframeFixtureHtml, /type="radio"[^>]*value="A"/i);
  assert.match(iframeFixtureHtml, /type="radio"[^>]*value="B"/i);
  assert.match(iframeFixtureHtml, /type="radio"[^>]*value="C"/i);

  const chipPrefs = parseAnswerPreferences({
    tone: "student",
    customInstructions: "In 2-3 lines; Step by step explain; Plain English"
  });
  assert.equal(chipPrefs.lengthConstraint, "2-3 lines");
  assert.equal(chipPrefs.explanationStyle, "step by step");
  assert.equal(chipPrefs.languagePreference, "English");

  let capturedQuizShotBody = null;
  const quizShotResult = await captureAndExtractQuestions(
    {
      imageDataUrl: "data:image/png;base64,iVBORw0KGgo=",
      userInstruction: chipPrefs.customInstructions,
      tone: chipPrefs.tone,
      answerPreferences: chipPrefs,
      apiKey: "AIzaDummyQuizKey1234567890"
    },
    async (_url, init) => {
      capturedQuizShotBody = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        questions: [
                          {
                            label: "What is LLM?",
                            draft: "1. A Large Language Model predicts next tokens.\n2. It learns patterns from massive text to answer and summarize.",
                            confidence: 0.92
                          },
                          {
                            label: "Which mechanism lets LLMs weigh relationships across words in a prompt?",
                            draft: "A) Self-Attention",
                            confidence: 0.96
                          }
                        ],
                        summary: "Extracted 1 open-ended answer and 1 MCQ option."
                      })
                    }
                  ]
                }
              }
            ]
          });
        }
      };
    }
  );
  assert.equal(quizShotResult.ok, true);
  assert.equal(quizShotResult.questions.length, 2);
  assert.equal(quizShotResult.questions[0].label, "What is LLM?");
  assert.equal(quizShotResult.questions[1].draft, "A) Self-Attention");
  const quizShotMeta = JSON.parse(capturedQuizShotBody.contents[0].parts[1].text);
  assert.equal(quizShotMeta.answer_preferences.explanationStyle, "step by step");
  assert.equal(quizShotMeta.answer_preferences.languagePreference, "English");
  assert.equal(quizShotMeta.answer_preferences.lengthConstraint, "2-3 lines");

  // 3c. Resume memory separates Verified Background from Target Role & repairs ungrounded frontend drift
  const aiVaultEntries = [
    { label: "Headline", value: "AI & Automation Builder", enabled: true },
    { label: "Target Role", value: "AI Engineer / Automation Specialist", enabled: true },
    { label: "Future Goals", value: "Design multi-agent workflows with LangGraph and MCP", enabled: true },
    { label: "Projects", value: "PaniDone, FlowClarify, VibeVisualizer", enabled: true },
    { label: "Skills", value: "Python, LangGraph, MCP, Data Science, Gemini API", enabled: true },
    { label: "Certifications", value: "AWS Certified AI Practitioner", enabled: true },
    { label: "Education", value: "B.Tech CSE (AI & DS)", enabled: true }
  ];
  const aiMemory = buildResumeMemory(aiVaultEntries);
  assert.equal(aiMemory.mentionsFrontend, false);
  assert.equal(aiMemory.verifiedBackground.projects, "PaniDone, FlowClarify, VibeVisualizer");
  assert.equal(aiMemory.verifiedBackground.certifications, "AWS Certified AI Practitioner");
  assert.equal(aiMemory.targetRoleAndGoals.targetRole, "AI Engineer / Automation Specialist");
  assert.match(aiMemory.targetRoleAndGoals.futureGoals, /LangGraph and MCP/);

  let roleShotBody = null;
  const groundedRoleShot = await captureAndExtractQuestions(
    {
      imageDataUrl: "data:image/png;base64,iVBORw0KGgo=",
      vaultEntries: aiVaultEntries,
      apiKey: "AIzaDummyRoleKey1234567890"
    },
    async (_url, init) => {
      roleShotBody = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        questions: [
                          {
                            label: "Why do you want this role?",
                            draft: "I am passionate about frontend engineering and CSS UI design.",
                            confidence: 0.85
                          }
                        ],
                        summary: "Extracted 1 role answer."
                      })
                    }
                  ]
                }
              }
            ]
          });
        }
      };
    }
  );
  assert.equal(groundedRoleShot.ok, true);
  assert.equal(groundedRoleShot.questions.length, 1);
  assert.doesNotMatch(groundedRoleShot.questions[0].draft, /\bfront[-\s]?end\b/i);
  assert.match(groundedRoleShot.questions[0].draft, /AI Engineer \/ Automation Specialist/);
  assert.match(groundedRoleShot.questions[0].draft, /PaniDone, FlowClarify, VibeVisualizer/);

  const roleShotMeta = JSON.parse(roleShotBody.contents[0].parts[1].text);
  assert.equal(roleShotMeta.resume_memory.verified_background.projects, "PaniDone, FlowClarify, VibeVisualizer");
  assert.equal(roleShotMeta.resume_memory.target_role_and_goals.targetRole, "AI Engineer / Automation Specialist");
  assert.match(SCREENSHOT_EXTRACT_PROMPT, /NEVER default to generic "frontend engineering"/i);

  // Genuine frontend resumes are preserved untouched
  const frontendMemory = buildResumeMemory("Role: Frontend Engineer\nSkills: React, CSS");
  assert.equal(frontendMemory.mentionsFrontend, true);
  assert.equal(
    repairRoleGroundingDraft({
      label: "Why do you want this role?",
      draft: "I enjoy frontend engineering with React.",
      resumeMemory: frontendMemory
    }).repaired,
    false
  );

  // 3d. Zero-hallucination guard rejects city-to-university & ungrounded Work Authorization/Employer claims
  const parisVault = [{ label: "Name", value: "Teja", enabled: true }, { label: "City", value: "Paris", enabled: true }];
  const extrapolatedDomPlan = await planFillWithGemini(
    {
      fields: [
        { id: "pd_0", tag: "input", type: "text", label: "University Name" },
        { id: "pd_1", tag: "textarea", type: "textarea", label: "What projects have you done?" },
        {
          id: "pd_2",
          tag: "select",
          type: "select-one",
          label: "Work Authorization",
          options: [
            { value: "Eligible to work without sponsorship", text: "Eligible to work without sponsorship" },
            { value: "Requires sponsorship", text: "Requires sponsorship" }
          ]
        }
      ],
      vaultEntries: [...parisVault, { label: "Projects", value: "PaniDone, FlowClarify, VibeVisualizer", enabled: true }],
      apiKey: "AIzaDummyExtrapolateKey123456"
    },
    async () => ({
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      filled: [
                        { id: "pd_0", value: "Paris University", confidence: 0.85, needs_review: true },
                        { id: "pd_1", value: "PaniDone, FlowClarify, VibeVisualizer", confidence: 0.92, needs_review: true },
                        { id: "pd_2", value: "Eligible to work without sponsorship", confidence: 0.9, needs_review: true }
                      ],
                      missing: [],
                      summary: "Drafted fields."
                    })
                  }
                ]
              }
            }
          ]
        });
      }
    })
  );
  assert.equal(extrapolatedDomPlan.plan.filled.some((f) => f.id === "pd_0"), false);
  assert.equal(extrapolatedDomPlan.plan.filled.some((f) => f.id === "pd_2"), false);
  assert.equal(extrapolatedDomPlan.plan.missing[0].id, "pd_0");
  assert.equal(extrapolatedDomPlan.plan.missing[0].reason, NOT_IN_RESUME_MARKER);
  assert.equal(extrapolatedDomPlan.plan.missing.find((m) => m.id === "pd_2")?.reason, NOT_IN_RESUME_MARKER);
  assert.equal(
    extrapolatedDomPlan.plan.filled.find((f) => f.id === "pd_1")?.value,
    "PaniDone, FlowClarify, VibeVisualizer"
  );

  const extrapolatedShot = await captureAndExtractQuestions(
    {
      imageDataUrl: "data:image/png;base64,iVBORw0KGgo=",
      vaultEntries: [
        ...parisVault,
        { label: "Projects", value: "PaniDone, FlowClarify, VibeVisualizer", enabled: true },
        { label: "Bio", value: "I build multi-agent automation tools.", enabled: true }
      ],
      apiKey: "AIzaDummyExtrapolateShotKey12"
    },
    async () => ({
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      questions: [
                        { label: "University Name", draft: "Paris University", confidence: 0.82 },
                        { label: "Years of Experience", draft: "5 years", confidence: 0.8 },
                        { label: "Work Authorization", draft: "Eligible to work without sponsorship", confidence: 0.84 },
                        { label: "Employer", draft: "Google", confidence: 0.8 },
                        { label: "What projects have you done?", draft: "PaniDone, FlowClarify, VibeVisualizer", confidence: 0.95 },
                        { label: "What is API?", draft: "An API is a contract that lets two applications communicate.", confidence: 0.92 },
                        { label: "What is MCP?", draft: "Model Context Protocol connects AI models to tools and data sources.", confidence: 0.92 }
                      ],
                      summary: "Extracted answers."
                    })
                  }
                ]
              }
            }
          ]
        });
      }
    })
  );
  assert.equal(extrapolatedShot.ok, true);
  assert.equal(extrapolatedShot.questions[0].draft, NOT_IN_RESUME_MARKER);
  assert.equal(extrapolatedShot.questions[1].draft, NOT_IN_RESUME_MARKER);
  assert.equal(extrapolatedShot.questions[2].draft, NOT_IN_RESUME_MARKER);
  assert.equal(extrapolatedShot.questions[3].draft, NOT_IN_RESUME_MARKER);
  assert.equal(extrapolatedShot.questions[4].draft, "PaniDone, FlowClarify, VibeVisualizer");
  assert.match(extrapolatedShot.questions[5].draft, /API/i);
  assert.match(extrapolatedShot.questions[6].draft, /Model Context Protocol/i);
  assert.equal(
    buildScreenshotCopyAllText(extrapolatedShot.questions),
    [
      "What projects have you done?: PaniDone, FlowClarify, VibeVisualizer",
      "What is API?: An API is a contract that lets two applications communicate.",
      "What is MCP?: Model Context Protocol connects AI models to tools and data sources."
    ].join("\n\n")
  );
  assert.equal(
    validateGroundedFieldValue({
      label: "College",
      value: "Paris Institute of Technology",
      resumeMemory: buildResumeMemory(parisVault)
    }).grounded,
    false
  );
  assert.equal(
    validateGroundedFieldValue({
      label: "Visa / Work Eligibility",
      value: "Eligible to work without sponsorship",
      resumeMemory: buildResumeMemory(parisVault)
    }).grounded,
    false
  );

  // 3e. Inline Fill -> Save persists user-entered non-sensitive details (e.g., "3" for Years of Experience,
  // explicit Work Authorization), reuses them on future scans, never auto-saves model guesses, and blocks sensitive inputs.
  const initialVault = [...parisVault];
  const savedInline = saveInlineDetailToMemory({
    label: "Years of Experience *",
    value: "3",
    currentEntries: initialVault
  });
  assert.equal(savedInline.ok, true);
  assert.equal(savedInline.entry.label, "Years of Experience");
  assert.equal(savedInline.entry.value, "3");
  assert.equal(initialVault.length, 2, "Must not mutate unconfirmed list blindly without updating state");

  const savedAuthInline = saveInlineDetailToMemory({
    label: "Work Authorization *",
    value: "Authorized in India",
    currentEntries: savedInline.entries
  });
  assert.equal(savedAuthInline.ok, true);

  const reusedExpPlan = buildLocalPreviewPlan({
    fields: [
      { id: "pd_exp", tag: "input", type: "text", label: "Years of Experience" },
      { id: "pd_auth", tag: "input", type: "text", label: "Work Authorization" }
    ],
    profileVault: vaultEntriesToText(savedAuthInline.entries)
  });
  assert.equal(reusedExpPlan.filled.length, 2);
  assert.equal(reusedExpPlan.filled[0].value, "3");
  assert.equal(reusedExpPlan.filled[0].trust, "verified");
  assert.equal(reusedExpPlan.filled[1].value, "Authorized in India");
  assert.equal(reusedExpPlan.filled[1].trust, "verified");

  const blockedSensitiveInline = saveInlineDetailToMemory({
    label: "Aadhaar Number",
    value: "1234-5678-9012",
    currentEntries: savedInline.entries
  });
  assert.equal(blockedSensitiveInline.ok, false);
  assert.equal(blockedSensitiveInline.blocked, true);
  assert.equal(blockedSensitiveInline.warning, CALM_SENSITIVE_NOTICE);

  const blockedPwdInline = saveInlineDetailToMemory({
    label: "Password",
    value: "mySecret123",
    currentEntries: savedInline.entries
  });
  assert.equal(blockedPwdInline.ok, false);
  assert.equal(blockedPwdInline.blocked, true);
  assert.equal(blockedPwdInline.warning, PASSWORD_WARNING_NOTICE);

  const shotErrorRedacted = await captureAndExtractQuestions(
    {
      imageDataUrl: "data:image/png;base64,iVBORw0KGgo=",
      apiKey: "AIzaDummySecret9999999999",
      maxRetries: 0,
      retryDelayMs: 0
    },
    async () => ({
      ok: false,
      status: 400,
      async text() {
        return JSON.stringify({ error: { message: "Bad key AIzaDummySecret9999999999" } });
      }
    })
  );
  assert.equal(shotErrorRedacted.ok, false);
  assert.doesNotMatch(shotErrorRedacted.error, /AIzaDummySecret9999999999/);

  const redactedMsg = sanitizeErrorMessage("Bad key AIzaDummySecret1234567890 at ?key=AIzaDummySecret1234567890");
  assert.doesNotMatch(redactedMsg, /AIzaDummySecret/);

  // 4. Security isolation: content.js never holds keys/Sarvam refs and background.js enforces !sender?.tab
  const contentSource = fs.readFileSync(path.join(extDir, "content.js"), "utf8");
  const bgSource = fs.readFileSync(path.join(extDir, "background.js"), "utf8");
  assert.doesNotMatch(contentSource, /geminiApiKey|sarvam|saaras|bulbul/i);
  assert.doesNotMatch(bgSource, /sarvam|saaras|bulbul/i);
  assert.match(bgSource, /isExtensionUiOnly\s*=\s*!sender\?\.tab\s*&&\s*isSameExtension/);
  assert.match(bgSource, /export const GEMINI_MODEL = GEMINI_DEFAULT_MODEL/);
  assert.match(bgSource, /proxyUrl:\s*DEFAULT_PROXY_URL/);
  assert.match(bgSource, /model:\s*GEMINI_MODEL/);
  assert.doesNotMatch(bgSource, /captureVisibleTab\(tab\?\.windowId \?\? null/);
  assert.match(bgSource, /captureVisibleTab\(\{\s*format:\s*"png"\s*\}\)/);
});

test("content.js scans telemetry, skips sensitive inputs, triggers React _valueTracker, highlights Amber->Sage, and reverts atomically", () => {
  const trackerValues = [];
  const nameInput = makeMockElement({ id: "full_name", placeholder: "Full Name" });
  nameInput._valueTracker = { setValue: (v) => trackerValues.push(v) };
  let formSubmitted = false;
  nameInput.form = {
    submit() {
      formSubmitted = true;
    }
  };
  const pwdInput = makeMockElement({ id: "pwd", type: "password", placeholder: "Password" });
  const bankInput = makeMockElement({ id: "bank_acc", placeholder: "Bank Account" });
  const branchSelect = makeMockElement({
    tagName: "SELECT",
    id: "branch",
    ariaLabel: "Branch",
    options: [
      { value: "", textContent: "Select branch" },
      { value: "cse", textContent: "Computer Science" }
    ]
  });

  const mockDoc = {
    querySelector: () => null,
    getElementById: () => null,
    querySelectorAll(selector) {
      if (selector === "iframe") return [makeMockElement({ tagName: "IFRAME" })];
      return [nameInput, pwdInput, bankInput, branchSelect];
    }
  };

  const telemetry = contentHelpers.scanPageTelemetry(mockDoc);
  assert.equal(telemetry.fields.length, 2);
  assert.equal(telemetry.skippedSensitiveCount, 2);
  assert.equal(telemetry.iframeCount, 1);

  assert.equal(
    contentHelpers.previewPlan([
      { id: "pd_0", value: "Surya" },
      { id: "pd_1", value: "Computer Science" }
    ]),
    2
  );
  assert.equal(nameInput.value, "Surya");
  assert.equal(branchSelect.value, "cse");
  assert.equal(nameInput.style.outline, "2px solid #E09F1F");
  assert.equal(nameInput.getAttribute("data-panidone-status"), "preview");

  assert.equal(contentHelpers.applyPendingPlan(), 2);
  assert.equal(nameInput.value, "Surya");
  assert.equal(branchSelect.value, "cse");
  assert.equal(nameInput.style.outline, "2px solid #2A7B6F");
  assert.equal(nameInput.getAttribute("data-panidone-status"), "applied");
  assert.equal(formSubmitted, false);
  assert.deepEqual(trackerValues, [""]);

  assert.equal(contentHelpers.undoLastApply(), 2);
  assert.equal(nameInput.value, "");
  assert.equal(branchSelect.value, "");
  assert.equal(nameInput.style.outline, "2px solid #E09F1F");
  assert.equal(formSubmitted, false);

  contentHelpers.clearHighlights();
  assert.equal(nameInput.style.outline, "");

  // Clear during preview restores original pre-preview webpage values cleanly
  contentHelpers.previewPlan([{ id: "pd_0", value: "Surya" }]);
  assert.equal(nameInput.value, "Surya");
  contentHelpers.revertAllToOriginalValues();
  contentHelpers.clearHighlights();
  assert.equal(nameInput.value, "");
  assert.equal(nameInput.style.outline, "");

  // Undo also reverts user-added textarea edits/points back to pre-fill state & Amber preview
  const bioTextarea = makeMockElement({ tagName: "TEXTAREA", id: "bio", ariaLabel: "Summary" });
  bioTextarea.value = "Existing point";
  const bioScan = contentHelpers.scanPageTelemetry({
    querySelector: () => null,
    getElementById: () => null,
    querySelectorAll(sel) {
      return sel === "iframe" ? [] : [bioTextarea];
    }
  });
  assert.equal(bioScan.fields.length, 1);
  contentHelpers.previewPlan([{ id: "pd_0", value: "Existing point\n- Added point 1" }]);
  assert.equal(
    contentHelpers.applyPendingPlan([{ id: "pd_0", value: "Existing point\n- Added point 1\n- User edit 2" }]),
    1
  );
  assert.match(bioTextarea.value, /User edit 2/);
  assert.equal(contentHelpers.undoLastApply(), 1);
  assert.equal(bioTextarea.value, "Existing point");
  assert.equal(bioTextarea.style.outline, "2px solid #E09F1F");
  contentHelpers.clearHighlights();

  // Security defense-in-depth: raw API keys/Aadhaar patterns blocked by matcher, remote http proxy blocked, and DOM refuses sensitive payloads
  assert.equal(isSensitiveText("AIzaDummySecretKey1234567890"), true);
  assert.equal(isSensitiveText("1234-5678-9012"), true);
  assert.throws(
    () => resolveGeminiTransport({ apiKey: "AIzaDummySecretKey1234567890", proxyUrl: "http://evil.example.com/proxy" }),
    /https:\/\//i
  );
  assert.equal(
    sanitizeErrorMessage('{"error":{"api_key":"secret123","token":"tok999"}}'),
    '{"error":{"api_key":"[REDACTED]","token":"[REDACTED]"}}'
  );
  const nameCheckInput = makeMockElement({ id: "fullname", ariaLabel: "Full Name" });
  contentHelpers.scanPageTelemetry({
    querySelector: () => null,
    getElementById: () => null,
    querySelectorAll(sel) {
      return sel === "iframe" ? [] : [nameCheckInput];
    }
  });
  assert.equal(contentHelpers.previewPlan([{ id: "pd_0", value: "1234-5678-9012" }]), 0);
  assert.equal(contentHelpers.applyPendingPlan([{ id: "pd_0", value: "AIzaDummySecretKey1234567890" }]), 0);
  assert.equal(nameCheckInput.value, "");
});

test("popup.js session state persistence and popup.html/css editorial review controls work cleanly", async () => {
  const store = new Map();
  const mockArea = getSessionStorageArea({
    storage: {
      session: {
        async get(k) { return { [k]: store.get(k) }; },
        async set(obj) { for (const [k, v] of Object.entries(obj)) store.set(k, v); },
        async remove(k) { store.delete(k); }
      }
    }
  });

  await savePopupSessionState(
    {
      tabId: 12,
      pageUrl: "https://jobs.example.com",
      scannedFields: [{ id: "pd_0", label: "Full Name" }],
      previewItems: [{ id: "pd_0", value: "Surya", trust: "verified" }],
      screenshotQuestions: [{ label: "Why here?", draft: "Love shipping fast." }],
      skippedSensitiveCount: 2,
      iframeCount: 1
    },
    mockArea
  );
  const loaded = await loadPopupSessionState(mockArea);
  assert.equal(loaded.skippedSensitiveCount, 2);
  assert.equal(loaded.screenshotQuestions.length, 1);
  assert.equal(store.has(SESSION_STORAGE_KEY), true);
  assert.equal(
    buildCopyFallbackText({ scannedFields: loaded.scannedFields, previewItems: loaded.previewItems }),
    "Full Name: Surya"
  );
  const savedLocalProfile = [
    { label: "Name", value: "Surya", enabled: true },
    { label: "9th Class Marks", value: "228", enabled: true }
  ];
  const clearedSession = await clearScanSessionOnly(mockArea);
  assert.equal(clearedSession.scannedFields.length, 0);
  assert.equal(clearedSession.pendingMissingIds.length, 0);
  assert.equal(await loadPopupSessionState(mockArea), null);
  assert.equal(formatProfileBadge(savedLocalProfile.length), "Profile ready · 2");
  await clearPopupSessionState(mockArea);
  assert.equal(await loadPopupSessionState(mockArea), null);

  const html = fs.readFileSync(path.join(extDir, "popup.html"), "utf8");
  const css = fs.readFileSync(path.join(extDir, "popup.css"), "utf8");
  assert.doesNotMatch(html, /sarvam|saaras|bulbul|gemini-2\.5-flash|Take Screenshot/i);
  assert.match(css, /--bg:\s*#F6F3EC/i);
  assert.match(css, /--sage:\s*#2A7B6F/i);
  assert.match(css, /--amber:\s*#E09F1F/i);
  assert.match(css, /\.scroll-panel/);
  assert.match(html, /Smart Form &amp; Answer Helper/);
  assert.match(html, /Fill Form/);
  assert.match(html, /My Profile &amp; Setup/);
  assert.match(html, /Ready to Fill/);
  assert.match(html, /1\. Scan/);
  assert.match(html, /2\. Review/);
  assert.match(html, /3\. Fill/);
  assert.doesNotMatch(html, /Review before filling\. Nothing is submitted automatically\./);
  assert.match(
    html,
    /<h2 id="scanHeading">Ready to Fill<\/h2>\s*<p class="muted">Open any form or application and click <strong>Scan This Form<\/strong>\.<\/p>/
  );
  assert.doesNotMatch(html, /id="fieldList"/);
  assert.match(html, /id="missingWrap"/);
  assert.match(html, /id="scanIntroHead"/);
  assert.match(html, /id="flowSteps"/);
  assert.match(css, /#scanCard\.is-post-scan #draftActionRow[\s\S]*order:\s*3/);
  assert.match(css, /#scanCard\.is-post-scan\.has-screenshot-results #screenshotWrap[\s\S]*order:\s*3/);
  assert.match(css, /#scanCard\.is-post-scan\.is-iframe-fallback\.has-screenshot-results #screenshotWrap[\s\S]*max-height:\s*330px/);
  assert.match(css, /#scanCard\.is-post-scan #detailsHelperNote[\s\S]*order:\s*4/);
  assert.match(css, /#scanCard\.is-post-scan #missingWrap[\s\S]*order:\s*5/);
  assert.match(css, /#scanCard\.is-post-scan #approveRow[\s\S]*order:\s*8/);

  // Post-scan collapse hides Ready to Fill header, flow steps, and prior screenshot block
  const mkClassList = (initial = []) => {
    const set = new Set(initial);
    return {
      toggle(cls, force) {
        if (force === undefined) {
          if (set.has(cls)) set.delete(cls);
          else set.add(cls);
        } else if (force) set.add(cls);
        else set.delete(cls);
      },
      add(cls) { set.add(cls); },
      contains(cls) { return set.has(cls); }
    };
  };
  const scanCardMock = { classList: mkClassList() };
  const introMock = { classList: mkClassList() };
  const stepsMock = { classList: mkClassList() };
  const shotMock = { classList: mkClassList() };
  const draftRowMock = { classList: mkClassList() };
  const helperMock = { classList: mkClassList() };
  const missingMock = { classList: mkClassList() };
  const approveRowMock = { classList: mkClassList() };
  assert.equal(
    syncPostScanView({
      scanCardEl: scanCardMock,
      introHeadEl: introMock,
      flowStepsEl: stepsMock,
      screenshotWrapEl: shotMock,
      draftActionRowEl: draftRowMock,
      detailsHelperNoteEl: helperMock,
      missingWrapEl: missingMock,
      approveRowEl: approveRowMock,
      fieldsCount: 3
    }),
    true
  );
  assert.equal(scanCardMock.classList.contains("is-post-scan"), true);
  assert.equal(scanCardMock.classList.contains("is-iframe-fallback"), false);
  assert.equal(introMock.classList.contains("hidden"), true);
  assert.equal(stepsMock.classList.contains("hidden"), true);
  assert.equal(draftRowMock.classList.contains("hidden"), true);
  assert.equal(helperMock.classList.contains("hidden"), true);
  assert.equal(approveRowMock.classList.contains("hidden"), false);
  assert.equal(shotMock.classList.contains("hidden"), true);

  assert.equal(
    syncPostScanView({
      scanCardEl: scanCardMock,
      introHeadEl: introMock,
      flowStepsEl: stepsMock,
      screenshotWrapEl: shotMock,
      draftActionRowEl: draftRowMock,
      detailsHelperNoteEl: helperMock,
      missingWrapEl: missingMock,
      approveRowEl: approveRowMock,
      fieldsCount: 0
    }),
    false
  );
  assert.equal(scanCardMock.classList.contains("is-post-scan"), false);
  assert.equal(scanCardMock.classList.contains("is-iframe-fallback"), false);
  assert.equal(introMock.classList.contains("hidden"), false);
  assert.equal(stepsMock.classList.contains("hidden"), false);
  assert.equal(draftRowMock.classList.contains("hidden"), false);
  assert.equal(helperMock.classList.contains("hidden"), false);
  assert.equal(approveRowMock.classList.contains("hidden"), false);

  // Iframe/fallback mode reclaims space by hiding Details to fill & Approve & Fill while keeping Copy-Ready Answers on top
  const shotKeepMock = { classList: mkClassList() };
  assert.equal(
    syncPostScanView({
      scanCardEl: scanCardMock,
      introHeadEl: introMock,
      flowStepsEl: stepsMock,
      screenshotWrapEl: shotKeepMock,
      draftActionRowEl: draftRowMock,
      detailsHelperNoteEl: helperMock,
      missingWrapEl: missingMock,
      approveRowEl: approveRowMock,
      fieldsCount: 0,
      hasScreenshotResults: true
    }),
    true
  );
  assert.equal(scanCardMock.classList.contains("is-post-scan"), true);
  assert.equal(scanCardMock.classList.contains("has-screenshot-results"), true);
  assert.equal(scanCardMock.classList.contains("is-iframe-fallback"), true);
  assert.equal(introMock.classList.contains("hidden"), true);
  assert.equal(stepsMock.classList.contains("hidden"), true);
  assert.equal(draftRowMock.classList.contains("hidden"), true);
  assert.equal(helperMock.classList.contains("hidden"), true);
  assert.equal(missingMock.classList.contains("hidden"), true);
  assert.equal(approveRowMock.classList.contains("hidden"), true);
  assert.equal(shotKeepMock.classList.contains("hidden"), false);

  const mergedBatch = mergeScreenshotQuestions(
    [
      { label: "Full Name *", draft: "Teja" },
      { label: "College", draft: "IIIT" }
    ],
    [
      { label: "Full Name", draft: "Tejo Vardhan" },
      { label: "Why this role?", draft: "Ship fast AI tools." }
    ]
  );
  assert.equal(mergedBatch.updatedCount, 1);
  assert.equal(mergedBatch.addedCount, 1);
  assert.deepEqual(
    mergedBatch.questions.map((q) => ({ label: q.label, draft: q.draft })),
    [
      { label: "Full Name", draft: "Tejo Vardhan" },
      { label: "Why this role?", draft: "Ship fast AI tools." },
      { label: "College", draft: "IIIT" }
    ]
  );
  assert.equal(shouldAutoCaptureFallback({ scannedCount: 0, iframeCount: 1, scanFailed: false }), true);
  assert.equal(shouldAutoCaptureFallback({ scannedCount: 0, iframeCount: 0, scanFailed: true }), true);
  assert.equal(shouldAutoCaptureFallback({ scannedCount: 3, iframeCount: 0, scanFailed: false }), false);
  assert.equal(shouldAutoCaptureFallback({ scannedCount: 0, iframeCount: 0, scanFailed: true, isInternalPage: true }), false);
  assert.equal(
    buildScreenshotCopyAllText([
      { label: "Full Name", draft: "Teja" },
      { label: "Why this role?", draft: "Build clean tools." }
    ]),
    "Full Name: Teja\n\nWhy this role?: Build clean tools."
  );
  assert.match(html, /id="copyAllScreenshotBtn"[\s\S]*Copy All/);
  assert.match(html, /No profile yet/);
  assert.equal(formatProfileBadge(0), "No profile yet");
  assert.equal(formatProfileBadge(5), "Profile ready · 5");
  assert.match(html, /Scan This Form/);
  assert.doesNotMatch(html, /Capture This View|captureFallbackBtn|blockedFallbackCard/);
  assert.match(html, /How should PaniDone answer\? \(optional\)/);
  assert.doesNotMatch(html, /class="field-help"/);
  assert.match(html, /Language, length, or code — e\.g\. 2-3 lines, Telugu, Python code, formal job form/);
  assert.match(html, /In 2-3 lines/);
  assert.match(html, /Give in Telugu/);
  assert.match(html, /Step by step explain/);
  assert.match(html, /Plain English/);
  assert.doesNotMatch(html, /data-preset="(?:2-3 lines|Simple Telugu|Explain in Telugu|Python code|Job form)"/);
  assert.match(html, /Professional/);
  assert.match(html, /Scan This Form first/);
  assert.match(html, /Confirm Extracted Info Before Saving/);
  assert.match(html, /Details to fill/);
  assert.doesNotMatch(html, /Write Missing Answers|Draft Blank Questions|Fill Empty Boxes/);
  assert.match(
    html,
    /Add what's left for this form and click Save to store it in your Profile\./
  );
  assert.doesNotMatch(html, /Save to profile|saveCheckedProfileBtn/);

  // Missing-field rows show "Not in Profile" + single Save button without Fill / Save to profile checkbox
  assert.equal(NOT_IN_PROFILE_LABEL, "Not in Profile");
  const popupJsSrc = fs.readFileSync(path.join(extDir, "popup.js"), "utf8");
  assert.match(popupJsSrc, /markerTag\.textContent\s*=\s*NOT_IN_PROFILE_LABEL/);
  assert.match(popupJsSrc, /missingSaveBtn\.textContent\s*=\s*"Save"/);
  assert.match(popupJsSrc, /rowActions\.append\(markerTag,\s*missingSaveBtn\)/);
  assert.doesNotMatch(popupJsSrc, /missingFillBtn|saveToProfileIds|Save to profile/);

  const savedDirectRow = commitDirectMissingRowSave({
    fieldId: "pd_state",
    label: "state",
    inputValue: "Telangana",
    currentEntries: [{ label: "Name", value: "Teja", enabled: true }],
    previewItems: [],
    pendingMissingIds: ["pd_state", "pd_zip"]
  });
  assert.equal(savedDirectRow.ok, true);
  assert.equal(savedDirectRow.entry.label, "state");
  assert.equal(savedDirectRow.entry.value, "Telangana");
  assert.deepEqual(savedDirectRow.pendingMissingIds, ["pd_zip"]);
  assert.equal(savedDirectRow.previewItems[0].id, "pd_state");
  assert.equal(savedDirectRow.previewItems[0].value, "Telangana");
  assert.equal(savedDirectRow.previewItems[0].trust, "verified");

  const reusedDirectPlan = buildLocalPreviewPlan({
    fields: [{ id: "pd_state2", tag: "input", type: "text", label: "State" }],
    vaultEntries: savedDirectRow.entries,
    profileVault: vaultEntriesToText(savedDirectRow.entries)
  });
  assert.equal(reusedDirectPlan.filled[0].value, "Telangana");

  const blockedDirectSensitive = commitDirectMissingRowSave({
    fieldId: "pd_aadhaar",
    label: "Aadhaar Number",
    inputValue: "1234-5678-9012",
    currentEntries: savedDirectRow.entries,
    previewItems: savedDirectRow.previewItems,
    pendingMissingIds: savedDirectRow.pendingMissingIds
  });
  assert.equal(blockedDirectSensitive.ok, false);
  assert.equal(blockedDirectSensitive.blocked, true);
  assert.equal(blockedDirectSensitive.warning, CALM_SENSITIVE_NOTICE);
  const blockedDirectPwd = commitDirectMissingRowSave({
    fieldId: "pd_pwd",
    label: "Password",
    inputValue: "mySecret123",
    currentEntries: savedDirectRow.entries,
    previewItems: savedDirectRow.previewItems,
    pendingMissingIds: savedDirectRow.pendingMissingIds
  });
  assert.equal(blockedDirectPwd.ok, false);
  assert.equal(blockedDirectPwd.blocked, true);
  assert.equal(blockedDirectPwd.warning, PASSWORD_WARNING_NOTICE);

  // One-time onboarding gate: shows ONLY on very first open after install,
  // stays hidden on subsequent normal opens (whether closed or "Skip for now" clicked),
  // and Setup Guide opens manually without re-enabling auto-popup on future opens.
  const storeData = {};
  const mockLocalArea = {
    async get(keys) {
      const out = {};
      for (const k of Array.isArray(keys) ? keys : [keys]) {
        if (k in storeData) out[k] = storeData[k];
      }
      return out;
    },
    async set(obj) {
      Object.assign(storeData, obj);
    }
  };

  const firstOpen = await openFirstTimeOnboardingOnHydrate(storeData, mockLocalArea);
  assert.equal(firstOpen.showOnboarding, true);
  assert.equal(storeData.pd_onboarding_seen, true);

  // Second open even without clicking "Skip for now" skips auto-onboarding
  const secondOpen = await openFirstTimeOnboardingOnHydrate(storeData, mockLocalArea);
  assert.equal(secondOpen.showOnboarding, false);

  // Clicking "Skip for now" persists completion so future opens stay in normal Fill Form view
  await markOnboardingCompleted(mockLocalArea);
  assert.equal(storeData.onboardingCompleted, true);
  assert.equal(storeData.onboardingDismissed, true);
  const afterSkipOpen = await openFirstTimeOnboardingOnHydrate(storeData, mockLocalArea);
  assert.equal(afterSkipOpen.showOnboarding, false);

  // Manual Setup Guide shows onboarding only while explicitly opened, without clearing stored flags
  assert.equal(
    shouldShowFirstTimeOnboarding({
      seen: storeData.pd_onboarding_seen,
      completed: storeData.onboardingCompleted,
      dismissed: storeData.onboardingDismissed,
      manualOpen: true
    }),
    true
  );
  assert.equal(
    shouldShowFirstTimeOnboarding({
      seen: storeData.pd_onboarding_seen,
      completed: storeData.onboardingCompleted,
      dismissed: storeData.onboardingDismissed,
      manualOpen: false
    }),
    false
  );

  // Fallback storage works safely if chrome.storage.local is unavailable
  const fallbackLocal = getLocalOnboardingStorageArea(undefined);
  await markOnboardingCompleted(fallbackLocal);
  const fallbackRead = await fallbackLocal.get(["pd_onboarding_seen", "onboardingCompleted"]);
  assert.equal(fallbackRead.pd_onboarding_seen, true);
  assert.equal(fallbackRead.onboardingCompleted, true);
  assert.match(
    html,
    /Drafts answers with Gemini for empty boxes on this form \(review before filling\)\./
  );
  assert.match(
    html,
    /id="previewBtn"[\s\S]*Missing info appears here—type it once, and approved details stay saved in your profile &amp; doc for next time\.[\s\S]*id="approveFillBtn"/
  );
  assert.match(html, /Approve &amp; Fill/);
  assert.match(html, /Undo/);
  assert.match(html, /Clear current scan, highlights, and drafts \(keeps your saved profile\)/);
  assert.match(html, /Undo applied form &amp; text changes back to Amber preview/);
  assert.match(html, /id="settingsPasteCloseBtn"[\s\S]*aria-label="Close Paste Text"/);
  assert.match(html, /id="settingsPasteCancelBtn"[\s\S]*Cancel/);

  // Close / Cancel collapses Paste Text card cleanly, clears temporary error state, and returns focus
  const pasteClasses = new Set();
  let triggerFocused = false;
  let triggerExpanded = "true";
  const mockWrap = {
    classList: {
      add(c) { pasteClasses.add(c); },
      contains(c) { return pasteClasses.has(c); }
    }
  };
  const mockStatus = { textContent: "Extraction error.", className: "status-line err" };
  const mockTrigger = {
    setAttribute(_k, v) { triggerExpanded = v; },
    focus() { triggerFocused = true; }
  };
  closePasteTextBox({
    wrapEl: mockWrap,
    statusEl: mockStatus,
    triggerBtn: mockTrigger,
    shouldFocusTrigger: true
  });
  assert.equal(pasteClasses.has("hidden"), true);
  assert.equal(mockStatus.textContent, "");
  assert.equal(mockStatus.className, "status-line");
  assert.equal(triggerExpanded, "false");
  assert.equal(triggerFocused, true);

  // Missing-key banner renders exact wording + setup navigation callback
  let jumpedToSetup = false;
  let appendedButton = null;
  const origDoc = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      const listeners = {};
      return {
        tagName: tag.toUpperCase(),
        type: "",
        className: "",
        textContent: "",
        addEventListener(evt, fn) { listeners[evt] = fn; },
        click() { listeners.click?.(); }
      };
    }
  };
  try {
    const mockScanStatusEl = {
      textContent: "",
      className: "",
      appendChild(node) { appendedButton = node; }
    };
    renderMissingKeyBanner(mockScanStatusEl, () => {
      jumpedToSetup = true;
    });
    assert.match(
      mockScanStatusEl.textContent,
      /Your Gemini API key was not inserted yet\. Open My Profile & Setup -> Connect Gemini AI, paste your key, click Save Config, and try again\./
    );
    assert.equal(mockScanStatusEl.className, "status-line err");
    assert.match(appendedButton?.textContent || "", /Open My Profile & Setup/);
    appendedButton?.click();
    assert.equal(jumpedToSetup, true);
  } finally {
    globalThis.document = origDoc;
  }
  assert.doesNotMatch(html, /Fill &amp; Copy|fillCopyFallbackBtn/);

  assert.equal(normalizeProfileLabel("9th Class Marks *"), "9th Class Marks");
  const safePartition = partitionSafeProfileSaves([
    { label: "9th Class Marks *", value: "228" },
    { label: "City:", value: "Hyderabad" },
    { label: "Password", value: "hunter2" },
    { label: "Aadhaar Number", value: "1234-5678-9012" },
    { label: "OTP", value: "445566" }
  ]);
  assert.equal(safePartition.safeEntries.length, 2);
  assert.equal(safePartition.blockedCount, 3);
  assert.equal(safePartition.blockedPasswordCount, 1);
  assert.equal(
    getSensitiveWarning("Password hunter2"),
    "Be careful with your passwords—don't save them here. Enter passwords yourself."
  );
  assert.equal(getSensitiveWarning("Aadhaar Number 1234"), CALM_SENSITIVE_NOTICE);
  assert.equal(
    PASSWORD_WARNING_NOTICE,
    "Be careful with your passwords—don't save them here. Enter passwords yourself."
  );

  // Saved custom detail auto-matches on future scans even if field label varies slightly
  const reusedPlan = buildLocalPreviewPlan({
    fields: [{ id: "pd_marks", tag: "input", type: "text", label: "9th Class Marks (%)" }],
    profileVault: vaultEntriesToText(safePartition.safeEntries)
  });
  assert.equal(reusedPlan.filled.length, 1);
  assert.equal(reusedPlan.filled[0].value, "228");

  assert.deepEqual(
    computePendingMissingIds(
      [
        { id: "pd_0", label: "Name" },
        { id: "pd_1", label: "9th Class Marks" }
      ],
      [{ id: "pd_0", value: "Teja" }],
      [{ id: "pd_1", label: "9th Class Marks" }]
    ),
    ["pd_1"]
  );

  assert.equal(canDraftBlankQuestions({ scannedFields: [], previewItems: [] }), false);
  assert.equal(
    canDraftBlankQuestions({
      scannedFields: [{ id: "pd_0", label: "Name" }],
      previewItems: [{ id: "pd_0", value: "Teja" }]
    }),
    false
  );
  assert.equal(
    canDraftBlankQuestions({
      scannedFields: [
        { id: "pd_0", label: "Name" },
        { id: "pd_1", label: "Why this role?" }
      ],
      previewItems: [{ id: "pd_0", value: "Teja" }]
    }),
    true
  );

  assert.equal(applyInstructionPreset("", "In 2-3 lines"), "In 2-3 lines");
  assert.equal(
    applyInstructionPreset("In 2-3 lines", "Step by step explain"),
    "In 2-3 lines; Step by step explain"
  );
  assert.equal(
    applyInstructionPreset("In 2-3 lines; Step by step explain", "In 2-3 lines"),
    "Step by step explain"
  );
  assert.match(html, /Skip for now/);
  assert.match(html, /Connect Gemini AI/);
  assert.match(html, /Save Your Info/);
  assert.match(html, /Saved Info/);
  assert.match(html, /What details should I remember for forms\?/);
  assert.match(html, /Upload Resume \/ Doc/);
  assert.match(html, /\+ Add Info/);
  assert.match(html, /Clear My Info/);
  assert.match(html, /How to get a Gemini API key/);
  assert.match(html, /aistudio\.google\.com/);
  assert.match(html, /Get API key/);
  assert.match(html, /Create API key/);
  assert.doesNotMatch(html, /Gemini Model|modelSelect|Optional Proxy URL|proxyUrlInput|Model \/ Advanced/);
  assert.match(html, /Your key stays safely inside your browser and is never sent to websites\./);
  assert.match(html, /Test Connection/);

  // Automatic fallback triggers only on zero fillable fields, blocked scan, or un-dismissed iframe
  assert.equal(shouldOfferScreenshotFallback({ fieldsCount: 4, iframeCount: 0, scanFailed: false }), false);
  assert.equal(shouldOfferScreenshotFallback({ fieldsCount: 0, iframeCount: 0, scanFailed: false }), true);
  assert.equal(shouldOfferScreenshotFallback({ fieldsCount: 0, iframeCount: 1, scanFailed: false }), true);
  assert.equal(shouldOfferScreenshotFallback({ fieldsCount: 2, iframeCount: 0, scanFailed: true }), true);
  assert.equal(shouldOfferScreenshotFallback({ fieldsCount: 0, iframeCount: 1, scanFailed: false, dismissed: true }), false);
});

test("prompts.js, matcher.js, and background.js support safe document import and custom fields", async () => {
  assert.match(DOCUMENT_IMPORT_PROMPT, /NEVER extract/i);

  const textDocBody = buildGeminiDocumentImportBody({ textContent: "Name: Teja\nAge: 20\nSkills: Python, React" });
  assert.equal(textDocBody.contents[0].parts[0].text, "Name: Teja\nAge: 20\nSkills: Python, React");

  const pdfDocBody = buildGeminiDocumentImportBody({ fileBase64: "JVBERi0xLjQ=", mimeType: "application/pdf" });
  assert.equal(pdfDocBody.contents[0].parts[0].inline_data.mime_type, "application/pdf");

  const parsedDoc = parseDocumentImportResponse(
    JSON.stringify({
      entries: [
        { label: "Name", value: "Teja" },
        { label: "Age", value: "20" },
        { label: "Aadhaar Number", value: "1234-5678-9012" }
      ],
      summary: "Extracted 3 entries."
    })
  );
  assert.equal(parsedDoc.entries.length, 3);

  // Offline plain-text resume extraction handles natural Age/Phone/Email & filters sensitive values
  const localDocRes = await extractProfileFromDocument({
    textContent: "Teja Kanth\n20 years old\nPhone: +91 9876543210\nEmail: teja@example.com\nOTP: 123456\nAadhaar: 1234-5678-9012"
  });
  assert.equal(localDocRes.ok, true);
  assert.equal(localDocRes.entries.some((e) => e.label === "Name" && e.value === "Teja Kanth"), true);
  assert.equal(localDocRes.entries.some((e) => e.label === "Age" && e.value === "20"), true);
  assert.equal(localDocRes.entries.some((e) => e.label === "Phone" && /9876543210/.test(e.value)), true);
  assert.equal(localDocRes.entries.some((e) => e.label === "Email" && e.value === "teja@example.com"), true);
  assert.equal(localDocRes.entries.some((e) => /aadhaar|otp/i.test(e.label)), false);

  // Gemini BYOK document import strips sensitive fields and redacts leaked keys on error
  const geminiDocRes = await extractProfileFromDocument(
    {
      fileBase64: "JVBERi0xLjQ=",
      mimeType: "application/pdf",
      apiKey: "AIzaDummyDocKey1234567890"
    },
    async () => ({
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      entries: [
                        { label: "Name", value: "Teja" },
                        { label: "Age", value: "20" },
                        { label: "Password", value: "secret123" }
                      ],
                      summary: "Extracted safe fields."
                    })
                  }
                ]
              }
            }
          ]
        });
      }
    })
  );
  assert.equal(geminiDocRes.ok, true);
  assert.deepEqual(geminiDocRes.entries, [
    { label: "Name", value: "Teja", sourceLang: "en", detectedLang: "en" },
    { label: "Age", value: "20", sourceLang: "en", detectedLang: "en" }
  ]);

  const docFailRedacted = await extractProfileFromDocument(
    {
      fileBase64: "JVBERi0xLjQ=",
      mimeType: "application/pdf",
      apiKey: "AIzaDummyDocSecret9999",
      maxRetries: 0,
      retryDelayMs: 0
    },
    async () => ({
      ok: false,
      status: 401,
      async text() {
        return JSON.stringify({ error: { message: "Invalid AIzaDummyDocSecret9999" } });
      }
    })
  );
  assert.equal(docFailRedacted.ok, false);
  assert.doesNotMatch(docFailRedacted.error, /AIzaDummyDocSecret9999/);

  // Custom field matching (Age -> 20) in local preview plan
  const customPlan = buildLocalPreviewPlan({
    fields: [{ id: "pd_0", tag: "input", type: "text", label: "Age", placeholder: "" }],
    profileVault: "Name: Teja\nAge: 20"
  });
  assert.equal(customPlan.filled.length, 1);
  assert.equal(customPlan.filled[0].value, "20");
  assert.equal(customPlan.filled[0].trust, "verified");
});

test("language-preserving memory keeps user script at rest and matches multilingual aliases cleanly", async () => {
  assert.equal(detectTextLanguage("తేజవర్ధన్"), "te");
  assert.equal(detectTextLanguage("Naa peru Teja Hyderabad lo untanu"), "tenglish");
  assert.equal(detectTextLanguage("मेरा नाम तेजा है"), "hi");
  assert.equal(detectTextLanguage("Mera naam Teja hai"), "hinglish");
  assert.equal(detectTextLanguage("Teja Vardhan"), "en");

  // 1. Resume ingestion preserves exact Telugu/Tenglish/Hindi text with sourceLang/detectedLang tags
  const multiImport = parseDocumentImportResponse(
    JSON.stringify({
      entries: [
        { label: "పేరు", value: "తేజవర్ధన్" },
        { label: "City", value: "హైదరాబాద్" },
        { label: "Headline", value: "Naa peru Teja AI builder" },
        { label: "शहर", value: "पुणे" }
      ],
      summary: "Extracted multilingual profile."
    })
  );
  assert.equal(multiImport.entries[0].value, "తేజవర్ధన్");
  assert.equal(multiImport.entries[0].sourceLang, "te");
  assert.equal(multiImport.entries[0].detectedLang, "te");
  assert.equal(multiImport.entries[1].sourceLang, "te");
  assert.equal(multiImport.entries[2].sourceLang, "tenglish");
  assert.equal(multiImport.entries[3].sourceLang, "hi");

  // 2. Partitioning & inline Fill -> Save preserve original language tags without rewriting values
  const partitioned = partitionSafeProfileSaves([
    { label: "పేరు *", value: "తేజవర్ధన్" },
    { label: "Notes *", value: "Naa peru Teja Hyderabad lo untanu" },
    { label: "Password", value: "secret123" }
  ]);
  assert.equal(partitioned.blockedCount, 1);
  assert.equal(partitioned.safeEntries.length, 2);
  assert.equal(partitioned.safeEntries[0].value, "తేజవర్ధన్");
  assert.equal(partitioned.safeEntries[0].sourceLang, "te");
  assert.equal(partitioned.safeEntries[1].detectedLang, "tenglish");

  const inlineTeSave = saveInlineDetailToMemory({
    label: "నగరం / City *",
    value: "హైదరాబాద్",
    currentEntries: []
  });
  assert.equal(inlineTeSave.ok, true);
  assert.equal(inlineTeSave.entry.value, "హైదరాబాద్");
  assert.equal(inlineTeSave.entry.sourceLang, "te");
  assert.equal(inlineTeSave.entry.detectedLang, "te");

  // 3. Multilingual alias lookup works across scripts without mutating saved Vault facts
  assert.equal(resolveCanonicalFieldKey("పేరు"), "name");
  assert.equal(resolveCanonicalFieldKey("శహర్ / City"), "location");
  assert.equal(resolveCanonicalFieldKey("शहर"), "location");
  assert.equal(resolveCanonicalFieldKey("నైపుణ్యాలు"), "skills");
  assert.equal(resolveCanonicalFieldKey("కంపెనీ పేరు"), "company");

  const savedMultiVault = [
    { label: "పేరు", value: "తేజవర్ధన్", enabled: true, sourceLang: "te", detectedLang: "te" },
    { label: "City", value: "హైదరాబాద్", enabled: true, sourceLang: "te", detectedLang: "te" },
    { label: "Projects", value: "PaniDone, FlowClarify", enabled: true, sourceLang: "en", detectedLang: "en" }
  ];
  const memory = buildResumeMemory(savedMultiVault);
  assert.equal(memory.verifiedBackground.name, "తేజవర్ధన్");
  assert.equal(memory.verifiedBackground.location, "హైదరాబాద్");
  assert.equal(memory.fieldLanguages.name, "te");
  assert.equal(memory.fieldLanguages.location, "te");

  // Saved Telugu name & city match English form fields without unwanted translation drift
  const crossScriptPlan = buildLocalPreviewPlan({
    fields: [
      { id: "pd_name", tag: "input", type: "text", label: "Full Name" },
      { id: "pd_city", tag: "input", type: "text", label: "City / నగరం" },
      { id: "pd_company_name", tag: "input", type: "text", label: "Company Name" }
    ],
    vaultEntries: savedMultiVault,
    profileVault: vaultEntriesToText(savedMultiVault)
  });
  assert.equal(crossScriptPlan.filled.length, 2);
  assert.equal(crossScriptPlan.filled[0].value, "తేజవర్ధన్");
  assert.equal(crossScriptPlan.filled[0].sourceLang, "te");
  assert.equal(crossScriptPlan.filled[1].value, "హైదరాబాద్");
  assert.equal(crossScriptPlan.filled[1].detectedLang, "te");
  assert.equal(crossScriptPlan.missing[0].id, "pd_company_name");

  // 4. General concept Qs can respond in requested Telugu while personal fields keep exact saved text & grounding
  let langFillPayload = null;
  const multiGeminiPlan = await planFillWithGemini(
    {
      fields: [
        { id: "pd_name", tag: "input", type: "text", label: "Full Name" },
        { id: "pd_city", tag: "input", type: "text", label: "నగరం / City" },
        { id: "pd_auth", tag: "input", type: "text", label: "Work Authorization" },
        { id: "pd_llm", tag: "textarea", type: "textarea", label: "What is LLM? (Give in Telugu)" }
      ],
      vaultEntries: savedMultiVault,
      gapInstruction: "Give in Telugu",
      apiKey: "AIzaDummyLangKey1234567890"
    },
    async (_url, init) => {
      langFillPayload = JSON.parse(JSON.parse(init.body).contents[0].parts[0].text);
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        filled: [
                          { id: "pd_auth", value: "Eligible to work without sponsorship", confidence: 0.9, needs_review: true },
                          { id: "pd_llm", value: "LLM అంటే పెద్ద టెక్స్ట్ డేటాపై శిక్షణ పొందిన AI మోడల్.", confidence: 0.92, needs_review: true }
                        ],
                        missing: [],
                        summary: "Answered general question in Telugu while preserving personal Vault facts."
                      })
                    }
                  ]
                }
              }
            ]
          });
        }
      };
    }
  );
  assert.equal(langFillPayload.resume_memory.field_languages.name, "te");
  assert.equal(langFillPayload.resume_memory.dominant_source_lang, "te");
  assert.equal(multiGeminiPlan.plan.filled.find((f) => f.id === "pd_name")?.value, "తేజవర్ధన్");
  assert.equal(multiGeminiPlan.plan.filled.find((f) => f.id === "pd_city")?.value, "హైదరాబాద్");
  assert.equal(multiGeminiPlan.plan.filled.some((f) => f.id === "pd_auth"), false);
  assert.equal(multiGeminiPlan.plan.missing.find((m) => m.id === "pd_auth")?.reason, NOT_IN_RESUME_MARKER);
  assert.match(multiGeminiPlan.plan.filled.find((f) => f.id === "pd_llm")?.value || "", /[\u0C00-\u0C7F]/);
  assert.equal(multiGeminiPlan.plan.filled.find((f) => f.id === "pd_llm")?.detectedLang, "te");
});

test("Not in Profile relabeling and strict no-guessing guard for missing personal/select fields", async () => {
  assert.equal(NOT_IN_RESUME_MARKER, "Not in Profile");

  const legacyMarkerRe = new RegExp("\\bnot in " + "resum" + "e\\b", "i");
  for (const dir of [extDir, __dirname]) {
    for (const file of fs.readdirSync(dir)) {
      if (!/\.(js|mjs|html|css)$/i.test(file)) continue;
      const content = fs.readFileSync(path.join(dir, file), "utf8");
      assert.equal(
        legacyMarkerRe.test(content),
        false,
        `Expected legacy marker to be replaced with Not in Profile in ${file}`
      );
    }
  }

  const minimalVault = [
    { label: "Name", value: "Teja", enabled: true },
    { label: "City", value: "Hyderabad", enabled: true }
  ];

  const strictPlan = await planFillWithGemini(
    {
      fields: [
        { id: "pd_state", tag: "select", type: "select-one", label: "State", options: [{ value: "CA", text: "CA" }, { value: "TX", text: "TX" }] },
        { id: "pd_zip", tag: "input", type: "text", label: "Zip Code" },
        { id: "pd_linkedin", tag: "input", type: "url", label: "LinkedIn Profile" },
        { id: "pd_salary", tag: "input", type: "text", label: "Expected CTC" },
        { id: "pd_notice", tag: "input", type: "text", label: "Notice Period" },
        { id: "pd_father", tag: "input", type: "text", label: "Father's Name" },
        { id: "pd_auth", tag: "input", type: "text", label: "Work Authorization" },
        { id: "pd_api", tag: "textarea", type: "textarea", label: "What is REST API?" }
      ],
      vaultEntries: minimalVault,
      apiKey: "AIzaDummyStrictKey12345678"
    },
    async () => ({
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      filled: [
                        { id: "pd_state", value: "CA", confidence: 0.9, needs_review: true },
                        { id: "pd_zip", value: "500081", confidence: 0.85, needs_review: true },
                        { id: "pd_linkedin", value: "https://linkedin.com/in/teja", confidence: 0.8, needs_review: true },
                        { id: "pd_salary", value: "Negotiable", confidence: 0.85, needs_review: true },
                        { id: "pd_notice", value: "30 days", confidence: 0.85, needs_review: true },
                        { id: "pd_father", value: "Teja", confidence: 0.8, needs_review: true },
                        { id: "pd_auth", value: "Eligible to work without sponsorship", confidence: 0.9, needs_review: true },
                        { id: "pd_api", value: "REST API uses standard HTTP methods to exchange data cleanly.", confidence: 0.92, needs_review: true }
                      ],
                      missing: [],
                      summary: "Drafted."
                    })
                  }
                ]
              }
            }
          ]
        });
      }
    })
  );

  for (const blockedId of ["pd_state", "pd_zip", "pd_linkedin", "pd_salary", "pd_notice", "pd_father", "pd_auth"]) {
    assert.equal(
      strictPlan.plan.filled.some((f) => f.id === blockedId),
      false,
      `Must not guess missing personal field ${blockedId}`
    );
    assert.equal(
      strictPlan.plan.missing.find((m) => m.id === blockedId)?.reason,
      "Not in Profile"
    );
  }
  assert.match(strictPlan.plan.filled.find((f) => f.id === "pd_api")?.value || "", /HTTP/i);
});
