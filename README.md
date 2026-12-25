# PaniDone

> **Sarvam AI Year-End Hackathon (Dec 25–30)** · **Track: Resolution 05 — Stop Procrastinating**  
> Manifest V3 Browser Extension (Chrome, Edge, Brave, Arc)

**PaniDone** eliminates the friction of everyday web forms, text fields, and text areas. Scan the active tab, pre-fill known non-ID details from your local **Profile Vault** (or skip onboarding anytime with **Ignore**), preview proposed highlights in **Amber (`#E09F1F`)**, and click **Approve & Fill** (turning highlights **Sage `#2A7B6F`**)—never auto-submitting forms.

---

## How It Works

1. **Skippable Profile Onboarding & Vault (`chrome.storage.local`):** Enter optional non-ID fields (`Name`, `Email`, `Role`, `Links`, `Bio`) or click **Ignore** immediately. Manage, toggle on/off, add (`+`), or wipe entries anytime in **Settings & Vault**.
2. **Scan Page (`content.js`):** Detects visible, editable forms, text fields, and text areas (`input`, `textarea`, `select`, `contenteditable`) while excluding auth, password, OTP, CVV, and government ID inputs.
3. **Preview Plan (`background.js` + `prompts.js` + `matcher.js`):** Calls **Sarvam `sarvam-105b`** (when BYOK/proxy is configured) with strict JSON validation and automatic local fallback, renders a **Missing fields** pill list, and highlights proposed edits in **#E09F1F**.
4. **Approve & Fill + Undo:** Writes reviewed values via framework-safe native setters (`input`, `change`, `blur`), highlights applied fields in **#2A7B6F**, and supports **Undo** before you manually click **Submit**.

---

## Install (Load Unpacked)

1. Clone this repository:
   ```bash
   git clone https://github.com/tejochennupati/panidone.git
   cd panidone
   ```
2. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
3. Enable **Developer mode** and click **Load unpacked** → select `panidone-extension/`.
4. Open **PaniDone**, optionally add your Sarvam key under **Settings & Vault → Test Connection**, and test on any webpage form, text field, or textarea.

---

## Privacy & Security Guardrails

- **Zero Secrets in Git:** `.gitignore` blocks `.env`, `.env.*` (except `.env.example`), `*.zip`, `*.crx`, `*.pem`, `node_modules/`, and build artifacts.
- **Sensitive Field Exclusion:** Aadhaar/government IDs, passwords, OTPs, PINs, and card CVVs are blocked from Vault storage and skipped by the DOM scanner.
- **Human-in-the-Loop Only:** Never silently submits forms; requires explicit **Approve & Fill**.
- **Local Storage Only:** Vault entries, BYOK key, and optional proxy URL live strictly in `chrome.storage.local`.

---

## Sarvam AI Stack (Honest Integration Status)

> Only claim Sarvam products backed by live code in this repository.

| Product / Component | Role in PaniDone | Status in Code |
| :--- | :--- | :--- |
| **MV3 Core + Vault + Preview/Undo** | Onboarding/Ignore, `+` Vault toggles, DOM scanner, `#E09F1F`/`#2A7B6F` highlights | **Live & Tested** |
| **`sarvam-105b`** | `PD_PLAN_FILL` & `PD_TEST_CONNECTION` via `/v1/chat/completions` (`api-subscription-key`, timeout, strict JSON, local fallback) | **Wired (BYOK / Proxy)** |
| **`saaras`** | Speech-to-Text voice gap-filling | **Disabled / Unwired** |
| **`bulbul`** | Text-to-Speech voice prompts | **Disabled / Unwired** |

---

## Checks & Tests

```bash
node --check panidone-extension/background.js
node --check panidone-extension/content.js
node --check panidone-extension/matcher.js
node --check panidone-extension/popup.js
node --check panidone-extension/prompts.js
node --test tests/day1.test.mjs
```
