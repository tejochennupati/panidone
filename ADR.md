# Architecture Decision Records (ADR) — PaniDone

## ADR-001: Manifest V3 Browser Extension in `panidone-extension/`
- **Decision:** Package the Chromium extension inside `panidone-extension/` using Manifest V3 (`manifest.json`), ESM service worker (`background.js`), classic content script (`content.js`), and popup UI (`popup.html` / `popup.js` / `popup.css`).
- **Rationale:** Works across Chrome, Edge, Brave, Opera, and Arc without a build toolchain so judges and users can test immediately via **Load unpacked**.

## ADR-002: Local-Only Privacy for "My Profile Vault" & BYOK/Proxy Config
- **Decision:** Store **My Profile Vault** text, the user's BYOK Sarvam API key, and an optional proxy endpoint URL exclusively in `chrome.storage.local`, never in source files or external databases.
- **Rationale:** Zero secrets in Git, supports both BYOK and proxy-ready deployments, and gives users one-click control via **Clear Vault** and **Clear**.

## ADR-003: Human-in-the-Loop & Sensitive Field Exclusion
- **Decision:** `content.js` filters out `password`, `hidden`, `submit`, `button`, `file`, `reset`, disabled/readonly inputs, invisible nodes, and fields matching sensitive hints (`password`, `otp`, `one-time-code`, `pin`, `aadhaar`, `cvv`), and never clicks submit.
- **Rationale:** Eliminates accidental submission and prevents sensitive credential/ID leakage to LLM prompts.

## ADR-004: Framework-Safe Native Value Injection
- **Decision:** Use `Object.getOwnPropertyDescriptor(proto, "value")?.set` on `HTMLInputElement` / `HTMLTextAreaElement` / `HTMLSelectElement` followed by bubbling `input` and `change` events.
- **Rationale:** Controlled React, Vue, and Angular form inputs ignore direct `.value = ...` assignments unless the native property setter and DOM events are invoked.

## ADR-005: Honest Leaderboard Verification
- **Decision:** `README.md` and UI distinguish between Day 1 implemented components (Manifest V3 skeleton, My Profile Vault, DOM scanner/highlighter/writer, `prompts.js` schema) and Day 2–3 planned Sarvam API integrations (`sarvam-105b`, `saaras`, `bulbul`).
- **Rationale:** Complies strictly with hackathon rules to claim live Sarvam integrations only once implemented and verifiable in the repository.
