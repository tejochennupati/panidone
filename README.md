# PaniDone

Fill web forms faster with your own Gemini key—without auto-submitting or handing your secrets to the page.

## Why PaniDone Exists

Students, job applicants, and everyday users waste hours retyping the same bio, college, and application details across portals. PaniDone keeps your reusable details locally in your browser, drafts remaining open questions with your Gemini key, and lets you review every box before anything touches the form.

## How It Works

1. **Scan This Form** — Detects fields and highlights a preview (`#E09F1F`).
2. **Details to fill** — Surfaces missing fields inline; type once and optionally toggle **Save to profile** for reusable non-sensitive facts.
3. **Approve & Fill** — Applies approved values (`#2A7B6F`) with zero auto-submit.
4. **Undo / Clear** — **Undo** rolls back the last fill pass atomically (`PD_UNDO`); **Clear** resets the scan session while keeping your saved profile intact.

## Install (2 Minutes)

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select `panidone-extension/`.
3. Open **PaniDone** -> **My Profile & Setup** -> **Connect Gemini AI**, paste your Gemini API key, click **Save Config**, then **Test Connection**.

## Privacy & Guardrails

- **BYOK storage:** Your Gemini key (`gemini-3.5-flash-lite`) stays in `chrome.storage.local` via the background worker—never exposed to page scripts or DOM.
- **Session state:** Scan drafts and UI state live in `chrome.storage.session`.
- **Blocked fields:** Passwords, OTPs, CVVs, bank accounts, and government/Aadhaar IDs are strictly blocked from extraction and saving (`CALM_SENSITIVE_NOTICE`).

## Verify

```bash
node --check panidone-extension/*.js
node --test tests/day1.test.mjs
```

## Repo

`https://github.com/tejochennupati/panidone.git`
