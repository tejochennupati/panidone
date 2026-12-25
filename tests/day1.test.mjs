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
  autocomplete = "",
  disabled = false,
  readOnly = false,
  visible = true,
  parentLabelText = "",
  options = []
} = {}) {
  const events = [];
  const attrs = new Map();
  if (ariaLabel) attrs.set("aria-label", ariaLabel);
  if (autocomplete) attrs.set("autocomplete", autocomplete);

  return {
    tagName,
    type,
    id,
    name,
    placeholder,
    disabled,
    readOnly,
    hidden: false,
    offsetParent: visible ? {} : null,
    value: "",
    options,
    style: { outline: "" },
    events,
    getAttribute(key) {
      return attrs.has(key) ? attrs.get(key) : null;
    },
    closest(selector) {
      if (selector === "label" && parentLabelText) {
        return { innerText: parentLabelText };
      }
      return null;
    },
    dispatchEvent(evt) {
      events.push(evt.type);
      return true;
    }
  };
}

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

test("prompts.js builds payload and parses strict JSON with or without markdown fences", () => {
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
  assert.equal(payload.user_instruction, "Fill my name");

  const parsed = parseMappingResponse(
    '```json\n{"filled":[{"id":"pd_0","value":"Surya","confidence":0.98}],"missing":[],"voice_summary":"Ready to fill 1 field."}\n```'
  );
  assert.equal(parsed.filled.length, 1);
  assert.equal(parsed.filled[0].value, "Surya");
  assert.equal(parsed.voice_summary, "Ready to fill 1 field.");

  assert.throws(() => parseMappingResponse(""), /Empty mapping response/);
});

test("matcher.js extracts Vault facts and builds a preview plan with gap overrides", () => {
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
      { id: "pd_2", tag: "textarea", type: "textarea", label: "Reason for Leave", placeholder: "" }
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

test("content.js scans only visible, non-sensitive fields and safely previews/applies edited values", () => {
  const nameInput = makeMockElement({ id: "full_name", type: "text", placeholder: "Your name" });
  const emailInput = makeMockElement({ id: "email", type: "email", ariaLabel: "Student Email" });
  const notesArea = makeMockElement({ tagName: "TEXTAREA", id: "reason", parentLabelText: "Reason for Leave" });
  const passwordInput = makeMockElement({ id: "pass", type: "password", placeholder: "Password" });
  const otpInput = makeMockElement({ id: "otp_code", type: "text", autocomplete: "one-time-code", placeholder: "OTP" });
  const aadhaarInput = makeMockElement({ id: "aadhaar_no", type: "text", placeholder: "Aadhaar Number" });
  const hiddenInput = makeMockElement({ id: "csrf", type: "hidden" });
  const disabledInput = makeMockElement({ id: "locked", type: "text", disabled: true });
  const invisibleInput = makeMockElement({ id: "ghost", type: "text", visible: false });

  const labels = {
    'label[for="full_name"]': { innerText: "Full Name" }
  };

  const mockDocument = {
    querySelector(sel) {
      return labels[sel] || null;
    },
    querySelectorAll() {
      return [
        nameInput,
        emailInput,
        notesArea,
        passwordInput,
        otpInput,
        aadhaarInput,
        hiddenInput,
        disabledInput,
        invisibleInput
      ];
    },
    getElementById() {
      return null;
    }
  };

  const fields = contentHelpers.scanFields(mockDocument);
  assert.equal(fields.length, 3);
  assert.deepEqual(
    fields.map((f) => ({ id: f.id, label: f.label, tag: f.tag })),
    [
      { id: "pd_0", label: "Full Name", tag: "input" },
      { id: "pd_1", label: "Student Email", tag: "input" },
      { id: "pd_2", label: "Reason for Leave", tag: "textarea" }
    ]
  );

  const previewCount = contentHelpers.previewPlan([
    { id: "pd_0", value: "Surya" },
    { id: "pd_1", value: "surya.student@example.com" }
  ]);
  assert.equal(previewCount, 2);
  assert.equal(nameInput.style.outline, "2px solid #f59e0b");
  assert.equal(emailInput.style.outline, "2px solid #f59e0b");

  const appliedCount = contentHelpers.applyPendingPlan([
    { id: "pd_0", value: "Surya K." },
    { id: "pd_1", value: "surya.student@example.com" }
  ]);
  assert.equal(appliedCount, 2);
  assert.equal(nameInput.value, "Surya K.");
  assert.equal(emailInput.value, "surya.student@example.com");
  assert.deepEqual(nameInput.events, ["input", "change"]);
  assert.equal(nameInput.style.outline, "2px solid #10b981");

  contentHelpers.clearHighlights();
  assert.equal(nameInput.style.outline, "");
  assert.equal(emailInput.style.outline, "");
});

test("popup.html contains My Profile Vault, preview-approve controls, guardrail, and BYOK/proxy settings", () => {
  const html = fs.readFileSync(path.join(extDir, "popup.html"), "utf8");
  assert.match(html, /My Profile Vault/);
  assert.match(html, /Do not enter passwords, OTPs, bank PINs, or Aadhaar\/govt ID numbers\./);
  assert.match(html, /Save Vault/);
  assert.match(html, /Clear Vault/);
  assert.match(html, /Scan Page/);
  assert.match(html, /Preview Matches/);
  assert.match(html, /Approve &amp; Fill/);
  assert.match(html, /BYOK &amp; Proxy Config/);
});
