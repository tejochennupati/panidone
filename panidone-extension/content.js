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
    /(\bpassword\b|\bpasscode\b|\bpassphrase\b|\bpwd\b|\bpin\b|\botp\b|\bone[-_\s]?time\b|\baadhaar\b|\badhar\b|\bgov(?:ernmen)?t\s*id\b|\bpan\s*(?:card|no|number)?\b|\bcvv\b|\bcvc\b|\bssn\b|\bpassport\b|\bbank\s*account\b|\brouting\s*(?:no|number)?\b|\bifsc\b|\bcredit\s*card\b|\bdebit\s*card\b|\btax\s*id\b|\b(?:api|secret|private)\s*key\b|\baccess\s*token\b|\bAIza[0-9A-Za-z_-]{20,}\b|\bsk-[A-Za-z0-9_-]{16,}\b|\bghp_[A-Za-z0-9]{20,}\b|\b\d{4}[-\s]\d{4}[-\s]\d{4}(?:[-\s]\d{4})?\b|\b\d{3}-\d{2}-\d{4}\b)/i;

  const fieldRegistry = new Map();
  const originalVisualState = new Map();
  const previousValues = new Map();
  let pendingPlan = [];

  function collapseWhitespace(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function isContentEditableElement(el) {
    if (!el) return false;
    const attr = el.getAttribute?.("contenteditable");
    return (
      el.isContentEditable === true ||
      attr === "true" ||
      attr === "" ||
      attr === "plaintext-only"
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

  function getReadableLabel(el, doc = typeof document !== "undefined" ? document : null) {
    if (!el) return "";

    if (el.id && typeof doc?.querySelector === "function") {
      const escapeFn =
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape
          : (s) => String(s).replace(/["\\]/g, "\\$&");
      const labelEl = doc.querySelector(`label[for="${escapeFn(el.id)}"]`);
      const text = extractLabelText(labelEl);
      if (text) return text.slice(0, 100);
    }

    if (typeof el.closest === "function") {
      const parentLabel = el.closest("label");
      const text = extractLabelText(parentLabel);
      if (text) return text.slice(0, 100);
    }

    const labelledBy = el.getAttribute?.("aria-labelledby");
    if (labelledBy && typeof doc?.getElementById === "function") {
      const joined = labelledBy
        .split(/\s+/)
        .map((refId) => extractLabelText(doc.getElementById(refId)))
        .filter(Boolean)
        .join(" ");
      if (joined) return joined.slice(0, 100);
    }

    const ariaLabel = collapseWhitespace(el.getAttribute?.("aria-label"));
    if (ariaLabel) return ariaLabel.slice(0, 100);

    const prev = el.previousElementSibling;
    if (prev && ["LABEL", "SPAN", "P", "STRONG", "DT"].includes(String(prev.tagName || "").toUpperCase())) {
      const prevText = extractLabelText(prev);
      if (prevText) return prevText.slice(0, 100);
    }

    if (typeof el.closest === "function") {
      const questionRoot = el.closest('[role="listitem"], .freebirdFormviewerComponentsQuestionBaseRoot');
      const heading = questionRoot?.querySelector?.('[role="heading"]');
      const headingText = extractLabelText(heading);
      if (headingText) return headingText.slice(0, 100);

      const fieldset = el.closest("fieldset");
      const legend = fieldset?.querySelector?.("legend");
      const legendText = extractLabelText(legend);
      if (legendText) return legendText.slice(0, 100);
    }

    return collapseWhitespace(
      el.placeholder || el.name || el.id || el.tagName?.toLowerCase() || "field"
    ).slice(0, 100);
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

  function isSecurityExcludedType(el) {
    const inputType = String(el.type || "").toLowerCase();
    if (inputType === "password") return true;
    const autocomplete = String(el.getAttribute?.("autocomplete") || "").toLowerCase();
    if (EXCLUDED_AUTOCOMPLETE.has(autocomplete)) return true;
    const hintBlob = [el.name, el.id, el.placeholder, el.getAttribute?.("aria-label")].filter(Boolean).join(" ");
    return SENSITIVE_HINT_REGEX.test(hintBlob);
  }

  function scanPageTelemetry(doc = document) {
    fieldRegistry.clear();
    const candidates = Array.from(
      new Set(
        doc.querySelectorAll(
          'input, textarea, select, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], [role="textbox"]'
        )
      )
    );

    const skippedSensitiveLabels = [];
    const visibleEditable = [];

    for (const el of candidates) {
      if (el.disabled || el.readOnly) continue;
      const tag = String(el.tagName || "").toLowerCase();
      if (
        el.getAttribute?.("role") === "textbox" &&
        !["input", "textarea"].includes(tag) &&
        !isContentEditableElement(el)
      ) {
        continue;
      }
      if (!isElementVisible(el)) continue;
      const label = getReadableLabel(el, doc);
      if (isSensitiveField(el, label)) {
        if (isSecurityExcludedType(el) || SENSITIVE_HINT_REGEX.test(label)) {
          skippedSensitiveLabels.push(label || "Sensitive field");
        }
        continue;
      }
      visibleEditable.push({ el, label });
    }

    const fields = visibleEditable.map(({ el, label }, idx) => {
      const uid = `pd_${idx}`;
      fieldRegistry.set(uid, el);
      const tag = String(el.tagName || "input").toLowerCase();
      const contentEditable = isContentEditableElement(el);
      const autocomplete = collapseWhitespace(el.getAttribute?.("autocomplete") || "");
      const required = Boolean(el.required || el.getAttribute?.("aria-required") === "true");

      const metadata = {
        id: uid,
        tag: contentEditable ? "contenteditable" : tag,
        type: tag === "input" ? String(el.type || "text").toLowerCase() : contentEditable ? "contenteditable" : tag,
        label,
        placeholder: collapseWhitespace(el.placeholder || ""),
        ...(autocomplete ? { autocomplete } : {}),
        ...(required ? { required } : {})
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

    const iframeCount = typeof doc.querySelectorAll === "function"
      ? Array.from(doc.querySelectorAll("iframe") || []).filter((f) => isElementVisible(f)).length
      : 0;

    return {
      fields,
      skippedSensitiveCount: skippedSensitiveLabels.length,
      skippedSensitiveLabels,
      iframeCount
    };
  }

  function scanFields(doc = document) {
    return scanPageTelemetry(doc).fields;
  }

  function getElementValue(el) {
    if (!el) return "";
    if (isContentEditableElement(el)) {
      return String(el.textContent ?? "");
    }
    return String(el.value ?? "");
  }

  function dispatchFrameworkEvents(el, prevValue = "") {
    if (el?._valueTracker && typeof el._valueTracker.setValue === "function") {
      el._valueTracker.setValue(String(prevValue));
    }
    if (typeof el.dispatchEvent !== "function") return;
    const inputEvt =
      typeof InputEvent === "function"
        ? new InputEvent("input", { bubbles: true, cancelable: true, data: getElementValue(el) })
        : new Event("input", { bubbles: true });
    el.dispatchEvent(inputEvt);
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
  }

  function setNativeValue(el, value) {
    if (!el || el.isConnected === false) return false;
    const strValue = String(value);
    const prevValue = getElementValue(el);
    const tag = String(el.tagName || "").toUpperCase();

    if (isContentEditableElement(el)) {
      el.textContent = strValue;
      dispatchFrameworkEvents(el, prevValue);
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

      dispatchFrameworkEvents(el, prevValue);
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

    dispatchFrameworkEvents(el, prevValue);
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
    const nextPlan = Array.isArray(filled) ? filled : [];
    const nextIds = new Set(nextPlan.map((item) => item?.id).filter(Boolean));
    for (const [id, prevValue] of Array.from(previousValues.entries())) {
      if (!nextIds.has(id)) {
        const el = fieldRegistry.get(id);
        if (el) setNativeValue(el, prevValue);
        previousValues.delete(id);
      }
    }
    pendingPlan = nextPlan;
    let count = 0;
    for (const item of pendingPlan) {
      const el = fieldRegistry.get(item.id);
      if (el && item.value != null) {
        const strVal = String(item.value);
        if (isSensitiveField(el, getReadableLabel(el)) || SENSITIVE_HINT_REGEX.test(strVal)) {
          continue;
        }
        if (!previousValues.has(item.id)) {
          previousValues.set(item.id, getElementValue(el));
        }
        setNativeValue(el, strVal);
        markVisualState(el, {
          outline: "2px solid #E09F1F",
          status: "preview",
          title: `PaniDone preview: ${strVal}`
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
        const targetVal = String(item.value);
        if (isSensitiveField(el, getReadableLabel(el)) || SENSITIVE_HINT_REGEX.test(targetVal)) {
          continue;
        }
        if (!previousValues.has(item.id)) {
          previousValues.set(item.id, getElementValue(el));
        }
        const ok =
          getElementValue(el) === targetVal ? true : setNativeValue(el, targetVal);
        if (ok) {
          markVisualState(el, {
            outline: "2px solid #2A7B6F",
            status: "applied",
            title: "PaniDone applied (use Undo in popup to revert)"
          });
          applied += 1;
        }
      }
    }
    return applied;
  }

  function revertAllToOriginalValues() {
    for (const [id, prevValue] of previousValues.entries()) {
      const el = fieldRegistry.get(id);
      if (el) {
        setNativeValue(el, prevValue);
      }
    }
    previousValues.clear();
  }

  function undoLastApply() {
    if (previousValues.size === 0) return 0;
    const snapshot = Array.from(previousValues.entries());
    const planById = new Map(pendingPlan.map((item) => [item.id, item]));
    const revertedIds = [];

    for (const [id, prevValue] of snapshot) {
      const el = fieldRegistry.get(id);
      if (!el) continue;
      const ok = setNativeValue(el, prevValue);
      if (!ok) {
        for (const revertedId of revertedIds) {
          const revertedEl = fieldRegistry.get(revertedId);
          const planned = planById.get(revertedId);
          if (revertedEl && planned?.value != null) {
            setNativeValue(revertedEl, String(planned.value));
          }
        }
        return 0;
      }
      revertedIds.push(id);
    }

    for (const id of revertedIds) {
      const el = fieldRegistry.get(id);
      const planned = planById.get(id);
      if (el && planned) {
        markVisualState(el, {
          outline: "2px solid #E09F1F",
          status: "preview",
          title: `PaniDone preview: ${String(planned.value ?? "")}`
        });
      } else if (el) {
        const orig = originalVisualState.get(id);
        if (el.style) {
          el.style.outline = orig ? orig.outline : "";
          el.title = orig ? orig.title : "";
        }
        el.removeAttribute?.("data-panidone-status");
      }
    }

    previousValues.clear();
    return revertedIds.length;
  }

  if (typeof chrome !== "undefined" && chrome.runtime?.onMessage && !globalThis.__paniDoneInitialized) {
    globalThis.__paniDoneInitialized = true;

    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (_sender?.id && chrome.runtime?.id && _sender.id !== chrome.runtime.id) {
        return false;
      }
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
        const telemetry = scanPageTelemetry(document);
        sendResponse({
          ok: true,
          ...telemetry,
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
        revertAllToOriginalValues();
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
      scanPageTelemetry,
      setNativeValue,
      previewPlan,
      applyPendingPlan,
      undoLastApply,
      clearHighlights,
      revertAllToOriginalValues
    };
  }
})();
