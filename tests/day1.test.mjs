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
  parseVaultFacts,
  buildLocalPreviewPlan
} from "../panidone-extension/matcher.js";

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

test("repo stays lean without ADR.md or PANIDONE_SPEC.md", () => {
  assert.equal(fs.existsSync(path.join(repoRoot, "ADR.md")), false);
  assert.equal(fs.existsSync(path.join(repoRoot, "PANIDONE_SPEC.md")), false);
  assert.equal(fs.existsSync(path.join(repoRoot, "README.md")), true);
  assert.equal(fs.existsSync(path.join(repoRoot, ".gitignore")), true);
  assert.equal(fs.existsSync(path.join(repoRoot, ".env.example")), true);
});

test("manifest.json follows Manifest V3 contract and icons exist as valid PNGs", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(extDir, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, "PaniDone");
  assert.deepEqual(manifest.permissions, ["activeTab", "storage", "scripting"]);
  assert.deepEqual(manifest.host_permissions, ["https://api.sarvam.ai/*"]);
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
      profileVault: "My name is Surya.",
      userInstruction: "Fill my name"
    })
  );
  assert.equal(payload.fields[0].id, "pd_0");
  assert.equal(payload.profile_vault, "My name is Surya.");

  const parsed = parseMappingResponse(
    '```json\n{"filled":[{"id":"pd_0","value":"Surya","confidence":1.7},{"id":"pd_0","value":"Duplicate","confidence":0.5}],"missing":[{"id":"pd_0","label":"Ignored"},{"id":"pd_1","label":"Reason"}],"voice_summary":"Ready to fill 1 field."}\n```'
  );
  assert.equal(parsed.filled.length, 1);
  assert.equal(parsed.filled[0].value, "Surya");
  assert.equal(parsed.filled[0].confidence, 1);
  assert.equal(parsed.missing.length, 1);
  assert.equal(parsed.missing[0].id, "pd_1");

  assert.throws(() => parseMappingResponse(""), /Empty mapping response/);
  assert.throws(() => parseMappingResponse("[]"), /JSON object/);
  assert.throws(() => parseMappingResponse('{"filled":"bad","missing":[]}'), /"filled" and "missing" arrays/);
});

test("matcher.js extracts Vault facts, handles gap overrides, and skips sensitive hints", () => {
  const vault = `
My name is Surya. I am from Hyderabad, Telangana.
Email: surya.student@example.com | Phone: 9876543210
Education: B.Tech 3rd Year CSE, JNTU Hyderabad.
Date of Birth: 14 August 2004.
  `;

  const facts = parseVaultFacts(vault);
  assert.equal(facts.name, "Surya");
  assert.equal(facts.email, "surya.student@example.com");
  assert.equal(facts.phone, "9876543210");
  assert.equal(facts.location, "Hyderabad, Telangana");

  const plan = buildLocalPreviewPlan({
    fields: [
      { id: "pd_0", tag: "input", type: "text", label: "Full Name", placeholder: "" },
      { id: "pd_1", tag: "input", type: "email", label: "Email", placeholder: "" },
      { id: "pd_2", tag: "textarea", type: "textarea", label: "Reason for Leave", placeholder: "" },
      { id: "pd_3", tag: "input", type: "text", label: "Aadhaar Number", placeholder: "" }
    ],
    profileVault: vault,
    gapInstruction: "Reason for Leave: Attending Sarvam hackathon"
  });

  assert.equal(plan.filled.length, 3);
  assert.equal(plan.missing.length, 0);
  assert.deepEqual(
    plan.filled.map((item) => ({ id: item.id, value: item.value })),
    [
      { id: "pd_0", value: "Surya" },
      { id: "pd_1", value: "surya.student@example.com" },
      { id: "pd_2", value: "Attending Sarvam hackathon" }
    ]
  );
});

test("content.js resolves labels, filters sensitive fields, handles select/contenteditable, and supports preview/apply/undo", () => {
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

  // Sensitive / excluded inputs
  const passwordInput = makeMockElement({ id: "pass", type: "password", placeholder: "Password" });
  const otpInput = makeMockElement({ id: "otp_code", type: "text", autocomplete: "one-time-code", placeholder: "OTP" });
  const aadhaarInput = makeMockElement({ id: "aadhaar_no", type: "text", placeholder: "Aadhaar Number" });
  const panInput = makeMockElement({ id: "pan_no", type: "text", placeholder: "PAN Card" });
  const cvvInput = makeMockElement({ id: "card_cvv", type: "text", placeholder: "CVV" });
  const checkboxInput = makeMockElement({ id: "agree", type: "checkbox" });
  const hiddenInput = makeMockElement({ id: "csrf", type: "hidden" });
  const disabledInput = makeMockElement({ id: "locked", type: "text", disabled: true });
  const invisibleInput = makeMockElement({ id: "ghost", type: "text", visible: false });

  const labels = {
    'label[for="full_name"]': { innerText: "Full Name" }
  };
  const byId = {
    lbl_email: { innerText: "Student Email" }
  };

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
        cvvInput,
        checkboxInput,
        hiddenInput,
        disabledInput,
        invisibleInput
      ];
    },
    getElementById(id) {
      return byId[id] || null;
    }
  };

  const fields = contentHelpers.scanFields(mockDocument);
  assert.equal(fields.length, 5);
  assert.deepEqual(
    fields.map((f) => ({ id: f.id, label: f.label, tag: f.tag })),
    [
      { id: "pd_0", label: "Full Name", tag: "input" },
      { id: "pd_1", label: "Student Email", tag: "input" },
      { id: "pd_2", label: "City / Town", tag: "input" },
      { id: "pd_3", label: "Branch", tag: "select" },
      { id: "pd_4", label: "Bio Summary", tag: "contenteditable" }
    ]
  );

  const previewCount = contentHelpers.previewPlan([
    { id: "pd_0", value: "Surya" },
    { id: "pd_3", value: "Computer Science" },
    { id: "pd_4", value: "B.Tech student" }
  ]);
  assert.equal(previewCount, 3);
  assert.equal(nameInput.style.outline, "2px solid #f59e0b");
  assert.equal(nameInput.getAttribute("data-panidone-status"), "preview");

  const appliedCount = contentHelpers.applyPendingPlan([
    { id: "pd_0", value: "Surya K." },
    { id: "pd_3", value: "Computer Science" },
    { id: "pd_4", value: "B.Tech CSE student" }
  ]);
  assert.equal(appliedCount, 3);
  assert.equal(nameInput.value, "Surya K.");
  assert.equal(branchSelect.value, "cse");
  assert.equal(bioEditable.textContent, "B.Tech CSE student");
  assert.deepEqual(nameInput.events, ["input", "change", "blur"]);
  assert.equal(nameInput.style.outline, "2px solid #10b981");
  assert.equal(nameInput.getAttribute("data-panidone-status"), "applied");

  const undoneCount = contentHelpers.undoLastApply();
  assert.equal(undoneCount, 3);
  assert.equal(nameInput.value, "Old Name");
  assert.equal(branchSelect.value, "");
  assert.equal(bioEditable.textContent, "");
  assert.equal(nameInput.style.outline, "2px solid #f59e0b");
  assert.equal(nameInput.getAttribute("data-panidone-status"), "preview");

  contentHelpers.clearHighlights();
  assert.equal(nameInput.style.outline, "");
  assert.equal(nameInput.getAttribute("data-panidone-status"), null);
});

test("popup.html contains My Profile Vault, missing fields summary, preview-approve/undo, and BYOK/proxy settings", () => {
  const html = fs.readFileSync(path.join(extDir, "popup.html"), "utf8");
  assert.match(html, /My Profile Vault/);
  assert.match(html, /Do not enter passwords, OTPs, bank PINs, or Aadhaar\/govt ID numbers\./);
  assert.match(html, /Save Vault/);
  assert.match(html, /Clear Vault/);
  assert.match(html, /Scan Page/);
  assert.match(html, /Preview Matches/);
  assert.match(html, /Missing fields/);
  assert.match(html, /Approve &amp; Fill/);
  assert.match(html, /Undo Fill/);
  assert.match(html, /BYOK &amp; Proxy Config/);
});
