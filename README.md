# PaniDone

> **Smart Form & Answer Helper** — Gemini BYOK (`gemini-3.5-flash-lite`) + Local Profile Storage (Manifest V3).

**PaniDone** helps students, job applicants, and everyday users fill repetitive applications and portals cleanly in seconds. Review every answer before anything is written—nothing is ever submitted automatically.

---

## Clear 3-Step Flow

1. **First-Run Setup (Skippable):** Click **Skip for now** anytime, or connect your **Gemini BYOK** key (**Connect Gemini AI**) and import your résumé/notes (**Upload Resume / Doc** or **+ Add Info**) under **My Profile & Setup**.
2. **Scan This Form:** Click **Scan This Form** on any portal (`<input>`, `<textarea>`, `<select>`, `contenteditable`). Verified saved facts highlight immediately; click **Details to fill** to draft remaining empty boxes with Gemini (`Needs Review`) in **Amber (`#E09F1F`)**, or enter them under **Details to fill** and tick **Save to profile** to remember non-sensitive facts locally.
3. **Approve & Fill or Undo:** Edit, **Copy**, or **Regenerate (`↻`)** any answer in the scrollable panel, then click **Approve & Fill** (**Sage `#2A7B6F`**), or **Undo** cleanly.
4. **Automatic Blocked / Iframe Fallback:** When **Scan This Form** finds 0 fillable fields or hits a blocked frame, an inline card prompts **Capture This View** for single-screenshot extraction and copy-ready answers.

---

## Privacy & Security

- **Local Key Isolation:** Your Gemini API key stays strictly inside `chrome.storage.local` via `background.js` (sent in `x-goog-api-key` headers, never exposed to `content.js`, webpages, or iframes).
- **Calm Sensitive-Field Guard:** Never extracts or fills passwords, OTPs, CVVs, bank details, or government/Aadhaar IDs (*"For your security, I skipped bank details, passwords, and IDs—please enter those yourself."*).
- **Privileged Action Guard:** `background.js` enforces `!sender?.tab` and same-extension checks on all Gemini and screenshot handlers.

---

## Load Unpacked & Verify

1. Open `chrome://extensions` in Chrome and enable **Developer mode**.
2. Click **Load unpacked** and select `panidone-extension/`.
3. Open **PaniDone → My Profile & Setup → Connect Gemini AI**, paste your Gemini key, and click **Test Connection**.

```bash
node --check panidone-extension/*.js
node --test tests/day1.test.mjs
```

---

## License

Copyright (c) 2026 Tejo Vardhan Kanth Chennupati. All Rights Reserved — proprietary software; see [LICENSE](LICENSE).
