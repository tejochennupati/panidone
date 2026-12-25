(() => {
  const EXCLUDED_INPUT_TYPES = new Set([
    "password",
    "hidden",
    "submit",
    "button",
    "file",
    "reset",
    "image"
  ]);

  const EXCLUDED_AUTOCOMPLETE = new Set([
    "current-password",
    "new-password",
    "one-time-code",
    "cc-number",
    "cc-csc",
    "cc-exp"
  ]);

  const SENSITIVE_HINT_REGEX =
    /(\bpassword\b|\bpasscode\b|\bpin\b|\botp\b|\bone[-_\s]?time\b|\baadhaar\b|\badhar\b|\bpan\s*card\b|\bcvv\b|\bcvc\b|\bssn\b)/i;

  const fieldRegistry = new Map();
  const originalOutlines = new Map();
  let pendingPlan = [];

  function collapseWhitespace(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function isElementVisible(el) {
    if (!el || el.hidden || el.getAttribute?.("aria-hidden") === "true") {
      return false;
    }
    if (el.offsetParent !== null) {
      return true;
    }
    if (typeof el.getBoundingClientRect === "function") {
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    }
    return false;
  }

  function getReadableLabel(el, doc = document) {
    if (!el) return "";

    if (el.id && typeof doc.querySelector === "function") {
      const escapeFn =
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape
          : (s) => String(s).replace(/["\\]/g, "\\$&");
      const labelEl = doc.querySelector(`label[for="${escapeFn(el.id)}"]`);
      const text = collapseWhitespace(labelEl?.innerText || labelEl?.textContent);
      if (text) return text.slice(0, 80);
    }

    if (typeof el.closest === "function") {
      const parentLabel = el.closest("label");
      const text = collapseWhitespace(parentLabel?.innerText || parentLabel?.textContent);
      if (text) return text.slice(0, 80);
    }

    const labelledBy = el.getAttribute?.("aria-labelledby");
    if (labelledBy && typeof doc.getElementById === "function") {
      const joined = labelledBy
        .split(/\s+/)
        .map((refId) => collapseWhitespace(doc.getElementById(refId)?.innerText || doc.getElementById(refId)?.textContent))
        .filter(Boolean)
        .join(" ");
      if (joined) return joined.slice(0, 80);
    }

    return collapseWhitespace(
      el.getAttribute?.("aria-label") ||
        el.placeholder ||
        el.name ||
        el.id ||
        el.tagName?.toLowerCase() ||
        "field"
    ).slice(0, 80);
  }

  function isSensitiveField(el, label) {
    const inputType = String(el.type || "").toLowerCase();
    if (EXCLUDED_INPUT_TYPES.has(inputType)) {
      return true;
    }

    const autocomplete = String(el.getAttribute?.("autocomplete") || "").toLowerCase();
    if (EXCLUDED_AUTOCOMPLETE.has(autocomplete)) {
      return true;
    }

    const hintBlob = [label, el.name, el.id, el.placeholder].filter(Boolean).join(" ");
    return SENSITIVE_HINT_REGEX.test(hintBlob);
  }

  function scanFields(doc = document) {
    fieldRegistry.clear();
    const candidates = Array.from(
      doc.querySelectorAll('input, textarea, select, [contenteditable="true"], [contenteditable=""]')
    );

    const visibleEditable = candidates.filter((el) => {
      if (el.disabled || el.readOnly) return false;
      if (!isElementVisible(el)) return false;
      const label = getReadableLabel(el, doc);
      return !isSensitiveField(el, label);
    });

    return visibleEditable.map((el, idx) => {
      const uid = `pd_${idx}`;
      fieldRegistry.set(uid, el);
      const tag = String(el.tagName || "input").toLowerCase();
      const isContentEditable =
        el.isContentEditable === true ||
        el.getAttribute?.("contenteditable") === "true" ||
        el.getAttribute?.("contenteditable") === "";

      const metadata = {
        id: uid,
        tag: isContentEditable ? "contenteditable" : tag,
        type: tag === "input" ? String(el.type || "text").toLowerCase() : tag,
        label: getReadableLabel(el, doc),
        placeholder: collapseWhitespace(el.placeholder || "")
      };

      if (tag === "select" && el.options) {
        metadata.options = Array.from(el.options)
          .slice(0, 25)
          .map((opt) => ({
            value: String(opt.value ?? ""),
            text: collapseWhitespace(opt.textContent || opt.label || "")
          }));
      }

      return metadata;
    });
  }

  function setNativeValue(el, value) {
    if (!el) return;
    const strValue = String(value);
    const tag = String(el.tagName || "").toUpperCase();

    if (
      el.isContentEditable === true ||
      el.getAttribute?.("contenteditable") === "true" ||
      el.getAttribute?.("contenteditable") === ""
    ) {
      el.textContent = strValue;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }

    if (tag === "SELECT") {
      const options = Array.from(el.options || []);
      const exactOrTextMatch = options.find(
        (opt) =>
          opt.value === strValue ||
          collapseWhitespace(opt.textContent).toLowerCase() === collapseWhitespace(strValue).toLowerCase()
      );
      if (exactOrTextMatch) {
        el.value = exactOrTextMatch.value;
      } else {
        el.value = strValue;
      }
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }

    const proto =
      tag === "TEXTAREA" && typeof HTMLTextAreaElement !== "undefined"
        ? HTMLTextAreaElement.prototype
        : typeof HTMLInputElement !== "undefined"
          ? HTMLInputElement.prototype
          : null;

    const setter = proto ? Object.getOwnPropertyDescriptor(proto, "value")?.set : null;
    if (setter) {
      setter.call(el, strValue);
    } else {
      el.value = strValue;
    }

    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function applyOutline(el, outlineCss) {
    if (!el?.style) return;
    if (!originalOutlines.has(el)) {
      originalOutlines.set(el, el.style.outline || "");
    }
    el.style.outline = outlineCss;
  }

  function clearHighlights() {
    for (const [el, previous] of originalOutlines.entries()) {
      if (el?.style) {
        el.style.outline = previous;
      }
    }
    originalOutlines.clear();
  }

  function previewPlan(filled) {
    pendingPlan = Array.isArray(filled) ? filled : [];
    let count = 0;
    for (const item of pendingPlan) {
      const el = fieldRegistry.get(item.id);
      if (el) {
        applyOutline(el, "2px solid #f59e0b");
        count += 1;
      }
    }
    return count;
  }

  function applyPendingPlan(overrideFilled) {
    if (Array.isArray(overrideFilled)) {
      pendingPlan = overrideFilled;
    }
    let applied = 0;
    for (const item of pendingPlan) {
      const el = fieldRegistry.get(item.id);
      if (el && item.value != null) {
        setNativeValue(el, String(item.value));
        applyOutline(el, "2px solid #10b981");
        applied += 1;
      }
    }
    return applied;
  }

  if (typeof chrome !== "undefined" && chrome.runtime?.onMessage && !globalThis.__paniDoneInitialized) {
    globalThis.__paniDoneInitialized = true;

    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || typeof msg.type !== "string") {
        return false;
      }

      if (msg.type === "PD_PING") {
        sendResponse({ ok: true });
        return true;
      }

      if (msg.type === "PD_SCAN") {
        const fields = scanFields(document);
        sendResponse({
          ok: true,
          fields,
          pageTitle: document.title || "",
          pageUrl: location.href
        });
        return true;
      }

      if (msg.type === "PD_PREVIEW") {
        const count = previewPlan(msg.filled);
        sendResponse({ ok: true, count });
        return true;
      }

      if (msg.type === "PD_APPLY") {
        const applied = applyPendingPlan(msg.filled);
        sendResponse({ ok: true, applied });
        return true;
      }

      if (msg.type === "PD_CLEAR_HIGHLIGHTS") {
        clearHighlights();
        pendingPlan = [];
        sendResponse({ ok: true });
        return true;
      }

      return false;
    });
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      getReadableLabel,
      isSensitiveField,
      scanFields,
      setNativeValue,
      previewPlan,
      applyPendingPlan,
      clearHighlights
    };
  }
})();
