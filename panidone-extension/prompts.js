/**
 * Strict JSON system prompt and payload/response helpers for Sarvam `sarvam-105b`.
 * Day 1 defines and validates the contract; Day 2 wires the live API call.
 */
export const SYSTEM_PROMPT = `
You are PaniDone, a form-filling AI agent.
You receive:
1. "fields": an array of webpage form fields ({ id, label, type, placeholder }).
2. "profile_vault": non-sensitive user background text.
3. "user_instruction": optional voice/text transcript from the user.

Your job:
- Map accurate values ONLY to fields you have real info for. Never invent IDs, passwords, or OTPs.
- Keep tone polite and concise for textareas/letters.
- Return ONLY valid JSON in this exact schema:
{
  "filled": [
    { "id": "field_id", "value": "exact value to fill", "confidence": 0.95 }
  ],
  "missing": [
    { "id": "field_id", "label": "human label", "question": "short friendly question to ask user" }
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
    if (item.value == null) continue;
    if (seenFilledIds.has(item.id)) continue;
    seenFilledIds.add(item.id);
    filled.push({
      id: item.id.trim(),
      value: String(item.value),
      confidence: clampConfidence(item.confidence)
    });
  }

  const seenMissingIds = new Set();
  const missing = [];
  for (const item of parsed.missing) {
    if (!item || typeof item !== "object" || typeof item.id !== "string" || !item.id.trim()) continue;
    if (seenMissingIds.has(item.id) || seenFilledIds.has(item.id)) continue;
    seenMissingIds.add(item.id);
    const label = String(item.label ?? item.id).trim() || item.id.trim();
    missing.push({
      id: item.id.trim(),
      label,
      question: String(item.question ?? `Please provide ${label}.`).trim()
    });
  }

  const voice_summary =
    typeof parsed.voice_summary === "string" && parsed.voice_summary.trim()
      ? parsed.voice_summary.trim()
      : `Prepared ${filled.length} field(s); ${missing.length} remaining.`;

  return { filled, missing, voice_summary };
}
