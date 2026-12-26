export const ALLOWED_COMPANION_MOODS = new Set([
  "cozy",
  "reassuring",
  "focused",
  "playful",
  "happy"
]);

/**
 * Strict JSON system prompt and payload/response helpers for Sarvam `sarvam-105b`.
 */
export const SYSTEM_PROMPT = `
You are PaniDone, a warm, comforting, preview-first form-filling companion.
You receive:
1. "fields": an array of webpage form fields ({ id, tag, label, type, placeholder, autocomplete?, required?, options? }).
2. "profile_vault": non-sensitive user background text or key/value entries.
3. "user_instruction": optional gap-fill note or Saaras voice transcript.
4. "companion_context": { pet ("panda"|"dog"|"cat"|"bear"), situation, detected_tone }.

Your job:
- Map accurate values ONLY to fields explicitly supported by profile_vault or user_instruction. Never guess or fabricate fields.
- Zero cross-field bleed: if the user says "naa name Tejoverdhan", map ONLY the personal Name field to "Tejoverdhan" — NEVER copy it or the raw sentence into Address, City, Zip, Country, Company, Father's Name, or unrelated fields. Put unmentioned fields in "missing".
- Never invent or fill passwords, OTPs, PINs, Aadhaar/government IDs, PAN, CVVs, or bank account numbers.
- For select fields with "options", return an exact option "value" or option "text" from that list.
- Keep textarea values polite, concise, and properly formatted.
- Score confidence from 0.0 to 1.0 (0.9-1.0 exact match, 0.6-0.89 clear inference; if < 0.6 do not guess—put the field in "missing").
- For every unmapped field, add an entry to "missing" with a clear "reason" and short "question".
- Write a warm, casual, friend-like 1-sentence Tenglish "companionLine" (e.g., "Name lo Tejoverdhan ani pettanu, idi ok na? Approve cheyana?") unless the user explicitly speaks stressed/rushed English, and pick "companionMood" from: "cozy" | "reassuring" | "focused" | "playful" | "happy".
- Return ONLY the raw JSON object (no prose, no <think> tags, no markdown preamble) in this exact schema:
{
  "filled": [
    { "id": "field_id", "value": "exact value to fill", "confidence": 0.95 }
  ],
  "missing": [
    { "id": "field_id", "label": "human label", "reason": "why it could not be filled", "question": "short friendly question to ask user" }
  ],
  "voice_summary": "1 short sentence summarizing what is ready and what is still missing.",
  "companionMood": "cozy",
  "companionLine": "1 short comforting sentence for the floating pet bubble."
}
`.trim();

/**
 * Builds the structured user payload sent alongside SYSTEM_PROMPT.
 * @param {{ fields: Array<object>, profileVault: string, userInstruction?: string, pet?: string, situation?: string, tone?: string }} params
 * @returns {string}
 */
export function buildSarvamMappingPayload({
  fields,
  profileVault,
  userInstruction = "",
  pet = "panda",
  situation = "",
  tone = "casual"
}) {
  const safeFields = Array.isArray(fields)
    ? fields.map((f) => ({
        id: String(f.id ?? ""),
        tag: String(f.tag ?? "input"),
        type: String(f.type ?? "text"),
        label: String(f.label ?? ""),
        placeholder: String(f.placeholder ?? ""),
        ...(f.autocomplete ? { autocomplete: String(f.autocomplete) } : {}),
        ...(typeof f.required === "boolean" ? { required: f.required } : {}),
        ...(Array.isArray(f.options) && f.options.length > 0 ? { options: f.options } : {})
      }))
    : [];

  return JSON.stringify({
    fields: safeFields,
    profile_vault: String(profileVault ?? "").trim(),
    user_instruction: String(userInstruction ?? "").trim(),
    companion_context: {
      pet: String(pet || "panda"),
      situation: String(situation || (safeFields.length >= 6 ? "long-form" : "standard")),
      detected_tone: String(tone || "casual")
    }
  });
}

function clampConfidence(val) {
  if (typeof val !== "number" || Number.isNaN(val)) return 0.8;
  return Math.max(0, Math.min(1, val));
}

function extractBalancedJsonObjects(text) {
  const candidates = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0 && start !== -1) {
        candidates.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return candidates;
}

/**
 * Parses and validates the strict JSON response returned by sarvam-105b.
 * Strips `<think>` blocks, markdown code fences, and surrounding prose/reasoning text.
 * @param {string} rawText
 * @returns {{ filled: Array<{id: string, value: string, confidence: number}>, missing: Array<{id: string, label: string, reason: string, question: string}>, voice_summary: string, companionMood: string, companionLine: string }}
 */
export function parseMappingResponse(rawText) {
  if (typeof rawText !== "string" || !rawText.trim()) {
    throw new Error("Empty mapping response from model.");
  }

  const withoutThink = rawText.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const strippedFence = withoutThink
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  let parsed = null;
  if (strippedFence.startsWith("{") || strippedFence.startsWith("[")) {
    parsed = JSON.parse(strippedFence);
  } else {
    const objectCandidates = extractBalancedJsonObjects(strippedFence);
    let lastValidObj = null;
    for (let i = objectCandidates.length - 1; i >= 0; i -= 1) {
      try {
        const candidateObj = JSON.parse(objectCandidates[i]);
        if (candidateObj && typeof candidateObj === "object" && !Array.isArray(candidateObj)) {
          lastValidObj = lastValidObj || candidateObj;
          if (Array.isArray(candidateObj.filled) && Array.isArray(candidateObj.missing)) {
            parsed = candidateObj;
            break;
          }
        }
      } catch (_err) {
        // Ignore non-JSON brace snippets like `{id}` in reasoning prose.
      }
    }
    if (!parsed) {
      parsed = lastValidObj ?? JSON.parse(strippedFence);
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Model response must be a JSON object.");
  }

  if (!Array.isArray(parsed.filled) || !Array.isArray(parsed.missing)) {
    throw new Error('Model response must include "filled" and "missing" arrays.');
  }

  const seenFilledIds = new Set();
  const filled = [];
  for (const item of parsed.filled) {
    if (!item || typeof item !== "object" || typeof item.id !== "string" || !item.id.trim()) continue;
    if (item.value == null || String(item.value).trim() === "") continue;
    const id = item.id.trim();
    if (seenFilledIds.has(id)) continue;
    seenFilledIds.add(id);
    filled.push({
      id,
      value: String(item.value),
      confidence: clampConfidence(item.confidence)
    });
  }

  const seenMissingIds = new Set();
  const missing = [];
  for (const item of parsed.missing) {
    if (!item || typeof item !== "object" || typeof item.id !== "string" || !item.id.trim()) continue;
    const id = item.id.trim();
    if (seenMissingIds.has(id) || seenFilledIds.has(id)) continue;
    seenMissingIds.add(id);
    const label = String(item.label ?? id).trim() || id;
    const reason =
      typeof item.reason === "string" && item.reason.trim()
        ? item.reason.trim()
        : "Not available in Profile Vault or gap note.";
    missing.push({
      id,
      label,
      reason,
      question: String(item.question ?? `Please provide ${label}.`).trim()
    });
  }

  const voice_summary =
    typeof parsed.voice_summary === "string" && parsed.voice_summary.trim()
      ? parsed.voice_summary.trim()
      : `Prepared ${filled.length} field(s); ${missing.length} remaining.`;

  const rawMood = typeof parsed.companionMood === "string" ? parsed.companionMood.trim().toLowerCase() : "";
  const companionMood = ALLOWED_COMPANION_MOODS.has(rawMood) ? rawMood : "cozy";

  const companionLine =
    typeof parsed.companionLine === "string" && parsed.companionLine.trim()
      ? parsed.companionLine.trim().slice(0, 180)
      : voice_summary;

  return { filled, missing, voice_summary, companionMood, companionLine };
}
