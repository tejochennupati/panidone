(() => {
  const EXCLUDED_INPUT_TYPES = new Set([
    "password",
    "hidden",
    "submit",
    "button",
    "file",
    "reset",
    "image",
    "checkbox",
    "radio",
    "range",
    "color"
  ]);

  const EXCLUDED_AUTOCOMPLETE = new Set([
    "current-password",
    "new-password",
    "one-time-code",
    "cc-number",
    "cc-csc",
    "cc-exp",
    "cc-exp-month",
    "cc-exp-year"
  ]);

  const SENSITIVE_HINT_REGEX =
    /(\bpassword\b|\bpasscode\b|\bpin\b|\botp\b|\bone[-_\s]?time\b|\baadhaar\b|\badhar\b|\bpan\s*(?:card|no|number)?\b|\bcvv\b|\bcvc\b|\bssn\b|\bpassport\b)/i;

  const fieldRegistry = new Map();
  const originalVisualState = new Map();
  const previousValues = new Map();
  let pendingPlan = [];

  function collapseWhitespace(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function isContentEditableElement(el) {
    if (!el) return false;
    return (
      el.isContentEditable === true ||
      el.getAttribute?.("contenteditable") === "true" ||
      el.getAttribute?.("contenteditable") === ""
    );
  }

  function isElementVisible(el) {
    if (!el || el.hidden || el.getAttribute?.("aria-hidden") === "true") {
      return false;
    }
    if (typeof getComputedStyle === "function") {
      try {
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") {
          return false;
        }
      } catch (_err) {
        // Ignore non-DOM mock elements in unit tests.
      }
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

  function extractLabelText(labelEl) {
    if (!labelEl) return "";
    if (Array.isArray(labelEl.childNodes) || (labelEl.childNodes && typeof labelEl.childNodes.length === "number")) {
      const parts = [];
      for (const node of Array.from(labelEl.childNodes)) {
        const tag = String(node.tagName || "").toUpperCase();
        if (["INPUT", "TEXTAREA", "SELECT"].includes(tag)) continue;
        parts.push(node.textContent || node.innerText || "");
      }
      const combined = collapseWhitespace(parts.join(" "));
      if (combined) return combined;
    }
    return collapseWhitespace(labelEl.innerText || labelEl.textContent);
  }

  function getReadableLabel(el, doc = document) {
    if (!el) return "";

    if (el.id && typeof doc.querySelector === "function") {
      const escapeFn =
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape
          : (s) => String(s).replace(/["\\]/g, "\\$&");
      const labelEl = doc.querySelector(`label[for="${escapeFn(el.id)}"]`);
      const text = extractLabelText(labelEl);
      if (text) return text.slice(0, 80);
    }

    if (typeof el.closest === "function") {
      const parentLabel = el.closest("label");
      const text = extractLabelText(parentLabel);
      if (text) return text.slice(0, 80);
    }

    const labelledBy = el.getAttribute?.("aria-labelledby");
    if (labelledBy && typeof doc.getElementById === "function") {
      const joined = labelledBy
        .split(/\s+/)
        .map((refId) => extractLabelText(doc.getElementById(refId)))
        .filter(Boolean)
        .join(" ");
      if (joined) return joined.slice(0, 80);
    }

    const ariaLabel = collapseWhitespace(el.getAttribute?.("aria-label"));
    if (ariaLabel) return ariaLabel.slice(0, 80);

    const prev = el.previousElementSibling;
    if (prev && ["LABEL", "SPAN", "P", "STRONG", "DT"].includes(String(prev.tagName || "").toUpperCase())) {
      const prevText = extractLabelText(prev);
      if (prevText) return prevText.slice(0, 80);
    }

    return collapseWhitespace(
      el.placeholder || el.name || el.id || el.tagName?.toLowerCase() || "field"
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
      const contentEditable = isContentEditableElement(el);

      const metadata = {
        id: uid,
        tag: contentEditable ? "contenteditable" : tag,
        type: tag === "input" ? String(el.type || "text").toLowerCase() : contentEditable ? "contenteditable" : tag,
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

  function getElementValue(el) {
    if (!el) return "";
    if (isContentEditableElement(el)) {
      return String(el.textContent ?? "");
    }
    return String(el.value ?? "");
  }

  function dispatchFrameworkEvents(el) {
    if (typeof el.dispatchEvent !== "function") return;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
  }

  function setNativeValue(el, value) {
    if (!el) return false;
    const strValue = String(value);
    const tag = String(el.tagName || "").toUpperCase();

    if (isContentEditableElement(el)) {
      el.textContent = strValue;
      dispatchFrameworkEvents(el);
      return true;
    }

    if (tag === "SELECT") {
      const options = Array.from(el.options || []);
      const normalized = collapseWhitespace(strValue).toLowerCase();
      const matched =
        options.find((opt) => opt.value === strValue) ||
        options.find((opt) => String(opt.value).toLowerCase() === normalized) ||
        options.find((opt) => collapseWhitespace(opt.textContent || opt.label).toLowerCase() === normalized);

      if (!matched && options.length > 0) {
        return false;
      }

      const targetVal = matched ? matched.value : strValue;
      const selectSetter =
        typeof HTMLSelectElement !== "undefined"
          ? Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set
          : null;
      if (selectSetter) selectSetter.call(el, targetVal);
      else el.value = targetVal;

      dispatchFrameworkEvents(el);
      return true;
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

    dispatchFrameworkEvents(el);
    return true;
  }

  function saveVisualState(el) {
    if (!el?.style || originalVisualState.has(el)) return;
    originalVisualState.set(el, {
      outline: el.style.outline || "",
      title: typeof el.title === "string" ? el.title : ""
    });
  }

  function markVisualState(el, { outline, status, title }) {
    if (!el?.style) return;
    saveVisualState(el);
    el.style.outline = outline;
    if (typeof el.setAttribute === "function") {
      el.setAttribute("data-panidone-status", status);
    }
    if (typeof title === "string") {
      el.title = title;
    }
  }

  function clearHighlights() {
    for (const [el, prev] of originalVisualState.entries()) {
      if (el?.style) {
        el.style.outline = prev.outline;
        el.title = prev.title;
      }
      if (typeof el?.removeAttribute === "function") {
        el.removeAttribute("data-panidone-status");
      }
    }
    originalVisualState.clear();
  }

  function previewPlan(filled) {
    clearHighlights();
    pendingPlan = Array.isArray(filled) ? filled : [];
    let count = 0;
    for (const item of pendingPlan) {
      const el = fieldRegistry.get(item.id);
      if (el) {
        markVisualState(el, {
          outline: "2px solid #f59e0b",
          status: "preview",
          title: `PaniDone preview: ${String(item.value ?? "")}`
        });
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
        if (!previousValues.has(item.id)) {
          previousValues.set(item.id, getElementValue(el));
        }
        const ok = setNativeValue(el, String(item.value));
        if (ok) {
          markVisualState(el, {
            outline: "2px solid #10b981",
            status: "applied",
            title: "PaniDone applied (use Undo Fill in popup to revert)"
          });
          applied += 1;
        }
      }
    }
    return applied;
  }

  function undoLastApply() {
    let undone = 0;
    const planById = new Map(pendingPlan.map((item) => [item.id, item]));

    for (const [id, prevValue] of previousValues.entries()) {
      const el = fieldRegistry.get(id);
      if (el) {
        setNativeValue(el, prevValue);
        const planned = planById.get(id);
        if (planned) {
          markVisualState(el, {
            outline: "2px solid #f59e0b",
            status: "preview",
            title: `PaniDone preview: ${String(planned.value ?? "")}`
          });
        }
        undone += 1;
      }
    }
    previousValues.clear();
    return undone;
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
        previousValues.clear();
        clearHighlights();
        pendingPlan = [];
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

      if (msg.type === "PD_UNDO") {
        const undone = undoLastApply();
        sendResponse({ ok: true, undone });
        return true;
      }

      if (msg.type === "PD_CLEAR_HIGHLIGHTS") {
        clearHighlights();
        previousValues.clear();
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
      undoLastApply,
      clearHighlights
    };
  }
})();
