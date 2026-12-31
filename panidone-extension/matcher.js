/**
 * Local deterministic Profile Vault matcher and sensitive-field guardrail.
 * Populates Verified Vault Facts locally in <10ms without any network roundtrip.
 */

export const SENSITIVE_PATTERN =
  /(\bpassword\b|\bpasscode\b|\bpassphrase\b|\bpwd\b|\bpin\b|\botp\b|\bone[-_\s]?time\b|\baadhaar\b|\badhar\b|\bgov(?:ernmen)?t\s*id\b|\bpan\s*(?:card|no|number)?\b|\bcvv\b|\bcvc\b|\bssn\b|\bpassport\b|\bbank\s*account\b|\brouting\s*(?:no|number)?\b|\bifsc\b|\bcredit\s*card\b|\bdebit\s*card\b|\btax\s*id\b)/i;

const PASSWORD_PATTERN = /(\bpassword\b|\bpasscode\b|\bpassphrase\b|\bpwd\b|\bpin\b)/i;

const NON_PERSONAL_NAME_PATTERN =
  /\b(?:company|org(?:anization)?|employer|business|firm|startup|project|domain|team|user|account|bank|college|school|university|institute|product|app|repo(?:sitory)?|file|event|track|city|street|emergency|father(?:'s|s)?|mother(?:'s|s)?|parent(?:'s|s)?|spouse(?:'s|s)?|guardian(?:'s|s)?)\s*name\b|\bname\s+of\s+(?:the\s+)?(?:company|org(?:anization)?|project|school|college|university|institute|team|business|firm|startup|bank)\b/i;

export const CALM_SENSITIVE_NOTICE =
  "For your security, I skipped bank details, passwords, and IDs—please enter those yourself.";

export const PASSWORD_WARNING_NOTICE =
  "Be careful with your passwords—don't save them here. Enter passwords yourself.";

export function isPasswordText(text) {
  return PASSWORD_PATTERN.test(String(text || ""));
}

export function getSensitiveWarning(text) {
  return isPasswordText(text) ? PASSWORD_WARNING_NOTICE : CALM_SENSITIVE_NOTICE;
}

export function isNonPersonalNameHint(hint) {
  return NON_PERSONAL_NAME_PATTERN.test(String(hint || ""));
}

function isPersonalNameHint(hint) {
  if (isNonPersonalNameHint(hint)) {
    return false;
  }
  return /\b(full\s*name|your\s*name|applicant\s*name|student\s*name|candidate\s*name|first\s*name|name)\b/i.test(
    hint
  );
}

/**
 * Returns true if a label, hint, or value appears to reference excluded sensitive data.
 * @param {string} text
 * @returns {boolean}
 */
export function isSensitiveText(text) {
  return SENSITIVE_PATTERN.test(String(text || ""));
}

/**
 * Normalizes a form field label before saving it as a reusable local profile key.
 */
export function normalizeProfileLabel(label) {
  return String(label || "")
    .replace(/\((?:optional|required|e\.g\.[^)]*)\)/gi, "")
    .replace(/[*:]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Filters candidate entries from "Details to fill" before saving to chrome.storage.local,
 * strictly excluding sensitive secrets, passwords, OTPs, bank accounts, and government IDs.
 * @param {Array<{ label?: string, value?: string }>} entries
 */
export function partitionSafeProfileSaves(entries) {
  const safeEntries = [];
  let blockedCount = 0;
  let blockedPasswordCount = 0;

  for (const item of Array.isArray(entries) ? entries : []) {
    const label = normalizeProfileLabel(item?.label || "");
    const value = String(item?.value || "").trim();
    if (!label || !value) continue;
    const combined = `${label} ${value}`;
    if (isSensitiveText(combined)) {
      blockedCount += 1;
      if (isPasswordText(combined)) blockedPasswordCount += 1;
      continue;
    }
    safeEntries.push({ label, value });
  }

  return { safeEntries, blockedCount, blockedPasswordCount };
}
/**
 * Converts enabled non-sensitive Vault entries into a structured text block for local matching and Gemini drafting.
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
 * Extracts non-sensitive facts from Vault text or structured entries.
 * @param {string} vaultText
 * @returns {Record<string, string>}
 */
export function parseVaultFacts(vaultText) {
  const text = String(vaultText || "");
  const facts = {};
  const customPairs = [];

  for (const line of text.split(/\n+/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const rawKey = line.slice(0, idx).trim().toLowerCase();
    const rawVal = line.slice(idx + 1).trim();
    if (!rawVal || isSensitiveText(`${rawKey} ${rawVal}`)) continue;

    customPairs.push({ key: rawKey, value: rawVal });

    if (/^(full\s*)?name$/.test(rawKey)) facts.name = rawVal;
    else if (/^e-?mail$/.test(rawKey)) facts.email = rawVal;
    else if (/^(phone|mobile|contact|tel)$/.test(rawKey)) facts.phone = rawVal;
    else if (/^(role|title|headline|occupation)$/.test(rawKey)) facts.role = rawVal;
    else if (/^(bio|about|summary|experience)$/.test(rawKey)) facts.bio = rawVal;
    else if (/^(projects?|portfolio\s*projects?)$/.test(rawKey)) facts.projects = rawVal;
    else if (/^(skills?|tech\s*stack)$/.test(rawKey)) facts.skills = rawVal;
    else if (/^(links?|url|website|portfolio|github|linkedin)$/.test(rawKey)) facts.links = rawVal;
    else if (/^(city|location|hometown)$/.test(rawKey)) facts.location = rawVal;
    else if (/^(address|street(\s*address)?)$/.test(rawKey)) facts.address = rawVal;
    else if (/^(zip|postal(\s*code)?|pin\s*code)$/.test(rawKey)) facts.zip = rawVal;
    else if (/^country$/.test(rawKey)) facts.country = rawVal;
    else if (/^(company|organization|employer)$/.test(rawKey)) facts.company = rawVal;
    else if (/^(education|college|university|degree|major|branch|gpa|cgpa)$/.test(rawKey)) {
      if (/gpa|cgpa/.test(rawKey)) facts.gpa = rawVal;
      else facts.education = rawVal;
    } else if (/^(dob|date\s*of\s*birth)$/.test(rawKey)) facts.dob = rawVal;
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

  if (!facts.links) {
    const urlMatch = text.match(/https?:\/\/[^\s,;]+/i);
    if (urlMatch) facts.links = urlMatch[0];
  }

  if (!facts.name) {
    const introName = text.match(/(?:^|\n)(?:name\s*[:\-]\s*)?([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})(?=\s*(?:\n|$|\|))/);
    if (introName && !isSensitiveText(introName[1])) {
      facts.name = introName[1].trim();
    }
  }

  if (!facts.age) {
    const ageMatch =
      text.match(/\bage\s*[:\-]?\s*(\d{2})\b/i) ||
      text.match(/\b(\d{2})\s+years?\s+old\b/i);
    if (ageMatch) {
      facts.age = ageMatch[1];
    }
  }

  facts._customPairs = customPairs;
  return facts;
}

/**
 * Parses key-value pairs or a general drafting note from the panel instruction field.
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
      const setMatch = line.match(
        /^(?:change|update|set|make|my)\s+(?:the\s+)?(full\s*name|name|e-?mail|phone|mobile|city|location|address|college|university|company|role|bio|reason|note|country|zip|branch|gpa|skills|projects|links?|url)\s+(?:to|as|is|=)\s+(.+)$/i
      );
      if (setMatch) {
        key = setMatch[1].trim().toLowerCase();
        value = setMatch[2].trim().replace(/[.,!?]+$/, "").trim();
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

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesPairKeyToField(pairKey, label, placeholder, hint) {
  const cleanKey = normalizeProfileLabel(pairKey).toLowerCase();
  if (!cleanKey) return false;
  if (cleanKey === "name" || cleanKey === "full name") {
    return isPersonalNameHint(hint);
  }
  const target = `${label} ${placeholder}`.toLowerCase();
  const rawTokens = cleanKey.match(/[a-z0-9]+/g) || [];
  const longTokens = rawTokens.filter((w) => w.length >= 3);
  const keyWords = longTokens.length > 0 ? longTokens : rawTokens.filter((w) => w.length >= 2);
  if (keyWords.length === 0) {
    return new RegExp(`\\b${escapeRegExp(cleanKey)}\\b`, "i").test(target);
  }
  return keyWords.every((w) => new RegExp(`\\b${escapeRegExp(w)}\\b`, "i").test(target));
}

function matchSelectOption(field, candidateValue) {
  const resolvedValue = String(candidateValue ?? "").trim();
  if (!resolvedValue) return null;
  if (field.tag !== "select" || !Array.isArray(field.options) || field.options.length === 0) {
    return resolvedValue;
  }
  const normalized = resolvedValue.toLowerCase();
  const optionMatch =
    field.options.find((opt) => String(opt.value ?? "").trim().toLowerCase() === normalized) ||
    field.options.find((opt) => String(opt.text ?? "").trim().toLowerCase() === normalized);
  return optionMatch ? String(optionMatch.value || optionMatch.text) : null;
}

/**
 * Builds a fast, deterministic preview plan from local Profile Vault facts and explicit user notes.
 * Clearly separates `trust: "verified"` (exact Vault/note matches) from `trust: "draft"` / `missing`.
 *
 * @param {{ fields: Array<object>, profileVault: string, gapInstruction?: string, existingFills?: Array<{id: string, value: string, trust?: string}> }} params
 */
export function buildLocalPreviewPlan({
  fields,
  profileVault,
  gapInstruction = "",
  existingFills = []
}) {
  const safeFields = Array.isArray(fields) ? fields : [];
  const facts = parseVaultFacts(profileVault);
  const { pairs, rawNote } = parseGapNotes(gapInstruction);
  const existingById = new Map(
    (Array.isArray(existingFills) ? existingFills : [])
      .filter((item) => item && item.id && item.value != null && !isSensitiveText(item.value))
      .map((item) => [String(item.id), item])
  );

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
    let trust = "verified";

    // 1. Explicit gap-note key/value overrides
    for (const pair of pairs) {
      if (matchesPairKeyToField(pair.key, label, field.placeholder || "", hint)) {
        matchedValue = pair.value;
        source = "gap";
        trust = "verified";
        break;
      }
    }

    // 2. Standard Profile Vault fields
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
      } else if (/\b(city|location|hometown)\b/i.test(hint)) {
        matchedValue = facts.location || null;
      } else if (/\b(address|street)\b/i.test(hint)) {
        matchedValue = facts.address || null;
      } else if (/\b(zip|postal|pin\s*code)\b/i.test(hint)) {
        matchedValue = facts.zip || null;
      } else if (/\b(country)\b/i.test(hint)) {
        matchedValue = facts.country || null;
      } else if (/\b(company|organization|employer)\b/i.test(hint)) {
        matchedValue = facts.company || null;
      } else if (/\b(gpa|cgpa|grade)\b/i.test(hint)) {
        matchedValue = facts.gpa || null;
      } else if (/\b(education|college|university|institute|course|branch|degree|qualification|major)\b/i.test(hint)) {
        matchedValue = facts.education || null;
      } else if (field.type === "date" || /\b(dob|date\s*of\s*birth|birth\s*date)\b/i.test(hint)) {
        matchedValue = facts.dob || null;
      } else if (
        (field.tag === "textarea" || field.tag === "contenteditable") &&
        /\b(projects?|abstract|built|work)\b/i.test(hint) &&
        facts.projects
      ) {
        matchedValue = facts.projects;
        trust = "draft";
      } else if (
        (field.tag === "textarea" || field.tag === "contenteditable") &&
        /\b(bio|about|summary|intro|profile|experience)\b/i.test(hint) &&
        facts.bio
      ) {
        matchedValue = facts.bio;
      } else if (/\b(skills?|stack|technologies)\b/i.test(hint) && facts.skills) {
        matchedValue = facts.skills;
      } else if (
        (field.tag === "textarea" || field.tag === "contenteditable") &&
        pairs.length === 0 &&
        rawNote &&
        !isSensitiveText(rawNote) &&
        /\b(reason|message|note|description|details|purpose|cover|letter|why)\b/i.test(hint)
      ) {
        matchedValue = rawNote;
        source = "gap";
        trust = "draft";
      } else {
        // Check custom vault entry label matches
        for (const pair of facts._customPairs || []) {
          if (matchesPairKeyToField(pair.key, label, field.placeholder || "", hint)) {
            matchedValue = pair.value;
            source = "vault";
            trust = "verified";
            break;
          }
        }
      }
    }

    // 3. Preserve existing reviewed draft if still unmatched
    if (matchedValue == null && existingById.has(field.id)) {
      const prev = existingById.get(field.id);
      matchedValue = prev.value;
      source = prev.source || "draft";
      trust = prev.trust || "draft";
    }

    if (matchedValue != null && String(matchedValue).trim()) {
      const resolvedValue = matchSelectOption(field, matchedValue);
      if (resolvedValue == null) {
        missing.push({
          id: field.id,
          label,
          reason: `Value "${String(matchedValue).trim()}" did not match a select option.`,
          question: `Which option should be selected for "${label}"?`
        });
        continue;
      }

      filled.push({
        id: field.id,
        label,
        value: resolvedValue,
        confidence: trust === "verified" ? 0.95 : 0.78,
        source,
        trust
      });
    } else {
      missing.push({
        id: field.id,
        label,
        reason: "Not in Profile Vault — candidate for Gemini BYOK drafting.",
        question: `Draft or enter "${label}"?`
      });
    }
  }

  const verifiedFacts = filled.filter((i) => i.trust === "verified");
  const llmDrafts = filled.filter((i) => i.trust !== "verified");
  const summary =
    missing.length > 0
      ? `${verifiedFacts.length} verified, ${llmDrafts.length} draft(s); ${missing.length} remaining.`
      : `${verifiedFacts.length} verified, ${llmDrafts.length} draft(s) ready for review.`;

  return {
    filled,
    fills: filled,
    verifiedFacts,
    llmDrafts,
    missing,
    summary
  };
}
