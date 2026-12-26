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
    /(\bpassword\b|\bpasscode\b|\bpin\b|\botp\b|\bone[-_\s]?time\b|\baadhaar\b|\badhar\b|\bgov(?:ernmen)?t\s*id\b|\bpan\s*(?:card|no|number)?\b|\bcvv\b|\bcvc\b|\bssn\b|\bpassport\b|\bbank\s*account\b)/i;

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

    if (typeof el.closest === "function") {
      const questionRoot = el.closest('[role="listitem"], .freebirdFormviewerComponentsQuestionBaseRoot');
      const heading = questionRoot?.querySelector?.('[role="heading"]');
      const headingText = extractLabelText(heading);
      if (headingText) return headingText.slice(0, 80);

      const fieldset = el.closest("fieldset");
      const legend = fieldset?.querySelector?.("legend");
      const legendText = extractLabelText(legend);
      if (legendText) return legendText.slice(0, 80);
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
      new Set(
        doc.querySelectorAll(
          'input, textarea, select, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], [role="textbox"]'
        )
      )
    );

    const visibleEditable = candidates.filter((el) => {
      if (el.disabled || el.readOnly) return false;
      const tag = String(el.tagName || "").toLowerCase();
      if (
        el.getAttribute?.("role") === "textbox" &&
        !["input", "textarea"].includes(tag) &&
        !isContentEditableElement(el)
      ) {
        return false;
      }
      if (!isElementVisible(el)) return false;
      const label = getReadableLabel(el, doc);
      return !isSensitiveField(el, label);
    });

    return visibleEditable.map((el, idx) => {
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
        label: getReadableLabel(el, doc),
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
    pendingPlan = Array.isArray(filled) ? filled : [];
    let count = 0;
    for (const item of pendingPlan) {
      const el = fieldRegistry.get(item.id);
      if (el) {
        markVisualState(el, {
          outline: "2px solid #E09F1F",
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
      }
    }

    previousValues.clear();
    return revertedIds.length;
  }

  const PET_TYPES = ["panda", "dog", "cat", "bear"];
  const PET_STATES = [
    "idle",
    "walking",
    "listening",
    "thinking",
    "reassuring",
    "happy",
    "sleeping"
  ];

  const PET_LABELS = {
    panda: "Cozy Panda",
    dog: "Playful Puppy",
    cat: "Cozy Kitty",
    bear: "Chubby Bear"
  };

  function moodToPetState(mood) {
    const m = String(mood || "").toLowerCase();
    if (m === "reassuring") return "reassuring";
    if (m === "happy" || m === "playful") return "happy";
    if (m === "focused") return "thinking";
    return "idle";
  }

  function parseCompanionVoiceCommand(transcript, hasActivePreview = false) {
    const clean = collapseWhitespace(transcript);
    if (!clean) {
      return { action: "empty", instruction: "" };
    }

    if (/\b(go\s+to\s+sleep|sleep|take\s+a\s+nap|rest|goodnight)\b/i.test(clean)) {
      return {
        action: "sleep",
        reply: "Okay, taking a nap—tap my house anytime!"
      };
    }

    if (/^(?:please\s+)?(?:undo|revert|put\s+it\s+back|cancel)[.!?,]*$/i.test(clean)) {
      return { action: "undo" };
    }

    if (
      hasActivePreview &&
      /^(?:please\s+)?(?:approve(?:\s+and\s+fill|\s+chesey|\s+chey)?|yes(?:\s+please)?|ok(?:ay)?|fill\s+it|do\s+it|chesey|chey|go\s+ahead)[.!?,]*$/i.test(
        clean
      )
    ) {
      return { action: "approve" };
    }

    return { action: "plan", instruction: clean };
  }

  function renderPetFaceSvg(pet, state, inHouse = false) {
    const safePet = PET_TYPES.includes(pet) ? pet : "panda";
    const isSleeping = state === "sleeping" || inHouse;
    const isHappy = state === "happy";
    const isReassuring = state === "reassuring";
    const isListening = state === "listening";
    const isThinking = state === "thinking";

    const eyesMarkup = isSleeping
      ? `<path d="M25 32 Q29 35 33 32" stroke="#182026" stroke-width="2.2" stroke-linecap="round" fill="none"/>
         <path d="M47 32 Q51 35 55 32" stroke="#182026" stroke-width="2.2" stroke-linecap="round" fill="none"/>`
      : isHappy
        ? `<path d="M25 32 Q29 27 33 32" stroke="#182026" stroke-width="2.4" stroke-linecap="round" fill="none"/>
           <path d="M47 32 Q51 27 55 32" stroke="#182026" stroke-width="2.4" stroke-linecap="round" fill="none"/>`
        : `<circle cx="29" cy="31" r="3.2" fill="#182026"/><circle cx="30" cy="29.8" r="1.1" fill="#FCFBF8"/>
           <circle cx="51" cy="31" r="3.2" fill="#182026"/><circle cx="52" cy="29.8" r="1.1" fill="#FCFBF8"/>`;

    const blushOpacity = isReassuring || isHappy ? "0.55" : "0.28";
    const mouthMarkup = isReassuring
      ? `<path d="M36 41 Q40 43.5 44 41" stroke="#182026" stroke-width="2.1" stroke-linecap="round" fill="none"/>`
      : isHappy
        ? `<path d="M34 39 Q40 46 46 39" stroke="#182026" stroke-width="2.2" stroke-linecap="round" fill="none"/>`
        : `<path d="M36 40 Q40 43.5 44 40" stroke="#182026" stroke-width="2" stroke-linecap="round" fill="none"/>`;

    const extras = isListening
      ? `<circle cx="40" cy="34" r="31" fill="none" stroke="#D95D39" stroke-width="2" stroke-dasharray="5 4" opacity="0.8"/>`
      : isThinking
        ? `<circle cx="67" cy="14" r="2.6" fill="#E09F1F"/><circle cx="73" cy="9" r="3.4" fill="#D95D39"/>`
        : isHappy
          ? `<path d="M12 16 L14 11 L16 16 L21 18 L16 20 L14 25 L12 20 L7 18 Z" fill="#E09F1F"/>
             <path d="M66 13 L67.5 9.5 L69 13 L72.5 14.5 L69 16 L67.5 19.5 L66 16 L62.5 14.5 Z" fill="#2A7B6F"/>`
          : "";

    if (safePet === "dog") {
      return `${extras}
        <ellipse cx="17" cy="31" rx="7" ry="13" transform="rotate(14 17 31)" fill="#B8763E" stroke="#182026" stroke-width="2.2"/>
        <ellipse cx="63" cy="31" rx="7" ry="13" transform="rotate(-14 63 31)" fill="#B8763E" stroke="#182026" stroke-width="2.2"/>
        <ellipse cx="40" cy="35" rx="22" ry="20" fill="#E6B27A" stroke="#182026" stroke-width="2.4"/>
        <ellipse cx="40" cy="40" rx="13" ry="10" fill="#FCFBF8"/>
        <ellipse cx="24" cy="37" rx="4.5" ry="2.6" fill="#D95D39" opacity="${blushOpacity}"/>
        <ellipse cx="56" cy="37" rx="4.5" ry="2.6" fill="#D95D39" opacity="${blushOpacity}"/>
        ${eyesMarkup}
        <ellipse cx="40" cy="36" rx="4.2" ry="2.8" fill="#182026"/>
        ${mouthMarkup}
        ${inHouse ? "" : '<path d="M27 54 Q40 60 53 54" stroke="#D95D39" stroke-width="4.5" stroke-linecap="round" fill="none"/>'}`;
    }

    if (safePet === "cat") {
      return `${extras}
        <polygon points="18,26 21,9 34,20" fill="#F2C58D" stroke="#182026" stroke-width="2.3" stroke-linejoin="round"/>
        <polygon points="62,26 59,9 46,20" fill="#F2C58D" stroke="#182026" stroke-width="2.3" stroke-linejoin="round"/>
        <polygon points="22,22 23,13 31,19" fill="#E8998D"/>
        <polygon points="58,22 57,13 49,19" fill="#E8998D"/>
        <ellipse cx="40" cy="36" rx="22" ry="19" fill="#F8DEC0" stroke="#182026" stroke-width="2.4"/>
        <path d="M36 18 L36 23 M40 17 L40 23 M44 18 L44 23" stroke="#C88A52" stroke-width="2.2" stroke-linecap="round"/>
        <path d="M15 35 L23 36 M15 39 L23 39 M65 35 L57 36 M65 39 L57 39" stroke="#182026" stroke-width="1.6" stroke-linecap="round"/>
        <ellipse cx="24" cy="38" rx="4.2" ry="2.5" fill="#D95D39" opacity="${blushOpacity}"/>
        <ellipse cx="56" cy="38" rx="4.2" ry="2.5" fill="#D95D39" opacity="${blushOpacity}"/>
        ${eyesMarkup}
        <polygon points="37,35 43,35 40,38.5" fill="#D95D39"/>
        ${mouthMarkup}`;
    }

    if (safePet === "bear") {
      return `${extras}
        <circle cx="21" cy="18" r="8" fill="#9A6B4C" stroke="#182026" stroke-width="2.3"/>
        <circle cx="59" cy="18" r="8" fill="#9A6B4C" stroke="#182026" stroke-width="2.3"/>
        <circle cx="21" cy="18" r="4" fill="#E8C39E"/>
        <circle cx="59" cy="18" r="4" fill="#E8C39E"/>
        <ellipse cx="40" cy="36" rx="23" ry="20" fill="#B07E5B" stroke="#182026" stroke-width="2.4"/>
        <ellipse cx="40" cy="40" rx="11" ry="8.5" fill="#F2D7B6"/>
        <ellipse cx="24" cy="37" rx="4.5" ry="2.6" fill="#D95D39" opacity="${blushOpacity}"/>
        <ellipse cx="56" cy="37" rx="4.5" ry="2.6" fill="#D95D39" opacity="${blushOpacity}"/>
        ${eyesMarkup}
        <ellipse cx="40" cy="36.5" rx="4" ry="2.7" fill="#182026"/>
        ${mouthMarkup}
        ${inHouse ? "" : '<path d="M27 55 Q40 60 53 55" stroke="#2A7B6F" stroke-width="4.5" stroke-linecap="round" fill="none"/>'}`;
    }

    // Default: Cozy Panda
    const pandaEyes = isSleeping
      ? `<path d="M25 32 Q29 35 33 32" stroke="#FCFBF8" stroke-width="2.2" stroke-linecap="round" fill="none"/>
         <path d="M47 32 Q51 35 55 32" stroke="#FCFBF8" stroke-width="2.2" stroke-linecap="round" fill="none"/>`
      : isHappy
        ? `<path d="M25 32 Q29 27 33 32" stroke="#FCFBF8" stroke-width="2.3" stroke-linecap="round" fill="none"/>
           <path d="M47 32 Q51 27 55 32" stroke="#FCFBF8" stroke-width="2.3" stroke-linecap="round" fill="none"/>`
        : `<circle cx="29.5" cy="31" r="2.7" fill="#FCFBF8"/><circle cx="30.2" cy="30" r="1" fill="#182026"/>
           <circle cx="50.5" cy="31" r="2.7" fill="#FCFBF8"/><circle cx="51.2" cy="30" r="1" fill="#182026"/>`;

    return `${extras}
      <circle cx="21" cy="18" r="8" fill="#182026"/>
      <circle cx="59" cy="18" r="8" fill="#182026"/>
      <ellipse cx="40" cy="35" rx="23" ry="20" fill="#FCFBF8" stroke="#182026" stroke-width="2.4"/>
      <ellipse cx="29.5" cy="32" rx="6.5" ry="7.8" transform="rotate(-14 29.5 32)" fill="#182026"/>
      <ellipse cx="50.5" cy="32" rx="6.5" ry="7.8" transform="rotate(14 50.5 32)" fill="#182026"/>
      ${pandaEyes}
      <ellipse cx="22" cy="38" rx="4.2" ry="2.4" fill="#D95D39" opacity="${blushOpacity}"/>
      <ellipse cx="58" cy="38" rx="4.2" ry="2.4" fill="#D95D39" opacity="${blushOpacity}"/>
      <ellipse cx="40" cy="37" rx="3.6" ry="2.3" fill="#182026"/>
      ${mouthMarkup}
      ${inHouse ? "" : '<path d="M27 54 Q40 60 53 54" stroke="#D95D39" stroke-width="4.5" stroke-linecap="round" fill="none"/>'}`;
  }

  function getPetSvgMarkup(pet = "panda", state = "idle") {
    const safePet = PET_TYPES.includes(pet) ? pet : "panda";
    const safeState = PET_STATES.includes(state) ? state : "idle";

    if (safeState === "sleeping") {
      return `
        <svg viewBox="0 0 92 86" width="84" height="78" aria-label="${PET_LABELS[safePet]} sleeping in Pet House">
          <ellipse cx="46" cy="79" rx="36" ry="5" fill="rgba(24,32,38,0.16)"/>
          <rect x="14" y="34" width="64" height="44" rx="8" fill="#FCFBF8" stroke="#182026" stroke-width="2.6"/>
          <polygon points="8,37 46,10 84,37" fill="#D95D39" stroke="#182026" stroke-width="2.6" stroke-linejoin="round"/>
          <path d="M26 78 L26 52 A20 20 0 0 1 66 52 L66 78 Z" fill="#EFEAE0" stroke="#182026" stroke-width="2.2"/>
          <g transform="translate(22, 34) scale(0.6)">
            ${renderPetFaceSvg(safePet, "sleeping", true)}
          </g>
          <text class="pd-zzz" x="66" y="22" font-family="Georgia, serif" font-size="13" font-weight="700" fill="#2A7B6F">Zzz</text>
        </svg>
      `.trim();
    }

    const bodyFill =
      safePet === "dog"
        ? "#E6B27A"
        : safePet === "cat"
          ? "#F8DEC0"
          : safePet === "bear"
            ? "#B07E5B"
            : "#FCFBF8";

    return `
      <svg viewBox="0 0 80 76" width="76" height="72" aria-label="${PET_LABELS[safePet]} companion (${safeState})">
        <ellipse cx="40" cy="71" rx="22" ry="4" fill="rgba(24,32,38,0.15)"/>
        <ellipse cx="40" cy="56" rx="18" ry="14" fill="${bodyFill}" stroke="#182026" stroke-width="2.4"/>
        ${renderPetFaceSvg(safePet, safeState, false)}
      </svg>
    `.trim();
  }

  function buildCompanionStyles() {
    return `
      :host { all: initial; }
      * { box-sizing: border-box; font-family: "Segoe UI", system-ui, -apple-system, sans-serif; }
      .pd-stage {
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 2147483647;
      }
      .pd-dock {
        position: fixed;
        right: 24px;
        bottom: 18px;
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 10px;
        pointer-events: none;
        transition: right 1.8s ease-in-out, bottom 0.3s ease;
      }
      .pd-dock.is-dragging { transition: none; }
      .pd-bubble {
        pointer-events: auto;
        width: 304px;
        background: #FCFBF8;
        color: #182026;
        border: 1.5px solid #DDD5C7;
        border-radius: 16px;
        padding: 12px;
        box-shadow: 0 18px 40px rgba(24, 32, 38, 0.16);
        display: flex;
        flex-direction: column;
        gap: 9px;
      }
      .pd-bubble.hidden { display: none; }
      .pd-b-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
      }
      .pd-b-title {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-family: Georgia, serif;
        font-size: 13px;
        font-weight: 700;
        color: #182026;
      }
      .pd-dot {
        width: 8px;
        height: 8px;
        border-radius: 999px;
        background: #D95D39;
      }
      .pd-dot.mood-happy { background: #2A7B6F; }
      .pd-dot.mood-reassuring { background: #E09F1F; }
      .pd-dot.mood-focused { background: #182026; }
      .pd-close {
        appearance: none;
        border: none;
        background: #EFEAE0;
        color: #52606D;
        width: 22px;
        height: 22px;
        border-radius: 999px;
        cursor: pointer;
        font-size: 13px;
        line-height: 1;
      }
      .pd-line {
        margin: 0;
        font-size: 12.5px;
        line-height: 1.4;
        color: #182026;
        background: #F6F3EC;
        border: 1px solid #DDD5C7;
        border-radius: 10px;
        padding: 8px 10px;
      }
      .pd-stt-status {
        margin: 0;
        font-size: 11px;
        line-height: 1.3;
        color: #8A5A00;
        padding: 0 2px;
      }
      .pd-stt-status.hidden, .pd-preview-box.hidden { display: none; }
      .pd-preview-box {
        background: #FFFDF8;
        border: 1px solid #E09F1F;
        border-radius: 10px;
        padding: 7px 9px;
        max-height: 120px;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .pd-preview-box.is-applied {
        border-color: #2A7B6F;
        background: #F4FAF8;
      }
      .pd-preview-title {
        font-size: 10.5px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.03em;
        color: #754E00;
        margin-bottom: 2px;
      }
      .pd-preview-box.is-applied .pd-preview-title { color: #2A7B6F; }
      .pd-diff-row {
        display: flex;
        align-items: baseline;
        gap: 5px;
        font-size: 11.5px;
        line-height: 1.35;
      }
      .pd-diff-lbl {
        font-weight: 700;
        color: #182026;
        flex-shrink: 0;
        max-width: 108px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .pd-diff-arrow { color: #D95D39; font-weight: 700; flex-shrink: 0; }
      .pd-diff-val {
        color: #52606D;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .pd-diff-skip {
        margin-top: 2px;
        padding-top: 4px;
        border-top: 1px dashed #DDD5C7;
        font-size: 10.5px;
        color: #8A5A00;
      }
      .pd-input-row {
        display: flex;
        gap: 6px;
        align-items: center;
      }
      .pd-input {
        flex: 1;
        min-width: 0;
        background: #F6F3EC;
        color: #182026;
        border: 1px solid #DDD5C7;
        border-radius: 8px;
        padding: 6px 8px;
        font-size: 12px;
      }
      .pd-input:focus { outline: 2px solid #D95D39; outline-offset: 1px; }
      .pd-btn-row {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      .pd-btn {
        appearance: none;
        border: 1px solid #DDD5C7;
        background: #EFEAE0;
        color: #182026;
        border-radius: 8px;
        padding: 5px 9px;
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
      }
      .pd-btn:hover:not(:disabled) { border-color: #D95D39; }
      .pd-btn:disabled { opacity: 0.45; cursor: not-allowed; }
      .pd-btn-mic { background: #FCFBF8; border-color: #D95D39; color: #D95D39; }
      .pd-btn-mic.recording { background: #D95D39; color: #FCFBF8; }
      .pd-btn-hf { font-size: 10.5px; padding: 3px 7px; border-radius: 999px; }
      .pd-btn-hf.active { background: #2A7B6F; color: #FCFBF8; border-color: #2A7B6F; }
      .pd-btn-approve { background: #2A7B6F; color: #FCFBF8; border-color: #2A7B6F; flex: 1; }
      .pd-btn-primary { background: #D95D39; color: #FCFBF8; border-color: #D95D39; }
      .pd-pet-btn {
        pointer-events: auto;
        appearance: none;
        border: none;
        background: transparent;
        padding: 0;
        cursor: grab;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        filter: drop-shadow(0 8px 18px rgba(24, 32, 38, 0.16));
        animation: pd-breathe 3.2s ease-in-out infinite;
      }
      .pd-pet-btn:active { cursor: grabbing; }
      .pd-pet-btn.state-walking { animation: pd-walk 0.6s ease-in-out infinite; }
      .pd-pet-btn.state-happy { animation: pd-hop 0.55s ease-in-out infinite; }
      .pd-pet-btn.state-listening { animation: pd-tilt 1.4s ease-in-out infinite; }
      .pd-pet-btn.state-thinking { animation: pd-nod 1s ease-in-out infinite; }
      .pd-pet-btn.state-sleeping { cursor: pointer; animation: pd-breathe 4.4s ease-in-out infinite; }
      .pd-zzz { animation: pd-zzz-float 2.4s ease-in-out infinite; }
      @keyframes pd-breathe { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-3px); } }
      @keyframes pd-walk { 0%,100% { transform: translateY(0) rotate(-2deg); } 50% { transform: translateY(-5px) rotate(2deg); } }
      @keyframes pd-hop { 0%,100% { transform: translateY(0) scale(1); } 50% { transform: translateY(-9px) scale(1.04); } }
      @keyframes pd-tilt { 0%,100% { transform: rotate(-4deg); } 50% { transform: rotate(4deg); } }
      @keyframes pd-nod { 0%,100% { transform: translateY(0); } 50% { transform: translateY(2px); } }
      @keyframes pd-zzz-float { 0%,100% { opacity: 0.45; transform: translateY(0); } 50% { opacity: 1; transform: translateY(-4px); } }
    `;
  }

  let companionCtrl = null;

  function mountCompanionOverlay(doc = typeof document !== "undefined" ? document : null, initialPrefs = {}, runtime = typeof chrome !== "undefined" ? chrome.runtime : null) {
    if (!doc || typeof doc.createElement !== "function" || !doc.body) {
      return null;
    }

    const existing = doc.getElementById("panidone-companion-root");
    if (existing && companionCtrl) {
      companionCtrl.applyPrefs(initialPrefs);
      return companionCtrl;
    }

    // Remove any stale companion hosts left over from a prior extension reload.
    if (typeof doc.querySelectorAll === "function") {
      for (const staleHost of Array.from(doc.querySelectorAll("#panidone-companion-root"))) {
        staleHost.remove?.();
      }
    } else if (existing?.remove) {
      existing.remove();
    }
    companionCtrl?.destroy?.();

    const host = doc.createElement("div");
    host.id = "panidone-companion-root";
    host.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647;";
    const shadow = host.attachShadow({ mode: "open" });

    const styleEl = doc.createElement("style");
    styleEl.textContent = buildCompanionStyles();

    const stage = doc.createElement("div");
    stage.className = "pd-stage";

    const dock = doc.createElement("div");
    dock.className = "pd-dock";

    const bubble = doc.createElement("div");
    bubble.className = "pd-bubble hidden";

    const head = doc.createElement("div");
    head.className = "pd-b-head";
    const titleSpan = doc.createElement("span");
    titleSpan.className = "pd-b-title";
    const dot = doc.createElement("span");
    dot.className = "pd-dot";
    const titleText = doc.createElement("span");
    titleText.textContent = "Cozy Panda";
    titleSpan.append(dot, titleText);

    const closeBtn = doc.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "pd-close";
    closeBtn.textContent = "×";
    closeBtn.title = "Minimize bubble";

    const handsFreeBtn = doc.createElement("button");
    handsFreeBtn.type = "button";
    handsFreeBtn.className = "pd-btn pd-btn-hf active";
    handsFreeBtn.textContent = "🎙️ Hands-Free";
    handsFreeBtn.title = "Toggle single-tap hands-free voice loop";

    const headActions = doc.createElement("div");
    headActions.style.cssText = "display:flex;align-items:center;gap:5px;";
    headActions.append(handsFreeBtn, closeBtn);
    head.append(titleSpan, headActions);

    const lineEl = doc.createElement("p");
    lineEl.className = "pd-line";
    lineEl.textContent = "Hey! Ela unnav? Page scan chesa — emaina form fill cheddama?";

    const previewBoxEl = doc.createElement("div");
    previewBoxEl.className = "pd-preview-box hidden";

    const inputRow = doc.createElement("div");
    inputRow.className = "pd-input-row";
    const micBtn = doc.createElement("button");
    micBtn.type = "button";
    micBtn.className = "pd-btn pd-btn-mic";
    micBtn.textContent = "🎤";
    micBtn.title = "Speak with Saaras";
    const textInput = doc.createElement("input");
    textInput.type = "text";
    textInput.className = "pd-input";
    textInput.placeholder = "Add note or command...";
    const goBtn = doc.createElement("button");
    goBtn.type = "button";
    goBtn.className = "pd-btn pd-btn-primary";
    goBtn.textContent = "Go";
    inputRow.append(micBtn, textInput, goBtn);

    const sttStatusEl = doc.createElement("p");
    sttStatusEl.className = "pd-stt-status hidden";

    const btnRow = doc.createElement("div");
    btnRow.className = "pd-btn-row";
    const approveBtn = doc.createElement("button");
    approveBtn.type = "button";
    approveBtn.className = "pd-btn pd-btn-approve";
    approveBtn.textContent = "Approve & Fill";
    approveBtn.disabled = true;

    const undoBtn = doc.createElement("button");
    undoBtn.type = "button";
    undoBtn.className = "pd-btn";
    undoBtn.textContent = "Undo";
    undoBtn.disabled = true;

    const sleepBtn = doc.createElement("button");
    sleepBtn.type = "button";
    sleepBtn.className = "pd-btn";
    sleepBtn.textContent = "💤 Sleep";

    const panelBtn = doc.createElement("button");
    panelBtn.type = "button";
    panelBtn.className = "pd-btn";
    panelBtn.textContent = "⚙️ Panel";

    btnRow.append(approveBtn, undoBtn, sleepBtn, panelBtn);
    bubble.append(head, lineEl, previewBoxEl, inputRow, sttStatusEl, btnRow);

    const petBtn = doc.createElement("button");
    petBtn.type = "button";
    petBtn.className = "pd-pet-btn state-idle";
    petBtn.title = "PaniDone Companion (drag to move, click to talk)";

    dock.append(bubble, petBtn);
    stage.append(dock);
    shadow.append(styleEl, stage);
    doc.body.appendChild(host);

    const state = {
      pet: PET_TYPES.includes(initialPrefs.resolvedPet || initialPrefs.selectedPet)
        ? initialPrefs.resolvedPet || initialPrefs.selectedPet
        : "panda",
      petState: initialPrefs.petSleeping ? "sleeping" : "idle",
      mood: "cozy",
      sleeping: Boolean(initialPrefs.petSleeping),
      enabled: initialPrefs.companionEnabled !== false,
      voiceReadbackEnabled: initialPrefs.voiceReadbackEnabled !== false,
      autoGreetEnabled: Boolean(initialPrefs.autoGreetEnabled),
      greetingName: String(initialPrefs.greetingName || "").trim(),
      handsFree: true,
      planningInFlight: false,
      bubbleOpen: false,
      hovered: false,
      dragging: false,
      dragMoved: false,
      roamRight: 24,
      recorder: null,
      stream: null,
      chunks: [],
      missingFields: [],
      appliedState: false
    };

    function renderPreviewBox() {
      const hasItems = pendingPlan.length > 0 || state.missingFields.length > 0;
      previewBoxEl.classList.toggle("hidden", !hasItems);
      previewBoxEl.classList.toggle("is-applied", state.appliedState && pendingPlan.length > 0);
      previewBoxEl.textContent = "";
      if (!hasItems) return;

      const cardTitle = doc.createElement("div");
      cardTitle.className = "pd-preview-title";
      cardTitle.textContent =
        state.appliedState && pendingPlan.length > 0
          ? `Applied Changes (${pendingPlan.length})`
          : `Proposed Changes (${pendingPlan.length})`;
      previewBoxEl.appendChild(cardTitle);

      for (const item of pendingPlan.slice(0, 6)) {
        const row = doc.createElement("div");
        row.className = "pd-diff-row";
        const lbl = doc.createElement("span");
        lbl.className = "pd-diff-lbl";
        lbl.textContent = String(item.label || item.id || "Field");
        const arrow = doc.createElement("span");
        arrow.className = "pd-diff-arrow";
        arrow.textContent = "→";
        const val = doc.createElement("span");
        val.className = "pd-diff-val";
        val.textContent = String(item.value ?? "");
        row.append(lbl, arrow, val);
        previewBoxEl.appendChild(row);
      }
      if (pendingPlan.length > 6) {
        const more = doc.createElement("div");
        more.className = "pd-diff-skip";
        more.textContent = `+${pendingPlan.length - 6} more ready to fill`;
        previewBoxEl.appendChild(more);
      }
      if (state.missingFields.length > 0) {
        const skip = doc.createElement("div");
        skip.className = "pd-diff-skip";
        const labels = state.missingFields
          .slice(0, 4)
          .map((m) => m.label || m.id)
          .join(", ");
        const extra = state.missingFields.length > 4 ? ` +${state.missingFields.length - 4}` : "";
        skip.textContent = `Skipped / missing: ${labels}${extra}`;
        previewBoxEl.appendChild(skip);
      }
    }

    function render() {
      host.style.display = state.enabled ? "block" : "none";
      const visualState = state.sleeping ? "sleeping" : state.petState;
      petBtn.className = `pd-pet-btn state-${visualState}`;
      petBtn.innerHTML = getPetSvgMarkup(state.pet, visualState);
      titleText.textContent = PET_LABELS[state.pet] || "Cozy Panda";
      dot.className = `pd-dot mood-${state.mood}`;
      bubble.classList.toggle("hidden", !state.bubbleOpen || state.sleeping);
      handsFreeBtn.classList.toggle("active", state.handsFree);
      handsFreeBtn.textContent = state.handsFree ? "🎙️ Hands-Free" : "🎙️ Manual";
      approveBtn.disabled = pendingPlan.length === 0;
      undoBtn.disabled = previousValues.size === 0;
      renderPreviewBox();
    }

    function setSttStatus(text = "") {
      const clean = String(text || "").trim();
      sttStatusEl.textContent = clean;
      sttStatusEl.classList.toggle("hidden", !clean);
    }

    function setBubbleLine(text, mood = "cozy") {
      state.mood = mood;
      lineEl.textContent = String(text || "");
      if (!state.sleeping) {
        state.petState = moodToPetState(mood);
      }
      render();
    }

    async function speakGently(text) {
      if (!state.voiceReadbackEnabled || !text) return;
      try {
        if (runtime?.sendMessage) {
          const tts = await runtime.sendMessage({ type: "PD_VOICE_TTS", text });
          if (tts?.ok && tts.audioDataUrl && typeof Audio !== "undefined") {
            const player = new Audio(tts.audioDataUrl);
            await player.play();
            return;
          }
        }
      } catch (_err) {
        // Fall through to browser speech synthesis.
      }
      if (typeof window !== "undefined" && window.speechSynthesis && typeof SpeechSynthesisUtterance !== "undefined") {
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
      }
    }

    async function syncSleepPref(sleeping) {
      state.sleeping = Boolean(sleeping);
      if (state.sleeping) {
        state.bubbleOpen = false;
        state.petState = "sleeping";
        dock.style.right = "24px";
        dock.style.bottom = "18px";
        dock.style.left = "";
        dock.style.top = "";
      } else {
        state.petState = "idle";
      }
      render();
      try {
        await runtime?.sendMessage?.({
          type: "PD_SET_COMPANION_PREFS",
          petSleeping: state.sleeping
        });
      } catch (_err) {
        // Ignore preference persistence errors in offline/mock contexts.
      }
    }

    async function runCompanionPlan(instruction = "") {
      if (state.planningInFlight) return;
      state.planningInFlight = true;
      state.bubbleOpen = true;
      state.petState = "thinking";
      setBubbleLine("Chustunnanu... form scan chestunnanu.", "focused");

      const fields = scanFields(doc);
      if (fields.length === 0) {
        state.planningInFlight = false;
        setBubbleLine("Ee page lo editable non-sensitive fields levu.", "reassuring");
        return;
      }

      if (!runtime?.sendMessage) {
        state.planningInFlight = false;
        setBubbleLine(`${fields.length} field(s) dorikayi — PaniDone popup open cheyyi.`, "cozy");
        return;
      }

      try {
        const res = await runtime.sendMessage({
          type: "PD_PLAN_FILL",
          fields,
          gapInstruction: instruction,
          situation: fields.length >= 6 ? "long-form" : "standard"
        });
        if (!res?.ok || !res.plan) {
          throw new Error(res?.error || "Planning failed.");
        }
        const plan = res.plan;
        state.appliedState = false;
        const fieldLabelById = new Map(fields.map((f) => [f.id, f.label || f.id]));
        const rawFilled = Array.isArray(plan.fills) ? plan.fills : plan.filled || [];
        const enrichedFilled = rawFilled.map((item) => ({
          ...item,
          label: item.label || fieldLabelById.get(item.id) || item.id
        }));
        state.missingFields = Array.isArray(plan.missing) ? plan.missing : [];
        previewPlan(enrichedFilled);
        const baseReply = plan.companionLine || plan.voice_summary || `${pendingPlan.length} fields ready chesanu — approve cheyana?`;
        setSttStatus(
          res.source === "fallback-local" ? "Local Vault mode lo ready chesanu." : ""
        );
        setBubbleLine(baseReply, plan.companionMood || "cozy");
        speakGently(baseReply).catch(() => {});
      } catch (_err) {
        setSttStatus("Voice konchem catch avvaledu — malli cheppu leda pakkana note lo rayi.");
        setBubbleLine("Chinna hiccup vachindi, malli try cheddam.", "reassuring");
      } finally {
        state.planningInFlight = false;
      }
    }

    function runCompanionApprove() {
      const applied = applyPendingPlan();
      state.appliedState = applied > 0;
      const msg =
        applied > 0
          ? "Done! Set chesesa, okasari chudu."
          : "Mundhu 🎤 nokki cheppu leda note lo rayi!";
      setBubbleLine(msg, applied > 0 ? "happy" : "reassuring");
      if (applied > 0) {
        speakGently(msg).catch(() => {});
      }
      return applied;
    }

    function runCompanionUndo() {
      const undone = undoLastApply();
      state.appliedState = false;
      const msg =
        undone > 0
          ? "Venakki teesesa."
          : "Ippudu undo cheyadaniki em ledu.";
      setBubbleLine(msg, "reassuring");
      if (undone > 0) {
        speakGently(msg).catch(() => {});
      }
      return undone;
    }

    async function handleVoiceOrTextCommand(rawText, { fromVoice = false } = {}) {
      const parsed = parseCompanionVoiceCommand(rawText, pendingPlan.length > 0);
      if (parsed.action === "empty") {
        if (fromVoice) {
          state.petState = "idle";
          setSttStatus("Voice konchem catch avvaledu — malli cheppu leda pakkana note lo rayi.");
          render();
          return;
        }
        await runCompanionPlan("");
        return;
      }
      if (parsed.action === "sleep") {
        setBubbleLine(parsed.reply, "cozy");
        speakGently(parsed.reply).catch(() => {});
        await syncSleepPref(true);
        return;
      }
      if (parsed.action === "approve") {
        runCompanionApprove();
        return;
      }
      if (parsed.action === "undo") {
        runCompanionUndo();
        return;
      }
      await runCompanionPlan(parsed.instruction);
    }

    async function blobToBase64(blob) {
      const buf = await blob.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      return btoa(bin);
    }

    let silencePoll = null;
    let maxRecordTimer = null;
    let audioCtx = null;

    function stopMicStream() {
      if (silencePoll) {
        clearInterval(silencePoll);
        silencePoll = null;
      }
      if (maxRecordTimer) {
        clearTimeout(maxRecordTimer);
        maxRecordTimer = null;
      }
      if (audioCtx) {
        audioCtx.close?.().catch(() => {});
        audioCtx = null;
      }
      if (state.recorder && state.recorder.state !== "inactive") {
        state.recorder.stop();
      }
      if (state.stream) {
        for (const t of state.stream.getTracks()) t.stop();
        state.stream = null;
      }
      micBtn.textContent = "🎤";
      micBtn.classList.remove("recording");
    }

    async function startHandsFreeMic() {
      if (state.recorder && state.recorder.state === "recording") {
        stopMicStream();
        return;
      }
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        setSttStatus("Mic ikkada ledu — kindha type chesi Go nokkey.");
        return;
      }
      try {
        state.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        state.chunks = [];
        const preferredMime =
          typeof MediaRecorder.isTypeSupported === "function" && MediaRecorder.isTypeSupported("audio/webm")
            ? "audio/webm"
            : "";
        state.recorder = preferredMime
          ? new MediaRecorder(state.stream, { mimeType: preferredMime })
          : new MediaRecorder(state.stream);
        state.recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) state.chunks.push(e.data);
        };
        state.recorder.onstop = async () => {
          const mimeType = (state.recorder?.mimeType || preferredMime || "audio/webm").split(";")[0].trim();
          const blob = new Blob(state.chunks, { type: mimeType });
          state.chunks = [];
          state.recorder = null;
          if (!runtime?.sendMessage) return;
          if (blob.size < 128) {
            state.petState = "idle";
            setSttStatus("Voice konchem catch avvaledu — malli cheppu leda pakkana note lo rayi.");
            render();
            return;
          }
          state.petState = "thinking";
          setSttStatus("Saaras vintundi...");
          render();
          try {
            const audioBase64 = await blobToBase64(blob);
            const stt = await runtime.sendMessage({
              type: "PD_VOICE_STT",
              audioBase64,
              mimeType,
              fileName: "companion-voice.webm"
            });
            const transcript = String(stt?.transcript || "").trim();
            if (!stt?.ok || !transcript) {
              state.petState = "idle";
              setSttStatus("Voice konchem catch avvaledu — malli cheppu leda pakkana note lo rayi.");
              render();
              return;
            }
            setSttStatus("");
            textInput.value = transcript;
            await handleVoiceOrTextCommand(transcript, { fromVoice: true });
          } catch (_err) {
            state.petState = "idle";
            setSttStatus("Voice konchem catch avvaledu — malli cheppu leda pakkana note lo rayi.");
            render();
          }
        };
        state.recorder.start(250);
        state.petState = "listening";
        micBtn.textContent = "⏹ Done";
        micBtn.classList.add("recording");
        setSttStatus(
          state.handsFree
            ? "Cheppu, vintunnanu... (3.5s pause lo auto-stop, leda Done nokku)."
            : "Vintunnanu... aipoyaka Done nokku."
        );
        render();

        // Forgiving 28s safety cap + 3500ms trailing-silence auto-stop
        maxRecordTimer = setTimeout(() => {
          if (state.recorder && state.recorder.state === "recording") {
            stopMicStream();
          }
        }, 28000);
        maxRecordTimer?.unref?.();

        const AudioCtx = typeof AudioContext !== "undefined" ? AudioContext : typeof webkitAudioContext !== "undefined" ? webkitAudioContext : null;
        if (state.handsFree && AudioCtx) {
          try {
            audioCtx = new AudioCtx();
            const source = audioCtx.createMediaStreamSource(state.stream);
            const analyser = audioCtx.createAnalyser();
            analyser.fftSize = 512;
            source.connect(analyser);
            const dataArray = new Uint8Array(analyser.fftSize);
            let heardSpeech = false;
            let lastSoundAt = Date.now();
            silencePoll = setInterval(() => {
              if (!state.recorder || state.recorder.state !== "recording") return;
              analyser.getByteTimeDomainData(dataArray);
              let sumSq = 0;
              for (let i = 0; i < dataArray.length; i += 1) {
                const norm = (dataArray[i] - 128) / 128;
                sumSq += norm * norm;
              }
              const rms = Math.sqrt(sumSq / dataArray.length);
              if (rms > 0.018) {
                heardSpeech = true;
                lastSoundAt = Date.now();
              } else if (heardSpeech && Date.now() - lastSoundAt > 3500) {
                stopMicStream();
              }
            }, 120);
            silencePoll?.unref?.();
          } catch (_err) {
            // AudioContext unavailable; user can tap Done or 28s cap will stop.
          }
        }
      } catch (_err) {
        stopMicStream();
        state.petState = "idle";
        setSttStatus("Mic blocked — kindha type chesi Go nokkey.");
        render();
      }
    }

    micBtn.addEventListener("click", () => {
      startHandsFreeMic().catch(() => {});
    });

    handsFreeBtn.addEventListener("click", () => {
      state.handsFree = !state.handsFree;
      setSttStatus(
        state.handsFree
          ? "Hands-Free ON — tap 🎤 once, speak, and pause."
          : "Manual mode — tap 🎤 to start/stop, or type + Go."
      );
      render();
    });

    goBtn.addEventListener("click", () => {
      setSttStatus("");
      handleVoiceOrTextCommand(textInput.value).catch(() => {});
    });
    textInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        handleVoiceOrTextCommand(textInput.value).catch(() => {});
      }
    });
    approveBtn.addEventListener("click", () => runCompanionApprove());
    undoBtn.addEventListener("click", () => runCompanionUndo());
    sleepBtn.addEventListener("click", () => {
      const bye = "Okay, taking a nap—tap my house anytime!";
      setBubbleLine(bye, "cozy");
      speakGently(bye).catch(() => {});
      syncSleepPref(true).catch(() => {});
    });
    panelBtn.addEventListener("click", async () => {
      try {
        const res = await runtime?.sendMessage?.({ type: "PD_OPEN_PANEL" });
        if (res?.tip) {
          setBubbleLine(res.tip, "cozy");
        }
      } catch (_err) {
        setBubbleLine("Click the PaniDone icon in your Chrome toolbar for Vault & Settings.", "cozy");
      }
    });
    closeBtn.addEventListener("click", () => {
      state.bubbleOpen = false;
      state.petState = "idle";
      render();
    });

    // Hover & drag pause walking immediately
    dock.addEventListener("mouseenter", () => {
      state.hovered = true;
      if (!state.sleeping && state.petState === "walking") {
        state.petState = "idle";
        render();
      }
    });
    dock.addEventListener("mouseleave", () => {
      state.hovered = false;
    });

    let startX = 0;
    let startY = 0;
    let origRight = 24;
    let origBottom = 18;
    petBtn.addEventListener("pointerdown", (e) => {
      if (state.sleeping) return;
      state.dragging = true;
      state.dragMoved = false;
      state.petState = "idle";
      dock.classList.add("is-dragging");
      startX = e.clientX;
      startY = e.clientY;
      origRight = parseFloat(dock.style.right || "24") || 24;
      origBottom = parseFloat(dock.style.bottom || "18") || 18;
      petBtn.setPointerCapture?.(e.pointerId);
    });

    petBtn.addEventListener("pointermove", (e) => {
      if (!state.dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
        state.dragMoved = true;
      }
      if (state.dragMoved) {
        const maxW = typeof window !== "undefined" ? Math.max(100, window.innerWidth - 96) : 900;
        const maxH = typeof window !== "undefined" ? Math.max(100, window.innerHeight - 96) : 600;
        const nextRight = Math.max(12, Math.min(maxW, origRight - dx));
        const nextBottom = Math.max(12, Math.min(maxH, origBottom - dy));
        dock.style.right = `${nextRight}px`;
        dock.style.bottom = `${nextBottom}px`;
      }
    });

    let scanDebounceTimer = null;

    let hasScannedOnceOnOpen = false;

    function autoScanAndGreetOnce() {
      if (scanDebounceTimer) clearTimeout(scanDebounceTimer);
      scanDebounceTimer = setTimeout(() => {
        const count = hasScannedOnceOnOpen ? pendingPlan.length : scanFields(doc).length;
        hasScannedOnceOnOpen = true;
        const namePart = state.greetingName ? ` ${state.greetingName}` : "";
        const greeting =
          count > 0
            ? `Hey${namePart}, ela unnav? Page scan chesa (${count} fields) — emaina form fill cheddama?`
            : `Hey${namePart}, ela unnav? Page scan chesa — emaina form fill cheddama?`;
        setBubbleLine(greeting, "cozy");
        if (state.autoGreetEnabled) {
          speakGently(greeting).catch(() => {});
        }
      }, 90);
      scanDebounceTimer?.unref?.();
    }

    petBtn.addEventListener("pointerup", () => {
      const wasMoved = state.dragMoved;
      state.dragging = false;
      dock.classList.remove("is-dragging");
      if (wasMoved) return;

      if (state.sleeping) {
        syncSleepPref(false).catch(() => {});
        state.bubbleOpen = true;
        autoScanAndGreetOnce();
        return;
      }

      state.bubbleOpen = !state.bubbleOpen;
      if (state.bubbleOpen && pendingPlan.length === 0) {
        autoScanAndGreetOnce();
      } else {
        render();
      }
    });

    // Optional gentle bottom-edge walking when awake, idle, unhovered, and bubble closed
    let walkTimer = null;
    if (typeof setInterval === "function") {
      walkTimer = setInterval(() => {
        if (!state.enabled || state.sleeping || state.bubbleOpen || state.hovered || state.dragging) {
          return;
        }
        if (state.petState !== "idle") return;
        state.petState = "walking";
        state.roamRight = state.roamRight > 120 ? 24 : 180;
        dock.style.right = `${state.roamRight}px`;
        render();
        const restTimer = setTimeout(() => {
          if (state.petState === "walking") {
            state.petState = "idle";
            render();
          }
        }, 1900);
        restTimer?.unref?.();
      }, 6500);
      walkTimer?.unref?.();
    }

    companionCtrl = {
      host,
      shadow,
      getState: () => ({ ...state }),
      destroy() {
        if (walkTimer) {
          clearInterval(walkTimer);
          walkTimer = null;
        }
        stopMicStream();
      },
      applyPrefs(prefs = {}) {
        const nextPet = prefs.resolvedPet || prefs.selectedPet;
        if (PET_TYPES.includes(nextPet)) {
          state.pet = nextPet;
        }
        if (typeof prefs.petSleeping === "boolean") {
          state.sleeping = prefs.petSleeping;
          if (state.sleeping) {
            state.bubbleOpen = false;
            state.petState = "sleeping";
            dock.style.right = "24px";
            dock.style.bottom = "18px";
            dock.style.left = "";
            dock.style.top = "";
          } else if (state.petState === "sleeping") {
            state.petState = "idle";
          }
        }
        if (typeof prefs.companionEnabled === "boolean") {
          state.enabled = prefs.companionEnabled;
        }
        if (typeof prefs.voiceReadbackEnabled === "boolean") {
          state.voiceReadbackEnabled = prefs.voiceReadbackEnabled;
        }
        if (typeof prefs.autoGreetEnabled === "boolean") {
          state.autoGreetEnabled = prefs.autoGreetEnabled;
        }
        if (typeof prefs.greetingName === "string") {
          state.greetingName = prefs.greetingName.trim();
        }
        render();
      },
      handleVoiceCommand: handleVoiceOrTextCommand,
      setBubbleLine
    };

    render();
    return companionCtrl;
  }

  if (typeof chrome !== "undefined" && chrome.runtime?.onMessage && !globalThis.__paniDoneInitialized) {
    globalThis.__paniDoneInitialized = true;

    if (typeof document !== "undefined") {
      const bootOverlay = () => {
        chrome.runtime
          .sendMessage({ type: "PD_GET_COMPANION_PREFS" })
          .then((prefs) => {
            if (prefs?.ok) {
              mountCompanionOverlay(document, prefs, chrome.runtime);
            }
          })
          .catch(() => {
            mountCompanionOverlay(document, {}, chrome.runtime);
          });
      };
      if (document.body) {
        bootOverlay();
      } else {
        document.addEventListener("DOMContentLoaded", bootOverlay, { once: true });
      }
    }

    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || typeof msg.type !== "string") {
        return false;
      }

      if (msg.type === "PD_PING") {
        sendResponse({ ok: true });
        return true;
      }

      if (msg.type === "PD_COMPANION_SYNC") {
        const ctrl = mountCompanionOverlay(document, msg.prefs || {}, chrome.runtime);
        ctrl?.applyPrefs(msg.prefs || {});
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
      PET_TYPES,
      PET_STATES,
      moodToPetState,
      parseCompanionVoiceCommand,
      getPetSvgMarkup,
      mountCompanionOverlay,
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
