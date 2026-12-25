# PaniDone

> **Sarvam AI Year-End Hackathon (Dec 25–30)**  
> **Track:** Resolution 05 — Stop Procrastinating (*"Build an agent that gets everyday tasks done for you"*)  
> **Format:** Manifest V3 Browser Extension (Chrome, Edge, Brave, Opera, Arc)

**PaniDone** is a voice-first, human-in-the-loop browser extension that eliminates form-filling procrastination directly inside the active tab. Instead of a separate website or passive chat box, it scans web forms, text fields, and textareas, pre-fills known non-ID details from your local **My Profile Vault**, supports quick gap-filling, highlights proposed edits for review, and waits for your **Approve & Fill** click before writing anything to the page.

See [PANIDONE_SPEC.md](./PANIDONE_SPEC.md) for the full technical specification and 5-day build phases, and [ADR.md](./ADR.md) for architecture decision records.

---

## Core Features

- **My Profile Vault (One-Time Local Onboarding):** Save your basic non-ID background details once in `chrome.storage.local` using an editable example block, with one-click **Save Vault** and **Clear Vault**.
- **Active-Tab Form & Textarea Scanner (`content.js`):** Detects visible, editable `input`, `textarea`, `select`, and `contenteditable` targets while automatically skipping passwords, hidden/file/submit inputs, OTPs, and government ID fields.
- **Voice/Text Gap-Fill + Preview-and-Approve Flow:**
  1. **Scan Page** discovers editable fields on the active tab.
  2. **Preview Matches** maps known facts from **My Profile Vault** + optional gap-fill notes, lets you inspect or edit every proposed value in the popup, and highlights target inputs in **Amber (`#f59e0b`)**.
  3. **Approve & Fill** writes values via React/Vue-safe native setters (`input` & `change` events) and turns highlights **Green (`#10b981`)**.
- **Never Auto-Submits:** You always review the filled page and click the website's **Submit** button yourself.
- **BYOK & Proxy-Ready Settings:** Store a Sarvam API key or optional backend proxy URL strictly in `chrome.storage.local` so nothing sensitive ever touches Git.

---

## Sarvam AI Stack (Honest Integration Status)

> **Honest Leaderboard Rule:** Only Sarvam products actually called in code are claimed as live in hackathon updates and submission forms.

| Sarvam Product | Role in PaniDone | Current Repo Status |
| :--- | :--- | :--- |
| **`sarvam-105b`** | Strict JSON mapping from scanned field metadata + My Profile Vault + transcript | **Planned (Day 2)** — JSON contract & parser ready in [`prompts.js`](./panidone-extension/prompts.js); local matcher active for Day 1 preview |
| **`saaras`** | Speech-to-Text for Telugu, Tenglish, and English voice gap-fill answers | **Planned (Day 3)** — UI mic slot & gap-fill pipeline prepared |
| **`bulbul`** | Text-to-Speech short voice prompts for missing fields and confirmations | **Planned (Day 3)** — `voice_summary` contract defined in [`prompts.js`](./panidone-extension/prompts.js) |

---

## Setup Steps (Load Unpacked)

1. Clone this repository:
   ```bash
   git clone https://github.com/tejochennupati/sarvam-resolution-05-agent.git
   cd sarvam-resolution-05-agent
   ```
   *(If you rename the repository slug to `panidone` on GitHub, update the clone URL accordingly.)*
2. Open your Chromium browser (`chrome://extensions`, `edge://extensions`, or `brave://extensions`).
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `panidone-extension/` directory inside this repository.
5. Pin **PaniDone** to your toolbar and open the popup:
   - Edit the example block in **My Profile Vault** with your own non-ID details and click **Save Vault**.
   - Visit any web form, click **Scan Page**, optionally add a gap-fill note, click **Preview Matches** (Amber highlights), review values, and click **Approve & Fill** (Green highlights).
6. _(Optional)_ Run the automated unit test suite (requires Node.js 20+):
   ```bash
   node --test tests/day1.test.mjs
   ```

---

## Security & Privacy Rules

- **No Government IDs or Credentials:** Never enter Aadhaar/government ID numbers, passwords, OTPs, or bank PINs into **My Profile Vault**. The DOM scanner also filters out password, hidden, file, OTP, PIN, and Aadhaar-like fields automatically.
- **Zero Secrets in Git:** `.env`, `.env.*` (except the `.env.example` template), `*.zip`, `node_modules/`, `.DS_Store`, and build artifacts are blocked by [`.gitignore`](./.gitignore).
- **BYOK / Proxy-Ready:** API keys and optional proxy URLs live exclusively in `chrome.storage.local` on the user's device.

---

## Demo Link

<!-- TODO: Add 60-90s live demo recording link on Day 5 (Dec 29-30). -->
_Coming soon (Day 5 — Dec 29–30)._
