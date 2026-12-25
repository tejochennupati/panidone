import { SYSTEM_PROMPT } from "./prompts.js";

export const STORAGE_KEYS = {
  VAULT: "profileVault",
  API_KEY: "sarvamApiKey",
  PROXY_URL: "sarvamProxyUrl"
};

/**
 * Reads local storage keys safely inside the MV3 service worker.
 * @param {string[]} keys
 * @returns {Promise<Record<string, unknown>>}
 */
function getLocalStorage(keys) {
  return chrome.storage.local.get(keys);
}

chrome.runtime.onInstalled.addListener(() => {
  // Preserve any existing My Profile Vault or BYOK/proxy settings across updates.
  console.info("PaniDone extension installed (Manifest V3).");
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg.type !== "string") {
    return false;
  }

  if (msg.type === "PD_GET_STATUS") {
    getLocalStorage([STORAGE_KEYS.VAULT, STORAGE_KEYS.API_KEY, STORAGE_KEYS.PROXY_URL])
      .then((data) => {
        const vaultText = typeof data[STORAGE_KEYS.VAULT] === "string" ? data[STORAGE_KEYS.VAULT] : "";
        const apiKey = typeof data[STORAGE_KEYS.API_KEY] === "string" ? data[STORAGE_KEYS.API_KEY] : "";
        const proxyUrl = typeof data[STORAGE_KEYS.PROXY_URL] === "string" ? data[STORAGE_KEYS.PROXY_URL] : "";
        sendResponse({
          ok: true,
          hasVault: vaultText.trim().length > 0,
          hasApiKey: apiKey.trim().length > 0,
          hasProxyUrl: proxyUrl.trim().length > 0,
          systemPromptReady: Boolean(SYSTEM_PROMPT)
        });
      })
      .catch((err) => {
        sendResponse({ ok: false, error: err?.message || "Failed to read storage." });
      });
    return true;
  }

  if (msg.type === "PD_PLAN_FILL") {
    // Planned (Day 2): route scanned metadata + vault + transcript to Sarvam `sarvam-105b`
    // using either user BYOK key or configured proxy endpoint.
    sendResponse({
      ok: false,
      notImplemented: true,
      error: "Sarvam sarvam-105b API routing is planned for Day 2. Using local Vault preview matcher."
    });
    return true;
  }

  return false;
});
