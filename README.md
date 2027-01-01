# PaniDone — Manifest V3 form, text field, and textarea autofill extension (Resolution 05: Stop Procrastinating)

Fill forms, text fields, and textareas faster with your own Gemini API key (BYOK)—without auto-submitting or exposing secrets to webpages.

## How It Works

1. **One-Time Onboarding** — Shows once on first install (**Skip for now** or Setup saves dismissal in `chrome.storage.local`).
2. **Scan This Form** — Detects inputs and highlights matches in Amber (`#E09F1F`).
3. **Details to fill** — Shows missing rows with **Not in Profile** + **Save** beside it and a wide input below to save reusable details locally.
4. **Approve & Fill / Undo** — Applies reviewed values (`#2A7B6F`) with zero auto-submit; **Undo** rolls back atomically (`PD_UNDO`) and **Clear** resets the scan session.
5. **Iframe Fallback** — Automatically hides **Approve & Fill** and pins **Copy-Ready Answers** at the top when direct DOM fill is blocked.

## Component & Provider Status

| Component | Status | Notes |
| --- | --- | --- |
| `gemini-3.5-flash-lite` (BYOK) | Wired | Active for form planning, screenshot fallback, and doc extraction |
| Local Profile Vault | Wired | Stored locally in `chrome.storage.local`; never leaks to page DOM |
| Legacy LLM / Voice STT / Voice TTS | Removed / Unwired | Replaced by Gemini BYOK; no voice endpoints or permissions remain |

## Security & Hygiene

- **BYOK Isolation:** API keys live strictly in `chrome.storage.local` via `background.js` with `!sender?.tab` checks and secret redaction—never passed to `content.js`, webpages, or iframes.
- **Session State:** Scan drafts and preferences persist in `chrome.storage.session`.
- **Sensitive-Field Blocking:** Excludes passwords, OTPs, CVVs, bank accounts, and government/private IDs (`"Please don't give bank details, passwords, or private IDs."`).
- **Git Hygiene:** `.env` stays ignored and untracked; `.env.example` contains placeholders only.

## Install (`panidone-extension/`)

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select `panidone-extension/`.
3. Open **PaniDone** -> **My Profile & Setup** -> **Connect Gemini AI**, paste your key, click **Save Config**, and run **Test Connection**.

## Verify

```bash
node --check panidone-extension/*.js
node --test tests/day1.test.mjs
```

Repository: `https://github.com/tejochennupati/panidone.git`
