/**
 * Local deterministic field-to-vault matcher for the Day 1 preview-and-approve flow.
 * Extracts non-ID profile details from "My Profile Vault" and optional user gap-fill notes
 * without making external API calls. Day 2 replaces/augments this via Sarvam `sarvam-105b`.
 */

const SENSITIVE_FIELD_REGEX =
  /(\bpassword\b|\bpasscode\b|\bpin\b|\botp\b|\bone[-_\s]?time\b|\baadhaar\b|\badhar\b|\bpan\s*card\b|\bcvv\b|\bcvc\b|\bssn\b|\bpassport\b)/i;

/**
 * Extracts known non-ID facts from free-form My Profile Vault text.
 * @param {string} vaultText
 * @returns {Record<string, string>}
 */
export function parseVaultFacts(vaultText) {
  const text = String(vaultText || "");
  const facts = {};

  const emailMatch = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  if (emailMatch) facts.email = emailMatch[0];

  const phoneMatch = text.match(/(?:phone|mobile|contact|tel)\s*[:\-]?\s*(\+?\d[\d\s-]{8,14}\d)/i) ||
    text.match(/\b(\d{10})\b/);
  if (phoneMatch) facts.phone = phoneMatch[1].replace(/\s+/g, " ").trim();

  const nameMatch =
    text.match(/(?:my name is|name\s*[:\-])\s*([A-Za-z][A-Za-z .'-]{1,50}?)(?=[.,;\n|]|$)/i);
  if (nameMatch) facts.name = nameMatch[1].trim();

  const locationMatch =
    text.match(/(?:i am from|from|city|location|address)\s*[:\-]?\s*([A-Za-z0-9][A-Za-z0-9 ,.'-]{2,70}?)(?=[.\n|]|$)/i);
  if (locationMatch) facts.location = locationMatch[1].trim();

  const eduMatch =
    text.match(/(?:education|college|university|school|degree)\s*[:\-]\s*([^\n.;|]{3,100})/i);
  if (eduMatch) facts.education = eduMatch[1].trim();

  const dobMatch =
    text.match(/(?:date of birth|dob|born)\s*[:\-]\s*([^\n.;|]{4,40})/i);
  if (dobMatch) facts.dob = dobMatch[1].trim();

  const toneMatch =
    text.match(/(?:preferred tone[^:]*|tone)\s*[:\-]\s*([^\n.|]{3,80})/i);
  if (toneMatch) facts.tone = toneMatch[1].trim();

  return facts;
}

/**
 * Parses key-value pairs or a general note from the gap-fill text input.
 * Supports lines like "Reason: Fever" or plain text fallback for textareas.
 * @param {string} gapText
 * @returns {{ pairs: Array<{ key: string, value: string }>, rawNote: string }}
 */
export function parseGapNotes(gapText) {
  const rawNote = String(gapText || "").trim();
  const pairs = [];

  for (const line of rawNote.split(/\n|;/)) {
    const idx = line.indexOf(":");
    if (idx > 0) {
      const key = line.slice(0, idx).trim().toLowerCase();
      const value = line.slice(idx + 1).trim();
      if (key && value) {
        pairs.push({ key, value });
      }
    }
  }

  return { pairs, rawNote };
}

/**
 * Builds a preview-and-approve plan (`filled`, `missing`, `voice_summary`) matching the
 * strict schema expected by `content.js` and `prompts.js`.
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

    if (SENSITIVE_FIELD_REGEX.test(hint)) {
      continue;
    }

    let matchedValue = null;
    let source = "vault";

    // 1. Check explicit "Field Label: value" overrides in gapInstruction first.
    for (const pair of pairs) {
      if (hint.includes(pair.key) || pair.key.split(/\s+/).every((w) => w.length > 2 && hint.includes(w))) {
        matchedValue = pair.value;
        source = "gap";
        break;
      }
    }

    // 2. Match known non-ID facts from My Profile Vault.
    if (matchedValue == null) {
      if (field.type === "email" || /\b(e-?mail)\b/i.test(hint)) {
        matchedValue = facts.email || null;
      } else if (field.type === "tel" || /\b(phone|mobile|contact\s*no|whatsapp)\b/i.test(hint)) {
        matchedValue = facts.phone || null;
      } else if (/\b(full\s*name|your\s*name|applicant\s*name|student\s*name|name)\b/i.test(hint)) {
        matchedValue = facts.name || null;
      } else if (/\b(city|location|hometown|address|place)\b/i.test(hint)) {
        matchedValue = facts.location || null;
      } else if (/\b(education|college|university|institute|course|branch|degree|qualification)\b/i.test(hint)) {
        matchedValue = facts.education || null;
      } else if (field.type === "date" || /\b(dob|date\s*of\s*birth|birth\s*date)\b/i.test(hint)) {
        matchedValue = facts.dob || null;
      } else if (
        (field.tag === "textarea" || field.tag === "contenteditable") &&
        rawNote &&
        /\b(reason|message|note|description|details|purpose|cover|letter|summary|why)\b/i.test(hint)
      ) {
        matchedValue = rawNote;
        source = "gap";
      }
    }

    if (matchedValue != null && String(matchedValue).trim()) {
      filled.push({
        id: field.id,
        label,
        value: String(matchedValue).trim(),
        confidence: source === "gap" ? 0.95 : 0.9,
        source
      });
    } else {
      missing.push({
        id: field.id,
        label,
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
