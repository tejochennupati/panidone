/**
 * Local deterministic field-to-vault matcher and sensitive-data guardrail helper.
 * Used when no Sarvam API key/proxy is configured or as an automatic fallback.
 */

export const SENSITIVE_PATTERN =
  /(\bpassword\b|\bpasscode\b|\bpin\b|\botp\b|\bone[-_\s]?time\b|\baadhaar\b|\badhar\b|\bgov(?:ernmen)?t\s*id\b|\bpan\s*(?:card|no|number)?\b|\bcvv\b|\bcvc\b|\bssn\b|\bpassport\b|\bbank\s*account\b)/i;

const NON_PERSONAL_NAME_PATTERN =
  /\b(?:company|org(?:anization)?|employer|business|firm|startup|project|domain|team|user|account|bank|college|school|university|institute|product|app|repo(?:sitory)?|file|event|track|city|street|emergency|father(?:'s|s)?|mother(?:'s|s)?|parent(?:'s|s)?|spouse(?:'s|s)?|guardian(?:'s|s)?)\s*name\b|\bname\s+of\s+(?:the\s+)?(?:company|org(?:anization)?|project|school|college|university|institute|team|business|firm|startup|bank)\b/i;

function isPersonalNameHint(hint) {
  if (NON_PERSONAL_NAME_PATTERN.test(hint)) {
    return false;
  }
  return /\b(full\s*name|your\s*name|applicant\s*name|student\s*name|candidate\s*name|name)\b/i.test(hint);
}

/**
 * Returns true if a field label or value appears to reference excluded sensitive data.
 * @param {string} text
 * @returns {boolean}
 */
export function isSensitiveText(text) {
  return SENSITIVE_PATTERN.test(String(text || ""));
}

/**
 * Converts enabled non-sensitive Vault entries into a clean text block for prompts and matching.
 * @param {Array<{ label?: string, value?: string, enabled?: boolean }>} entries
 * @returns {string}
 */
export function vaultEntriesToText(entries) {
  if (!Array.isArray(entries)) return "";
  return entries
    .filter((e) => e && e.enabled !== false && String(e.value || "").trim())
    .filter((e) => !isSensitiveText(`${e.label || ""} ${e.value || ""}`))
    .map((e) => `${String(e.label || "Detail").trim()}: ${String(e.value).trim()}`)
    .join("\n");
}

/**
 * Extracts known non-ID facts from Vault text or structured entries.
 * @param {string} vaultText
 * @returns {Record<string, string>}
 */
export function parseVaultFacts(vaultText) {
  const text = String(vaultText || "");
  const facts = {};

  for (const line of text.split(/\n+/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const rawKey = line.slice(0, idx).trim().toLowerCase();
    const rawVal = line.slice(idx + 1).trim();
    if (!rawVal || isSensitiveText(`${rawKey} ${rawVal}`)) continue;

    if (/^(full\s*)?name$/.test(rawKey)) facts.name = rawVal;
    else if (/^e-?mail$/.test(rawKey)) facts.email = rawVal;
    else if (/^(phone|mobile|contact|tel)$/.test(rawKey)) facts.phone = rawVal;
    else if (/^(role|title|headline|occupation)$/.test(rawKey)) facts.role = rawVal;
    else if (/^(bio|about|summary)$/.test(rawKey)) facts.bio = rawVal;
    else if (/^(links?|url|website|portfolio|github|linkedin)$/.test(rawKey)) facts.links = rawVal;
    else if (/^(city|location|address|hometown)$/.test(rawKey)) facts.location = rawVal;
    else if (/^(education|college|university|degree)$/.test(rawKey)) facts.education = rawVal;
    else if (/^(dob|date\s*of\s*birth)$/.test(rawKey)) facts.dob = rawVal;
  }

  if (!facts.email) {
    const emailMatch = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    if (emailMatch) facts.email = emailMatch[0];
  }

  if (!facts.phone) {
    const phoneMatch =
      text.match(/(?:phone|mobile|contact|tel)\s*[:\-]?\s*(\+?\d[\d\s-]{8,14}\d)/i) ||
      text.match(/\b(\d{10})\b/);
    if (phoneMatch) facts.phone = phoneMatch[1].replace(/\s+/g, " ").trim();
  }

  if (!facts.name) {
    const nameMatch = text.match(/(?:my name is|name\s*[:\-])\s*([A-Za-z][A-Za-z .'-]{1,50}?)(?=[.,;\n|]|$)/i);
    if (nameMatch) facts.name = nameMatch[1].trim();
  }

  if (!facts.location) {
    const locMatch = text.match(
      /(?:i am from|from|city|location|address)\s*[:\-]?\s*([A-Za-z0-9][A-Za-z0-9 ,.'-]{2,70}?)(?=[.\n|]|$)/i
    );
    if (locMatch) facts.location = locMatch[1].trim();
  }

  if (!facts.links) {
    const urlMatch = text.match(/https?:\/\/[^\s,;]+/i);
    if (urlMatch) facts.links = urlMatch[0];
  }

  return facts;
}

/**
 * Parses key-value pairs or a general note from the gap-fill text input.
 * @param {string} gapText
 * @returns {{ pairs: Array<{ key: string, value: string }>, rawNote: string }}
 */
export function parseGapNotes(gapText) {
  const rawNote = String(gapText || "").trim();
  const pairs = [];
  const seen = new Set();

  for (const segment of rawNote.split(/\n|;|(?:\band\b)/i)) {
    const line = segment.trim();
    if (!line) continue;

    let key = "";
    let value = "";
    const colonIdx = line.indexOf(":");
    if (colonIdx > 0) {
      key = line.slice(0, colonIdx).trim().toLowerCase();
      value = line.slice(colonIdx + 1).trim();
    } else {
      const spokenMatch = line.match(
        /^(?:my\s+)?([a-z][a-z\s]{1,24}?)\s+(?:is|are)\s+(.+)$/i
      );
      if (spokenMatch) {
        key = spokenMatch[1].trim().toLowerCase();
        value = spokenMatch[2].trim();
      }
    }

    if (key && value && !isSensitiveText(`${key} ${value}`)) {
      const sig = `${key}:${value}`;
      if (!seen.has(sig)) {
        seen.add(sig);
        pairs.push({ key, value });
      }
    }
  }

  return { pairs, rawNote };
}

/**
 * Builds a deterministic preview plan (`filled`, `missing`, `voice_summary`) from local Vault data.
 * @param {{ fields: Array<object>, profileVault: string, gapInstruction?: string }} params
 */
export function buildLocalPreviewPlan({ fields, profileVault, gapInstruction = "" }) {
  const safeFields = Array.isArray(fields) ? fields : [];
  const facts = parseVaultFacts(profileVault);
  const { pairs, rawNote } = parseGapNotes(gapInstruction);

  const filled = [];
  const missing = [];

  for (const field of safeFields) {
    const label = String(field.label || field.id || "");
    const hint = `${label} ${field.placeholder || ""} ${field.type || ""}`.toLowerCase();

    if (isSensitiveText(hint)) {
      continue;
    }

    let matchedValue = null;
    let source = "vault";

    for (const pair of pairs) {
      if (hint.includes(pair.key) || pair.key.split(/\s+/).every((w) => w.length > 2 && hint.includes(w))) {
        matchedValue = pair.value;
        source = "gap";
        break;
      }
    }

    if (matchedValue == null) {
      if (field.type === "email" || /\b(e-?mail)\b/i.test(hint)) {
        matchedValue = facts.email || null;
      } else if (field.type === "tel" || /\b(phone|mobile|contact\s*no|whatsapp)\b/i.test(hint)) {
        matchedValue = facts.phone || null;
      } else if (isPersonalNameHint(hint)) {
        matchedValue = facts.name || null;
      } else if (/\b(role|title|designation|position|occupation)\b/i.test(hint)) {
        matchedValue = facts.role || null;
      } else if (field.type === "url" || /\b(website|portfolio|github|linkedin|link|url)\b/i.test(hint)) {
        matchedValue = facts.links || null;
      } else if (/\b(city|location|hometown|address|place)\b/i.test(hint)) {
        matchedValue = facts.location || null;
      } else if (/\b(education|college|university|institute|course|branch|degree|qualification)\b/i.test(hint)) {
        matchedValue = facts.education || null;
      } else if (field.type === "date" || /\b(dob|date\s*of\s*birth|birth\s*date)\b/i.test(hint)) {
        matchedValue = facts.dob || null;
      } else if (
        (field.tag === "textarea" || field.tag === "contenteditable") &&
        /\b(bio|about|summary|intro|profile)\b/i.test(hint)
      ) {
        matchedValue = facts.bio || null;
      } else if (
        (field.tag === "textarea" || field.tag === "contenteditable") &&
        rawNote &&
        !isSensitiveText(rawNote) &&
        /\b(reason|message|note|description|details|purpose|cover|letter|summary|why)\b/i.test(hint)
      ) {
        matchedValue = rawNote;
        source = "gap";
      }
    }

    if (matchedValue != null && String(matchedValue).trim()) {
      let resolvedValue = String(matchedValue).trim();
      if (field.tag === "select" && Array.isArray(field.options) && field.options.length > 0) {
        const normalized = resolvedValue.toLowerCase();
        const optionMatch =
          field.options.find((opt) => String(opt.value ?? "").trim().toLowerCase() === normalized) ||
          field.options.find((opt) => String(opt.text ?? "").trim().toLowerCase() === normalized);
        if (!optionMatch) {
          missing.push({
            id: field.id,
            label,
            reason: `Value "${resolvedValue}" did not match any select option.`,
            question: `Which option should be selected for "${label}"?`
          });
          continue;
        }
        resolvedValue = String(optionMatch.value || optionMatch.text);
      }

      filled.push({
        id: field.id,
        label,
        value: resolvedValue,
        confidence: source === "gap" ? 0.95 : 0.9,
        source
      });
    } else {
      missing.push({
        id: field.id,
        label,
        reason: "No matching detail in Profile Vault or gap note.",
        question: `What should go in "${label}"?`
      });
    }
  }

  return {
    filled,
    missing,
    voice_summary: `Prepared ${filled.length} field(s); ${missing.length} remaining.`
  };
}
