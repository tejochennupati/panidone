# PaniDone — Full Technical Specification & Developer Blueprint

> **Hackathon:** Sarvam Year-End Hackathon (Dec 25–30)  
> **Track:** Resolution 05 — Stop Procrastinating (*"Build an agent that gets everyday tasks done for you"*)  
> **Format:** Manifest V3 Browser Extension (Works on Chrome, Edge, Brave, Opera, Arc)  
> **Core Value:** A voice-first, human-in-the-loop AI agent that analyzes web forms, text fields, and text areas, auto-fills known non-ID details from your local **My Profile Vault**, guides you by voice to fill remaining gaps, and lets you review everything before applying.

---

## 1. Product Philosophy & Why It Stands Out

Most anti-procrastination tools fail because they are **passive chat boxes** or **nagging reminder bots**. Users avoid boring web forms (college portals, internship applications, leave letters, feedback forms, reimbursement sheets) due to **initiation friction**.

**PaniDone** eliminates that friction directly inside the browser:
1. **Zero Typing Needed:** Speak naturally in Telugu, Tenglish, or English.
2. **Not a Chatbot:** It acts directly on the active webpage's DOM (`input`, `textarea`, `select`, `contenteditable`).
3. **Human-in-the-Loop Safety:** It **never** silently submits a form or handles passwords, OTPs, or government IDs (like Aadhaar). Every proposed value is highlighted and previewed before the user clicks **Approve & Fill**.

---

## 2. Replacing "About Me" → **"My Profile Vault"**

Instead of a vague *"About Me"* label, the one-time onboarding section is named **My Profile Vault** (Subtitle: *"Save your basic details once so PaniDone never asks twice"*).

### UX Design for "My Profile Vault"
To make it immediately obvious to a first-time user what to enter, show an **editable example block** right inside the text area:

```text
Example (replace with your own details):
My name is Surya. I am from Hyderabad, Telangana.
Email: surya.student@example.com | Phone: 9876543210
Education: B.Tech 3rd Year CSE, JNTU Hyderabad.
Date of Birth: 14 August 2004.
Preferred tone for letters/forms: Polite, concise, professional English.
```

### Strict Privacy Guardrails
- Stored **100% locally** via `chrome.storage.local` (never hardcoded or pushed to a shared database).
- Clear warning badge in UI: *"Do not enter passwords, OTPs, bank PINs, or Aadhaar/govt ID numbers."*
- Includes an instant **Clear Vault** button so the user always owns their data.

---

## 3. System Architecture & Tech Stack

| Layer | Technology / Tool | Role |
| :--- | :--- | :--- |
| **Extension Standard** | Manifest V3 (`manifest.json`) | Cross-browser Chromium extension runtime |
| **UI Layer** | HTML5 + CSS3 + Vanilla JS (`sidepanel.html` or `popup.html`) | My Profile Vault, Mic control, Preview/Approve dashboard, BYOK settings |
| **DOM Engine** | Content Script (`content.js`) | Scans visible form inputs, reads labels/aria-labels/placeholders, highlights targets, dispatches React/Vue-safe `input` & `change` events |
| **Orchestrator** | Service Worker (`background.js`) | Handles tab messaging, API requests (keeping logic clean & modular), audio routing |
| **Speech-to-Text (STT)** | **Sarvam `saaras`** | Transcribes Telugu, Tenglish, and English voice commands & gap answers |
| **Reasoning & Mapping** | **Sarvam `sarvam-105b`** | Reads scanned DOM fields + My Profile Vault + voice transcript → outputs strict JSON mapping + asks follow-up questions for missing fields |
| **Text-to-Speech (TTS)** | **Sarvam `bulbul`** | Speaks short, friendly Telugu/English prompts (*"Father's name and marks are missing—say them now"*) and confirmations |
| **Post-Hackathon Mode** | BYOK / Proxy-Ready Config | Users can paste their own Sarvam API key or an optional proxy endpoint in Settings (`chrome.storage.local`) so the extension keeps working after hackathon credits end |

> **Honest Leaderboard Rule:** Only claim Sarvam products in updates/forms once the corresponding API call is live and verifiable in the public GitHub repository.

---

## 4. Folder Structure

```text
sarvam-resolution-05-agent/ (or panidone/)
├── panidone-extension/
│   ├── manifest.json          # Extension permissions, popup, content script, service worker
│   ├── background.js          # Service worker (Sarvam API routing & state)
│   ├── content.js             # DOM scanner, highlighter, and safe value writer
│   ├── matcher.js             # Local deterministic Vault-to-field preview matcher
│   ├── popup.html             # Extension UI (My Profile Vault, Gap-Fill, Preview/Approve, Settings)
│   ├── popup.css              # Clean, minimal dark extension styling
│   ├── popup.js               # UI events, storage, preview-and-approve messaging
│   ├── prompts.js             # Strict JSON system prompt & parser for sarvam-105b
│   └── icons/                 # 16x16, 48x48, 128x128 icons
├── tests/
│   └── day1.test.mjs          # Node unit tests for manifest, prompts, matcher, and content.js
├── PANIDONE_SPEC.md           # Technical specification & 5-day roadmap
├── ADR.md                     # Architecture Decision Records
├── .env.example               # Optional BYOK/proxy template (no secrets)
├── .gitignore                 # Blocks .env, .env.*, *.zip, node_modules/, .DS_Store, build artifacts
└── README.md                  # Setup guide, security rules, honest Sarvam status, demo link
```

---

## 5. End-to-End User Flow

1. **First-Time Setup (`My Profile Vault`):** User opens PaniDone, sees the example block, pastes or speaks their non-ID details, and clicks **Save Vault**.
2. **Page Scan:** User opens any form/portal and clicks **Scan Page**. `content.js` collects all visible, editable `input` and `textarea` elements (ignoring `password`, `hidden`, `submit`, `disabled`, `readOnly`).
3. **Auto-Match (`sarvam-105b`):** PaniDone sends only the field metadata (labels, names, placeholders—**not** page passwords or cookies) + My Profile Vault text to `sarvam-105b`.
   - Matched fields are immediately proposed and highlighted in **Amber (`#f59e0b`)**.
   - Missing fields are returned as a short `missing_fields` list.
4. **Voice Gap-Fill (`bulbul` + `saaras`):**
   - `bulbul` speaks: *"I filled 4 fields. Only Reason for Leave and Parent Contact are left—tell me now."*
   - User taps the mic and replies in Telugu/Tenglish/English.
   - `saaras` transcribes the audio → `sarvam-105b` maps the new info into the missing fields.
5. **Review & Approve:** User sees every proposed value in the popup and on the webpage. Clicking **Approve & Fill** writes the values, triggers framework events (`input`/`change`), and turns highlights **Green (`#10b981`)**. The user personally clicks the website's **Submit** button.

---

## 6. Core Developer Blueprint (Key Code Contracts)

### A. `manifest.json`
```json
{
  "manifest_version": 3,
  "name": "PaniDone",
  "version": "1.0.0",
  "description": "Voice-first AI agent that scans web forms, fills known details from My Profile Vault, and confirms by voice before you submit.",
  "permissions": ["activeTab", "storage", "scripting"],
  "host_permissions": ["https://api.sarvam.ai/*"],
  "action": {
    "default_popup": "popup.html"
  },
  "background": {
    "service_worker": "background.js"
  },
  "content_scripts": [
    {
      "matches": ["<all_urls>"],
      "js": ["content.js"],
      "run_at": "document_idle"
    }
  ]
}
```

### B. `prompts.js` (Strict JSON Contract for `sarvam-105b`)
```javascript
export const SYSTEM_PROMPT = `
You are PaniDone, a form-filling AI agent.
You receive:
1. "fields": an array of webpage form fields ({ id, label, type, placeholder }).
2. "profile_vault": non-sensitive user background text.
3. "user_instruction": optional voice/text transcript from the user.

Your job:
- Map accurate values ONLY to fields you have real info for. Never invent IDs, passwords, or OTPs.
- Keep tone polite and concise for textareas/letters.
- Return ONLY valid JSON in this exact schema:
{
  "filled": [
    { "id": "field_id", "value": "exact value to fill", "confidence": 0.95 }
  ],
  "missing": [
    { "id": "field_id", "label": "human label", "question": "short friendly question to ask user" }
  ],
  "voice_summary": "1 short sentence summarizing what is ready and what is still missing."
}
`;
```

### C. `content.js` (DOM Scanner + Safe Framework-Aware Filler)
```javascript
let fieldRegistry = new Map();
let pendingPlan = [];

function getReadableLabel(el) {
  if (el.id) {
    const labelEl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (labelEl?.innerText?.trim()) return labelEl.innerText.trim();
  }
  return (
    el.getAttribute("aria-label") ||
    el.placeholder ||
    el.name ||
    el.id ||
    el.tagName.toLowerCase()
  ).slice(0, 80);
}

function scanFields() {
  fieldRegistry.clear();
  const els = Array.from(document.querySelectorAll("input, textarea, select")).filter((el) => {
    const t = (el.type || "").toLowerCase();
    return (
      !el.disabled &&
      !el.readOnly &&
      el.offsetParent !== null &&
      !["password", "hidden", "submit", "button", "file", "reset"].includes(t)
    );
  });

  return els.map((el, idx) => {
    const uid = `pd_${idx}`;
    fieldRegistry.set(uid, el);
    return {
      id: uid,
      tag: el.tagName.toLowerCase(),
      type: el.type || "text",
      label: getReadableLabel(el),
      placeholder: el.placeholder || ""
    };
  });
}

function setNativeValue(el, value) {
  const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(el, value);
  else el.value = value;

  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === "PD_SCAN") {
    sendResponse({ fields: scanFields() });
    return true;
  }

  if (msg.type === "PD_PREVIEW") {
    pendingPlan = msg.filled || [];
    for (const item of pendingPlan) {
      const el = fieldRegistry.get(item.id);
      if (el) el.style.outline = "2px solid #f59e0b";
    }
    sendResponse({ ok: true, count: pendingPlan.length });
    return true;
  }

  if (msg.type === "PD_APPLY") {
    let applied = 0;
    for (const item of pendingPlan) {
      const el = fieldRegistry.get(item.id);
      if (el && item.value != null) {
        setNativeValue(el, String(item.value));
        el.style.outline = "2px solid #10b981";
        applied += 1;
      }
    }
    sendResponse({ applied });
    return true;
  }
});
```

---

## 7. Security & Repo Hygiene Checklist

- **Zero Secrets in Git:** Never commit Sarvam API keys, `.env` files, or personal data. Use a **Settings → API Key (BYOK)** input stored in `chrome.storage.local` during local testing and demo.
- **No Auto-Submit:** Always stop at **Approve & Fill**.
- **Explicit Exclusions:** Ignore `password`, `hidden`, `file`, and OTP inputs automatically.
- **Installation Note:** Users install locally by unzipping the folder → `chrome://extensions` → **Developer mode** → **Load unpacked**.

---

## 8. 5-Day Hackathon Execution Roadmap (Dec 25–30)

- **Day 1 (Dec 25):** Lock `PANIDONE_SPEC.md`, `.gitignore`, Manifest V3 skeleton, **My Profile Vault** UI with example block, and `content.js` field scanner.
- **Day 2 (Dec 26):** Wire **Sarvam `sarvam-105b`** for field-to-vault JSON mapping, amber preview highlights, and green **Approve & Fill**.
- **Day 3 (Dec 27):** Wire **Sarvam `saaras`** (voice-in gap answers) and **Sarvam `bulbul`** (short Telugu/English voice confirmation & missing-field prompts).
- **Day 4 (Dec 28):** Polish edge cases (React inputs, empty states, clear vault button), submit Sarvam product feedback, and push honest social updates.
- **Day 5 (Dec 29–30):** Record a crisp 60–90s live demo on a test college/leave form, finalize `README.md`, verify no secrets in repo, and submit on Discord/hackathon portal.
