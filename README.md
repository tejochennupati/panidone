# PaniDone

> **Sarvam AI Year-End Hackathon (Dec 25–30)** · **Track: Resolution 05 — Stop Procrastinating**  
> Manifest V3 Browser Extension (Chrome, Edge, Brave, Arc)

**PaniDone** eliminates the friction of everyday web forms, text fields, and text areas. Scan the active tab, pre-fill known non-ID details from your local **Profile Vault** (or skip onboarding anytime with **Ignore**), preview proposed highlights in **Amber (`#E09F1F`)**, and click **Approve & Fill** or **Fill + Copy Fallback** (turning highlights **Sage `#2A7B6F`**)—never auto-submitting forms.

---

## How It Works

1. **Skippable Profile Onboarding & Vault (`chrome.storage.local`):** Enter optional non-ID fields (`Name`, `Email`, `Role`, `Links`, `Bio`) or click **Ignore** immediately. Manage, toggle on/off, add (`+`), or wipe entries anytime in **Settings & Vault**.
2. **Scan Page (`content.js`):** Detects visible, editable forms, text fields, text areas, selects, and `contenteditable` / SPA inputs while excluding passwords, OTPs, CVVs, bank accounts, and government IDs.
3. **Preview Plan (`background.js` + `prompts.js` + `matcher.js`):** Calls **Sarvam `sarvam-105b`** (`/v1/chat/completions`, BYOK/proxy) with retry/backoff, strict JSON validation, and offline local fallback. Session state persists across popup reopen via `chrome.storage.session`.
4. **Voice Input (`saaras`) & Readback (`bulbul`):** Record mic audio or upload an audio clip to transcribe via **Sarvam `saaras:v4`** (`/speech-to-text`), and hear confirmation readbacks via **Sarvam `bulbul:v3`** (`/text-to-speech`, with browser speech fallback).
5. **Approve & Fill / Copy Fallback + Undo:** Writes values via React/Vue-safe native setters (`input`, `change`, `blur`), copies planned values for non-editable fields, highlights applied fields in **#2A7B6F**, and supports atomic **Undo**.

---

## Install (Load Unpacked)

1. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
2. Enable **Developer mode** and click **Load unpacked** → select `panidone-extension/`.
3. Open **PaniDone**, add your BYOK Sarvam key (`api-subscription-key`, stored only in `chrome.storage.local`) or optional proxy URL under **Settings & Vault → Test Connection**, then test on any form.

---

## Privacy & Security Guardrails

- **Zero Secrets in Git:** `.gitignore` blocks `.env`, `.env.*` (except `.env.example`), `*.pem`, `*.key`, `*.zip`, `*.crx`, `node_modules/`, and build artifacts.
- **Sensitive Field Exclusion:** Aadhaar/government IDs, bank accounts, passwords, OTPs, PINs, and card CVVs are blocked from Vault storage and skipped by the DOM scanner.
- **Human-in-the-Loop Only:** Never auto-submits forms; requires explicit **Approve & Fill** or **Fill + Copy Fallback**.
- **BYOK Isolation:** Vault entries, BYOK key, and optional proxy URL live strictly in `chrome.storage.local`; `background.js` rejects tab-originated planner/voice/connection messages.

---

## Sarvam AI Stack (Honest Integration Status)

| Product / Component | Role in PaniDone | Status in Code |
| :--- | :--- | :--- |
| **MV3 Core + Vault + Preview/Undo** | Onboarding/Ignore, `+` Vault toggles, SPA DOM scanner, `#E09F1F`/`#2A7B6F` highlights, session restore, Copy Fallback | **Live & Unit-Tested** |
| **`sarvam-105b`** | `PD_PLAN_FILL` & `PD_TEST_CONNECTION` via `POST /v1/chat/completions` (`api-subscription-key`, retry/backoff, strict JSON, local fallback) | **Wired (Mocked in Tests; Live Chrome Smoke Test Pending)** |
| **`saaras`** | `PD_VOICE_STT` mic/audio upload transcription via `POST /speech-to-text` (`saaras:v4`, `multipart/form-data`) | **Wired (Mocked in Tests; Live Chrome Smoke Test Pending)** |
| **`bulbul`** | `PD_VOICE_TTS` voice confirmation readback via `POST /text-to-speech` (`bulbul:v3`, base64 WAV + browser TTS fallback) | **Wired (Mocked in Tests; Live Chrome Smoke Test Pending)** |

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

---

## License

Copyright (c) 2026 Tejo Vardhan Kanth Chennupati. All Rights Reserved — proprietary software; see [LICENSE](LICENSE).

