/**
 * Strict JSON system prompt and payload/response helpers for Sarvam `sarvam-105b`.
 */
export const SYSTEM_PROMPT = `
You are PaniDone, a preview-first form-filling AI agent.
You receive:
1. "fields": an array of webpage form fields ({ id, tag, label, type, placeholder, autocomplete?, required?, options? }).
2. "profile_vault": non-sensitive user background text or key/value entries.
3. "user_instruction": optional gap-fill note or instruction from the user.

Your job:
- Map accurate values across all compatible fields in one pass using ONLY facts from profile_vault and user_instruction (which may be typed notes or a Saaras voice transcript).
- Never invent or fill passwords, OTPs, PINs, Aadhaar/government IDs, PAN, CVVs, or bank account numbers.
- For select fields with "options", return an exact option "value" or option "text" from that list.
- Keep textarea values polite, concise, and properly formatted.
- Score confidence from 0.0 to 1.0 (0.9-1.0 exact match, 0.6-0.89 clear inference; if < 0.6 do not guess—put the field in "missing").
- For every unmapped field, add an entry to "missing" with a clear "reason" and short "question".
- Return ONLY valid JSON in this exact schema:
{
  "filled": [
    { "id": "field_id", "value": "exact value to fill", "confidence": 0.95 }
  ],
  "missing": [
    { "id": "field_id", "label": "human label", "reason": "why it could not be filled", "question": "short friendly question to ask user" }
  ],
  "voice_summary": "1 short sentence summarizing what is ready and what is still missing."
}
`.trim();

/**
 * Builds the structured user payload sent alongside SYSTEM_PROMPT.
 * @param {{ fields: Array<object>, profileVault: string, userInstruction?: string }} params
 * @returns {string}
 */
export function buildSarvamMappingPayload({ fields, profileVault, userInstruction = "" }) {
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
    user_instruction: String(userInstruction ?? "").trim()
  });
}

function clampConfidence(val) {
  if (typeof val !== "number" || Number.isNaN(val)) return 0.8;
  return Math.max(0, Math.min(1, val));
}

/**
 * Parses and validates the strict JSON response returned by sarvam-105b.
 * Strips optional markdown code fences before parsing.
 * @param {string} rawText
 * @returns {{ filled: Array<{id: string, value: string, confidence: number}>, missing: Array<{id: string, label: string, question: string}>, voice_summary: string }}
 */
export function parseMappingResponse(rawText) {
  if (typeof rawText !== "string" || !rawText.trim()) {
    throw new Error("Empty mapping response from model.");
  }

  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const parsed = JSON.parse(cleaned);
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

  return { filled, missing, voice_summary };
}
