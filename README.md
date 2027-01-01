# PaniDone

Stop retyping the same application over and over — fill forms, textareas, and open-ended answers in seconds with preview, approval, and instant undo.

## The Problem & Why PaniDone

- Job portals, intake forms, and long textarea questions waste hours repeating profile details and drafting answers from scratch.
- PaniDone scans the page, matches your saved profile, drafts answers for textareas/questions, highlights previews (`#E09F1F`), and waits for your **Approve & Fill** — with zero auto-submit and one-click **Undo**.

## What Makes It Worth Installing

- **Forms + Textareas + Q&A:** Handles standard inputs plus multi-line questions/answers, not just basic autofill.
- **One-Time Missing Details:** Missing fields show **Not in Profile** with **Save** beside it and a wide box below so you save once and reuse forever.
- **Embedded / Iframe Ready:** When a page blocks direct DOM fill, switches cleanly to copy-ready answers without a dead approve bar.
- **Privacy You Can Defend:** Your Gemini API key and profile stay local in your browser; passwords, bank details, and private IDs are skipped automatically.

## 2-Minute Setup

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select `panidone-extension/`.
3. Open PaniDone (one-time welcome screen includes **Skip for now**), go to **My Profile & Setup**, save your Gemini API key, and run **Test Connection**.

## Verify

```bash
node --check panidone-extension/*.js
node --test tests/day1.test.mjs
```
