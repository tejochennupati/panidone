# PaniDone

A lightweight browser extension that helps you fill forms faster — with preview, approval, and undo.

## Quick Setup

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `panidone-extension/` folder.
3. Open PaniDone -> **My Profile & Setup**, add your Gemini API key, save, and test the connection.

## How It Works

- **One-time welcome:** Appears only on first install; click **Skip for now** to go straight to forms.
- **Scan:** Click **Scan This Form** to detect fields and preview matches.
- **Save missing details:** Rows marked **Not in Profile** include a **Save** button beside the label and a wide input box below so you can reuse those details later.
- **Review & fill:** Click **Approve & Fill** (never auto-submits), **Undo** to revert changes, or **Clear** to reset.
- **Embedded forms:** When a page blocks direct filling (such as iframes), PaniDone shows copy-ready answers instead.

## Privacy & Security

- Your API key and saved profile stay locally in your browser and are not sent to websites.
- Sensitive fields like passwords, bank details, and private IDs are skipped automatically.

## Development & Tests

```bash
node --check panidone-extension/*.js
node --test tests/day1.test.mjs
```
