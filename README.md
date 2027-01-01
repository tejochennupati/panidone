# PaniDone

Turn every form, textarea, and open-ended question from a slow chore into a one-click approval.

## The Problem & Why PaniDone

Every application cycle taxes your focus twice: first you re-type the same identity fields across portals, and then you stall out writing multi-line answers from a blank box. Traditional autofill stops at shallow fields, while raw AI copy-pasting breaks trust and control.

**PaniDone** turns that friction into a controlled workflow. It scans the active page, pairs known fields with your local profile, drafts tailored answers for open-ended textareas, previews every change in amber (`#E09F1F`), and leaves final execution in your hands with **Approve & Fill**—zero auto-submit, and one-click **Undo** if anything needs a second look.

## What Makes It Worth Installing

- **Answers Beyond Autofill (Forms + Textareas + Q&A):** Built for real applications—standard inputs, long-form prompts, and structured questions—instead of brittle field-name guessing.
- **Compound Your Profile (One-Time Missing Details):** Whenever a form asks for something new, the row surfaces **Not in Profile** with **Save** right beside it and a roomy input below so you capture it once and never lose momentum again.
- **Zero Dead Ends (Embedded / Iframe Ready):** When a host portal locks direct DOM injection, PaniDone adapts immediately to copy-ready answers without trapping you behind a broken approval bar.
- **Trust by Architecture (Privacy You Can Defend):** Your Gemini API key and profile stay inside your browser—never shipped to third-party pages—while passwords, banking details, and private IDs stay out of bounds.

## Get Up and Running in 2 Minutes (Install from Zip)

1. **Download the Release Zip:** Go to [PaniDone v0.1.0 Release](https://github.com/tejochennupati/panidone/releases/tag/v0.1.0) and download `panidone-v0.1.0.zip`.
2. **Unzip It Properly:** Extract the zip to a permanent folder you won't accidentally delete (e.g., `Desktop/PaniDone`). Open the extracted folder and confirm you see `manifest.json` right inside it.
3. **Enable Developer Mode in Chrome:** Open `chrome://extensions` in your address bar and flip the **Developer mode** toggle in the top-right corner **ON**.
4. **Load PaniDone:** Click **Load unpacked** (top-left), select the extracted folder that contains `manifest.json`, and pin **PaniDone** from the puzzle-piece toolbar icon for one-click access.
5. **Connect Your Key & Start:** Click the **PaniDone** icon (you can click **Skip for now** on the first-time welcome screen), go to **My Profile & Setup**, paste your Gemini API key, click **Save Config**, and hit **Test Connection**. You're ready to hit **Scan This Form** on any portal.

## Verify

```bash
node --check panidone-extension/*.js
node --test tests/day1.test.mjs
```
