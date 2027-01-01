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

## Quick Start

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose `panidone-extension/`.
3. Open PaniDone -> **My Profile & Setup**, add your Gemini API key, save, and test the connection (first-time welcome screen can be skipped with **Skip for now**).

## Verify

```bash
node --check panidone-extension/*.js
node --test tests/day1.test.mjs
```
