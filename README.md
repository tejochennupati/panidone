# PaniDone

> **Sarvam AI Year-End Hackathon (Dec 25–30)** · **Track: Resolution 05 — Stop Procrastinating**  
> Manifest V3 Browser Extension (Chrome, Edge, Brave, Opera, Arc)

**PaniDone** eliminates the initiation friction of everyday web forms, text fields, and text areas. Instead of switching to a separate chatbot, you scan the active tab's forms, text fields, and text areas, pre-fill known non-ID details from your local **My Profile Vault**, add quick gap-fill notes, inspect **Amber (`#f59e0b`)** highlights, and click **Approve & Fill** to apply values cleanly—without ever auto-submitting.

---

## How It Works

1. **My Profile Vault (One-Time Local Onboarding):** Save your basic non-ID background details once in `chrome.storage.local` using the editable example block, with instant **Save Vault**, **Reset Example**, and **Clear Vault** controls.
2. **Scan Page (`content.js`):** Scans visible, editable forms, text fields, and text areas (`input`, `textarea`, `select`, and `contenteditable`) on the active tab while resolving readable labels (`label[for]`, wrapping `<label>`, `aria-labelledby`, `aria-label`, nearby sibling tags, `placeholder`, `name`, `id`).
3. **Preview & Missing Fields Summary (`matcher.js` + `popup.js`):** Matches Vault facts and optional gap-fill notes, displays a live **Missing fields** summary in the popup, allows inline editing of proposed values, and highlights targets on the page in **Amber (`#f59e0b`)**.
4. **Approve & Fill + Undo Fill:** Writes reviewed values via React/Vue/SPA-safe native property setters (`input`, `change`, and `blur` events), turns highlights **Green (`#10b981`)**, and lets you revert applied values with **Undo Fill** before you manually click **Submit**.

---

## Install (Load Unpacked)

1. Clone this repository:
   ```bash
   git clone https://github.com/tejochennupati/panidone.git
   cd panidone
   ```
2. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
3. Enable **Developer mode** in the top-right corner.
4. Click **Load unpacked** and select the `panidone-extension/` folder.
5. Pin **PaniDone** to your toolbar, customize **My Profile Vault**, and test on any standard webpage with forms, text fields, or text areas.

---

## Privacy & Security Guardrails

- **Zero Secrets in Git:** `.gitignore` blocks `.env`, `.env.*` (except `.env.example`), `*.zip`, `*.crx`, `*.pem`, `node_modules/`, and local build artifacts.
- **No Aadhaar / Govt IDs, Passwords, or OTPs:** Never enter government IDs, passwords, PINs, or OTPs into **My Profile Vault**. `content.js` and `matcher.js` also skip `password`, `hidden`, `file`, `checkbox`, `radio`, `one-time-code`, `cc-*`, OTP, PIN, CVV, PAN, and Aadhaar fields automatically.
- **No Silent Auto-Submit:** PaniDone stops at **Approve & Fill** so you always verify the page and submit manually.
- **Local BYOK / Proxy Pattern:** Sarvam API keys and optional proxy endpoint URLs are stored strictly in `chrome.storage.local` on your device.

---

## Sarvam AI Stack (Honest Integration Status)

> Only Sarvam products actually called in repository code should be claimed as live in hackathon updates and submission forms.

| Component / Model | Role in PaniDone | Current Status |
| :--- | :--- | :--- |
| **MV3 Extension Core** | Vault UI, DOM scanner, local matcher, Amber preview, Green **Approve & Fill**, **Undo Fill**, BYOK/proxy settings | **Wired & Tested (Day 1)** |
| **`sarvam-105b`** | Strict JSON field-to-Vault mapping & follow-up questions (`prompts.js` schema & parser ready) | **Planned (Day 2)** |
| **`saaras`** | Speech-to-Text for Telugu, Tenglish, and English gap-fill answers | **Planned (Day 3)** |
| **`bulbul`** | Text-to-Speech short voice prompts and confirmations (`voice_summary` contract ready) | **Planned (Day 3)** |

---

## Repository Layout

- `panidone-extension/` — Manifest V3 extension (`manifest.json`, `popup.html`, `popup.css`, `popup.js`, `content.js`, `matcher.js`, `background.js`, `prompts.js`, `icons/`)
- `tests/` — Automated Node.js unit tests (`day1.test.mjs`)
- `.env.example` — Placeholder-only BYOK/proxy template (`SARVAM_API_KEY=your_key_here`)
- `.gitignore` — Excludes `.env*`, packages, dependencies, and OS junk

---

## Checks & Tests

Requires Node.js 20+:

```bash
node --check panidone-extension/background.js
node --check panidone-extension/content.js
node --check panidone-extension/matcher.js
node --check panidone-extension/popup.js
node --check panidone-extension/prompts.js
node --test tests/day1.test.mjs
```

---

## Troubleshooting (Load Unpacked)

- **Extension does not scan an already-open tab:** Click **Scan Page** again—`popup.js` injects `content.js` dynamically via `chrome.scripting.executeScript` and retries.
- **Browser internal pages (`chrome://`, `edge://`, extension store):** Chromium blocks content scripts on internal pages; test on any `https://` or `http://` form page.
- **Resetting local data:** Use **Clear Vault** or **Clear** under **Settings · BYOK & Proxy Config** to wipe `chrome.storage.local`.

