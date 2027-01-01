import { buildResumeMemory, detectTextLanguage } from "./matcher.js";

/**
 * Strict JSON prompts and request/response helpers for Gemini BYOK (`generateContent`).
 */

export const GEMINI_DEFAULT_MODEL = "gemini-3.5-flash-lite";
export const DEPRECATED_GEMINI_MODELS = new Set(["gemini-2.5-flash"]);
export const MISSING_GEMINI_KEY_ERROR =
  "Your Gemini API key was not inserted yet. Open My Profile & Setup -> Connect Gemini AI, paste your key, click Save Config, and try again.";

/**
 * Normalizes model IDs (strips optional `models/` prefix and migrates deprecated defaults).
 * @param {string} rawModel
 * @returns {{ model: string, migratedFrom: string }}
 */
export function normalizeGeminiModel(rawModel) {
  const cleaned = String(rawModel || "")
    .trim()
    .replace(/^models\//i, "")
    .trim();

  if (!cleaned) {
    return { model: GEMINI_DEFAULT_MODEL, migratedFrom: "" };
  }
  const lower = cleaned.toLowerCase();
  if (DEPRECATED_GEMINI_MODELS.has(lower)) {
    return { model: GEMINI_DEFAULT_MODEL, migratedFrom: cleaned };
  }
  return { model: cleaned, migratedFrom: "" };
}

export const SYSTEM_INSTRUCTION = `
You are PaniDone, a fast, privacy-first form and application answer companion.
You receive:
1. "fields": form fields needing values or drafted answers ({ id, tag, type, label, placeholder, autocomplete?, required?, options? }).
2. "profile_vault": non-sensitive user résumé facts, links, projects, bio, and experience.
3. "resume_memory": structured separation of "verified_background" (headline, education, certifications, experience, shipped projects, skills) and "target_role_and_goals" (explicit target role / future goals).
4. "user_instruction": optional user note, focus hint, or tone guidance.
5. "tone": requested writing tone ("concise" | "formal" | "student").
6. "existing_draft": optional existing reviewed values to preserve unless a targeted field is being regenerated.

Rules:
- TWO-TIER ANSWERING RULE:
  1. Personal / Candidate questions (name, email, phone, address, city, state, zip, country, links, years of experience, employer, degree/university, projects, work authorization, visa/sponsorship status, salary/CTC, notice period, relocation, age/demographics, certifications, dates): STRICT profile/Vault-only grounding. Never guess, extrapolate, pick unstated dropdown/radio options, or invent placeholders (e.g., NEVER turn "City: Paris" into "Paris University", NEVER pick "CA" or "United States" if not in profile, NEVER output "Eligible to work without sponsorship" or "Negotiable" unless explicitly stated in "resume_memory" / "profile_vault" / "user_instruction"). If missing, omit from "filled" and place in "missing" with reason "Not in Profile".
  2. General / Concept / Exam questions (e.g., "What is LLM?", "What is API?", "What is MCP?", conceptual or multiple-choice questions): answer clearly and concisely using general knowledge without fabricating personal resume claims, setting "needs_review": true.
- For multi-item prompts (e.g., "What projects have you done?"), select ONLY the relevant projects from "resume_memory.verified_background.projects" / "experience" without dumping unrelated contact info or inventing metrics.
- Anchor role-specific answers to "resume_memory.verified_background" and "resume_memory.target_role_and_goals": never default to generic "frontend engineering" when the user's resume specifies AI, Data Science, Automation, Agentic workflows, LangGraph, MCP, or another domain. If target role is ambiguous, align to the resume's stated headline/projects/goals.
- Strictly follow "user_instruction" and "answer_preferences" for length/format limits (e.g. "2-3 lines"), natural language (English, Telugu, Hindi), requested programming language (e.g. Python, JavaScript, C++, Java, SQL) for coding textareas (clean plain code without markdown fences unless asked), and job/exam context while matching "tone".
- LANGUAGE-PRESERVING MEMORY RULE: Preserve the user's saved language/script from "resume_memory.field_languages" for matched personal/Vault facts (e.g., Telugu, Tenglish, Hindi, Hinglish, or English)—never translate or rewrite saved personal facts at rest or during form fill unless the form explicitly asks for translation. When the form/question explicitly requests a target language OR for general concept/exam questions (Tier 2), answer in the requested language while keeping Tier-1 personal/eligibility facts strictly grounded.
- Zero cross-field bleed: keep personal Name separate from Company Name, College Name, Project Name, and Father's Name.
- Never output passwords, OTPs, PINs, Aadhaar/government IDs, PAN, CVVs, or bank account details.
- For open-ended questions (e.g. "What do you know about LLMs?", bio, cover note, abstract), write a clean, tailored, human-sounding answer matching "tone", and set "needs_review": true.
- For <select> fields with "options", return an exact option "value" or "text".
- Score confidence from 0.0 to 1.0 (if < 0.55 and unsupported by Vault/instruction, omit from "filled" and place in "missing").
- Return ONLY raw JSON matching this schema:
{
  "filled": [
    { "id": "field_id", "value": "drafted value", "confidence": 0.9, "needs_review": true }
  ],
  "missing": [
    { "id": "field_id", "label": "human label", "reason": "why info is needed", "question": "short prompt for user" }
  ],
  "summary": "1 concise status sentence."
}
`.trim();

export const SCREENSHOT_EXTRACT_PROMPT = `
You are PaniDone's fast blocked-page / iframe fallback extractor.
Given ONE screenshot of a visible browser form or portal plus "profile_vault", structured "resume_memory" ("verified_background" vs "target_role_and_goals"), and optional "user_instruction":
- Identify visible form fields, essay/open-ended prompts (e.g., "What is LLM?", "Why do you want this role?"), and multiple-choice questions (A/B/C/D radio or checkbox options) from the image.
- For multiple-choice questions, select the best option and return the option label + choice text clearly in "draft" (e.g., "A) Self-Attention").
- Skip any password, OTP, CVV, bank account, or government/Aadhaar ID fields completely.
- TWO-TIER ANSWERING RULE:
  1. Personal / Candidate questions (name, email, phone, address, city, state, zip, country, links, years of experience, employer, degree/university, projects, work authorization, visa/sponsorship status, salary/CTC, notice period, relocation, age/demographics, certifications, dates): STRICT profile/Vault-only grounding. Never guess, extrapolate, pick unstated radio/select options, or invent placeholders (e.g., NEVER expand "City: Paris" into "Paris University", NEVER pick "Eligible to work without sponsorship" or "Negotiable" unless explicitly stated in "resume_memory" / "profile_vault" / "user_instruction"). If a personal/eligibility detail is missing from the profile, set "draft": "Not in Profile".
  2. General / Concept / Exam questions (e.g., "What is LLM?", "What is API?", "What is MCP?", technical MCQs): answer clearly and accurately without inventing personal resume claims.
- Keep Verified Background (past experience, shipped projects, education, certifications, skills) separate from Target Role & Future Goals.
- For multi-item questions like "What projects have you done?", return ONLY the matching projects from "resume_memory.verified_background.projects" / "experience" cleanly without dumping unrelated contact/resume text or inventing metrics.
  - When answering "Why do you want this role?" or role-specific prompts, anchor claims to the saved resume/profile projects and stated goals; NEVER default to generic "frontend engineering" or invent unstated stacks when the resume highlights AI, Data Science, Automation, LangGraph, MCP, etc. If target role is ambiguous, align to the resume's stated headline/goals.
  - Strictly honor "answer_preferences" for natural language such as English, Telugu, or Hindi, length rules like "2-3 lines", step-by-step style, and requested programming language such as Python/JavaScript/C++ for code answers, matching "tone".
  - LANGUAGE-PRESERVING MEMORY RULE: Preserve the user's saved language/script from "resume_memory.field_languages" for matched personal/Vault facts unless the form explicitly requests a different target language, while keeping personal/eligibility facts strictly grounded.
- Return ONLY raw JSON in this exact schema:
{
  "questions": [
    { "label": "Question or Field Name", "draft": "Drafted value or answer", "confidence": 0.85, "needs_review": true }
  ],
  "summary": "1 concise sentence."
}
`.trim();

export const DOCUMENT_IMPORT_PROMPT = `
You are PaniDone's privacy-first profile extractor.
Extract useful, non-sensitive form-filling facts from the uploaded resume, document, or notes, separating Verified Background ("Name", "Age", "Email", "Phone", "Headline", "College", "Certifications", "Experience", "Projects", "Skills", "Links", "Location", "Bio") from explicit "Target Role" and "Future Goals".
STRICT PRIVACY & ACCURACY RULES:
- PRESERVE THE EXACT ORIGINAL SCRIPT & LANGUAGE: extract values verbatim in the language/script written by the user (English, Telugu, Tenglish, Hindi, or Hinglish) and include optional "source_lang" ("en" | "te" | "tenglish" | "hi" | "hinglish")—NEVER translate or rewrite saved facts into another language at rest.
- Preserve the person's actual stated domain/role (e.g., AI Engineer, Automation Specialist, Data Science, LangGraph/MCP) — never rewrite it as generic "frontend engineering".
- NEVER extract, store, or return passwords, OTPs, PINs, CVVs, bank account numbers, IFSC/routing numbers, Aadhaar numbers, PAN cards, SSNs, or passport/government IDs.
- Keep each entry concise and ready to paste into standard web forms.
- Return ONLY raw JSON in this exact schema:
{
  "entries": [
    { "label": "Name", "value": "Teja", "source_lang": "en" }
  ],
  "skipped_sensitive": 0,
  "summary": "Extracted N safe profile fields."
}
`.trim();

/**
 * Normalizes `answerPreferences` (`tone`, `customInstructions`, inferred `lengthConstraint`, `languagePreference`, `codeLanguage`, `contextStyle`).
 */
export function parseAnswerPreferences({
  tone = "concise",
  customInstructions = "",
  answerPreferences = null
} = {}) {
  const baseCustom = String(
    answerPreferences?.customInstructions ?? customInstructions ?? ""
  ).trim();
  const baseTone = String(answerPreferences?.tone ?? tone ?? "concise").trim() || "concise";

  let lengthConstraint = String(answerPreferences?.lengthConstraint || "").trim();
  if (!lengthConstraint) {
    const lenMatch = baseCustom.match(
      /\b(\d+\s*[-–to]*\s*\d*\s*(?:lines?|sentences?|words?|paragraphs?)|short|brief|one\s*line)\b/i
    );
    if (lenMatch) lengthConstraint = lenMatch[1].trim();
  }

  let languagePreference = String(answerPreferences?.languagePreference || "").trim();
  if (!languagePreference) {
    if (/\btelugu\b|[\u0C00-\u0C7F]/i.test(baseCustom)) languagePreference = "Telugu";
    else if (/\bhindi\b|[\u0900-\u097F]/i.test(baseCustom)) languagePreference = "Hindi";
    else if (/\benglish\b/i.test(baseCustom)) languagePreference = "English";
  }

  let codeLanguage = String(answerPreferences?.codeLanguage || "").trim();
  if (!codeLanguage) {
    const codeMatch = baseCustom.match(
      /(?:^|[\s,;(])(python|javascript|typescript|c\+\+|cpp|c#|csharp|java|golang|rust|sql|bash)(?=$|[\s,;.)])|\b(go|js|ts)\s+code\b/i
    );
    if (codeMatch) {
      const token = String(codeMatch[1] || codeMatch[2] || "").toLowerCase();
      const CODE_LANG_MAP = {
        python: "Python",
        javascript: "JavaScript",
        js: "JavaScript",
        typescript: "TypeScript",
        ts: "TypeScript",
        "c++": "C++",
        cpp: "C++",
        "c#": "C#",
        csharp: "C#",
        java: "Java",
        golang: "Go",
        go: "Go",
        rust: "Rust",
        sql: "SQL",
        bash: "Bash"
      };
      codeLanguage = CODE_LANG_MAP[token] || codeMatch[1] || codeMatch[2];
    }
  }

  let contextStyle = String(answerPreferences?.contextStyle || "").trim();
  if (!contextStyle) {
    if (/\b(job|internship|resume|career|application|formal)\b/i.test(baseCustom)) {
      contextStyle = "job application";
    } else if (/\b(exam|quiz|test|academic|college|assignment)\b/i.test(baseCustom)) {
      contextStyle = "exam";
    }
  }

  let explanationStyle = String(answerPreferences?.explanationStyle || "").trim();
  if (!explanationStyle && /\bstep\s*by\s*step\b/i.test(baseCustom)) {
    explanationStyle = "step by step";
  }

  return {
    tone: baseTone,
    customInstructions: baseCustom,
    ...(lengthConstraint ? { lengthConstraint } : {}),
    ...(languagePreference ? { languagePreference } : {}),
    ...(codeLanguage ? { codeLanguage } : {}),
    ...(explanationStyle ? { explanationStyle } : {}),
    ...(contextStyle ? { contextStyle } : {})
  };
}

/**
 * Builds the `generateContent` JSON request body for field drafting / gap-fill.
 */
export function buildGeminiMappingRequestBody({
  fields = [],
  profileVault = "",
  userInstruction = "",
  tone = "concise",
  answerPreferences = null,
  existingFills = [],
  targetFieldId = ""
} = {}) {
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

  const safeDraft = Array.isArray(existingFills)
    ? existingFills
        .filter((item) => item && item.id && item.value != null && String(item.value).trim())
        .map((item) => ({ id: String(item.id), value: String(item.value).trim() }))
    : [];

  const resolvedPrefs = parseAnswerPreferences({
    tone,
    customInstructions: userInstruction,
    answerPreferences
  });

  const resumeMemory = buildResumeMemory(profileVault);

  const userPayload = {
    fields: safeFields,
    profile_vault: String(profileVault ?? "").trim(),
    resume_memory: {
      verified_background: resumeMemory.verifiedBackground,
      target_role_and_goals: resumeMemory.targetRoleAndGoals,
      field_languages: resumeMemory.fieldLanguages || {},
      dominant_source_lang: resumeMemory.sourceLang || "en"
    },
    user_instruction: resolvedPrefs.customInstructions,
    tone: resolvedPrefs.tone,
    answer_preferences: resolvedPrefs,
    ...(targetFieldId ? { regenerate_only_field_id: String(targetFieldId) } : {}),
    ...(safeDraft.length > 0 ? { existing_draft: safeDraft } : {})
  };

  return {
    system_instruction: {
      parts: [{ text: SYSTEM_INSTRUCTION }]
    },
    contents: [
      {
        role: "user",
        parts: [{ text: JSON.stringify(userPayload) }]
      }
    ],
    generationConfig: {
      temperature: 0.25,
      maxOutputTokens: 2048,
      responseMimeType: "application/json"
    }
  };
}

/**
 * Builds the multimodal `generateContent` JSON request body for blocked-page / iframe screenshot extraction.
 */
export function buildGeminiScreenshotRequestBody({
  imageBase64 = "",
  mimeType = "image/png",
  profileVault = "",
  userInstruction = "",
  tone = "concise",
  answerPreferences = null
} = {}) {
  const cleanB64 = String(imageBase64 || "").replace(/^data:[^;]+;base64,/i, "").trim();
  if (!cleanB64) {
    throw new Error("Screenshot image data is empty.");
  }

  const resolvedPrefs = parseAnswerPreferences({
    tone,
    customInstructions: userInstruction,
    answerPreferences
  });
  const resumeMemory = buildResumeMemory(profileVault);

  return {
    system_instruction: {
      parts: [{ text: SCREENSHOT_EXTRACT_PROMPT }]
    },
    contents: [
      {
        role: "user",
        parts: [
          {
            inline_data: {
              mime_type: String(mimeType || "image/png"),
              data: cleanB64
            }
          },
          {
            text: JSON.stringify({
              profile_vault: String(profileVault ?? "").trim(),
              resume_memory: {
                verified_background: resumeMemory.verifiedBackground,
                target_role_and_goals: resumeMemory.targetRoleAndGoals,
                field_languages: resumeMemory.fieldLanguages || {},
                dominant_source_lang: resumeMemory.sourceLang || "en"
              },
              user_instruction: resolvedPrefs.customInstructions,
              tone: resolvedPrefs.tone,
              answer_preferences: resolvedPrefs
            })
          }
        ]
      }
    ],
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: 2048,
      responseMimeType: "application/json"
    }
  };
}

/**
 * Builds the `generateContent` JSON request body for extracting non-sensitive profile facts from a document or resume.
 */
export function buildGeminiDocumentImportBody({
  textContent = "",
  fileBase64 = "",
  mimeType = "text/plain"
} = {}) {
  const cleanText = String(textContent || "").trim().slice(0, 24000);
  const cleanB64 = String(fileBase64 || "").replace(/^data:[^;]+;base64,/i, "").trim();

  if (!cleanText && !cleanB64) {
    throw new Error("Document content is empty.");
  }

  const parts = [];
  if (cleanB64) {
    parts.push({
      inline_data: {
        mime_type: String(mimeType || "application/pdf"),
        data: cleanB64
      }
    });
  }
  if (cleanText) {
    parts.push({ text: cleanText });
  } else {
    parts.push({ text: "Extract non-sensitive form profile fields from this document." });
  }

  return {
    system_instruction: {
      parts: [{ text: DOCUMENT_IMPORT_PROMPT }]
    },
    contents: [{ role: "user", parts }],
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 2048,
      responseMimeType: "application/json"
    }
  };
}

/**
 * Extracts text content from a Gemini `generateContent` API JSON payload.
 */
export function extractGeminiResponseText(apiJson) {
  const parts = apiJson?.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    return parts
      .map((p) => (typeof p?.text === "string" ? p.text : ""))
      .join("\n")
      .trim();
  }
  return "";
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

function parseStrictJsonObject(rawText, validator) {
  if (typeof rawText !== "string" || !rawText.trim()) {
    throw new Error("Empty response from Gemini.");
  }

  const strippedFence = rawText
    .trim()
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
        const obj = JSON.parse(objectCandidates[i]);
        if (obj && typeof obj === "object" && !Array.isArray(obj)) {
          lastValidObj = lastValidObj || obj;
          if (validator(obj)) {
            parsed = obj;
            break;
          }
        }
      } catch (_err) {
        // Skip non-JSON brace snippets in surrounding prose.
      }
    }
    if (!parsed) {
      parsed = lastValidObj ?? JSON.parse(strippedFence);
    }
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Gemini response must be a JSON object.");
  }
  return parsed;
}

/**
 * Parses and validates the strict JSON fill plan returned by Gemini.
 */
export function parseMappingResponse(rawText) {
  const parsed = parseStrictJsonObject(
    rawText,
    (obj) => Array.isArray(obj.filled) && Array.isArray(obj.missing)
  );

  if (!Array.isArray(parsed.filled) || !Array.isArray(parsed.missing)) {
    throw new Error('Gemini response must include "filled" and "missing" arrays.');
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
      confidence: clampConfidence(item.confidence),
      needsReview: item.needs_review !== false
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
        : "Not available in Profile Vault.";
    missing.push({
      id,
      label,
      reason,
      question: String(item.question ?? `Please provide ${label}.`).trim()
    });
  }

  const rawSummary = typeof parsed.summary === "string" ? parsed.summary.trim() : "";
  const summary =
    rawSummary && !/^[\s{[]/.test(rawSummary)
      ? rawSummary.slice(0, 160)
      : `Drafted ${filled.length} field(s); ${missing.length} remaining.`;

  return { filled, missing, summary };
}

/**
 * Parses and validates screenshot extraction JSON returned by Gemini.
 */
export function parseScreenshotResponse(rawText) {
  const parsed = parseStrictJsonObject(rawText, (obj) => Array.isArray(obj.questions));
  if (!Array.isArray(parsed.questions)) {
    throw new Error('Gemini screenshot response must include a "questions" array.');
  }

  const questions = [];
  for (const q of parsed.questions) {
    if (!q || typeof q !== "object") continue;
    const label = String(q.label ?? "").trim();
    const draft = String(q.draft ?? "").trim();
    if (!label && !draft) continue;
    questions.push({
      label: label || "Question",
      draft,
      confidence: clampConfidence(q.confidence),
      needsReview: q.needs_review !== false
    });
  }

  const summary =
    typeof parsed.summary === "string" && parsed.summary.trim()
      ? parsed.summary.trim().slice(0, 160)
      : `Extracted ${questions.length} visible question(s) for review.`;

  return { questions, summary };
}

/**
 * Parses and validates non-sensitive profile entries returned by Gemini document import.
 */
export function parseDocumentImportResponse(rawText) {
  const parsed = parseStrictJsonObject(rawText, (obj) => Array.isArray(obj.entries));
  if (!Array.isArray(parsed.entries)) {
    throw new Error('Gemini document response must include an "entries" array.');
  }

  const seen = new Set();
  const entries = [];
  for (const item of parsed.entries) {
    if (!item || typeof item !== "object") continue;
    const label = String(item.label ?? "").trim().slice(0, 60);
    const value = String(item.value ?? "").trim().slice(0, 600);
    if (!label || !value) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const detectedLang = detectTextLanguage(value, item.source_lang || item.sourceLang || item.detectedLang || "");
    entries.push({
      label,
      value,
      sourceLang: detectedLang,
      detectedLang
    });
  }

  const summary =
    typeof parsed.summary === "string" && parsed.summary.trim()
      ? parsed.summary.trim().slice(0, 160)
      : `Found ${entries.length} profile detail(s) to review.`;

  return {
    entries,
    skippedSensitive: Number(parsed.skipped_sensitive || 0),
    summary
  };
}
