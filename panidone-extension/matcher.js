/**
 * Local deterministic Profile Vault matcher and sensitive-field guardrail.
 * Populates Verified Vault Facts locally in <10ms without any network roundtrip.
 */

export const SENSITIVE_PATTERN =
  /(\bpassword\b|\bpasscode\b|\bpassphrase\b|\bpwd\b|\bpin\b|\botp\b|\bone[-_\s]?time\b|\baadhaar\b|\badhar\b|\bgov(?:ernmen)?t\s*id\b|\bpan\s*(?:card|no|number)?\b|\bcvv\b|\bcvc\b|\bssn\b|\bpassport\b|\bbank\s*account\b|\brouting\s*(?:no|number)?\b|\bifsc\b|\bcredit\s*card\b|\bdebit\s*card\b|\btax\s*id\b|\b(?:api|secret|private)\s*key\b|\baccess\s*token\b|\bAIza[0-9A-Za-z_-]{20,}\b|\bsk-[A-Za-z0-9_-]{16,}\b|\bghp_[A-Za-z0-9]{20,}\b|\b\d{4}[-\s]\d{4}[-\s]\d{4}(?:[-\s]\d{4})?\b|\b\d{3}-\d{2}-\d{4}\b)/i;

const PASSWORD_PATTERN = /(\bpassword\b|\bpasscode\b|\bpassphrase\b|\bpwd\b|\bpin\b)/i;

const NON_PERSONAL_NAME_PATTERN =
  /\b(?:company|org(?:anization)?|employer|business|firm|startup|project|domain|team|user|account|bank|college|school|university|institute|product|app|repo(?:sitory)?|file|event|track|city|street|emergency|father(?:'s|s)?|mother(?:'s|s)?|parent(?:'s|s)?|spouse(?:'s|s)?|guardian(?:'s|s)?)\s*name\b|\bname\s+of\s+(?:the\s+)?(?:company|org(?:anization)?|project|school|college|university|institute|team|business|firm|startup|bank)\b/i;

export const CALM_SENSITIVE_NOTICE =
  "Please don't give bank details, passwords, or private IDs.";

export const PASSWORD_WARNING_NOTICE =
  "Be careful with your passwords—don't save them here. Enter passwords yourself.";

export const NOT_IN_RESUME_MARKER = "Not in Profile";

export function isNotInProfileValue(value) {
  return /^not in (?:profile|resum[e])\b/i.test(String(value || "").trim());
}

const SUPPORTED_LANG_MAP = new Map([
  ["en", "en"],
  ["english", "en"],
  ["te", "te"],
  ["telugu", "te"],
  ["tenglish", "tenglish"],
  ["hi", "hi"],
  ["hindi", "hi"],
  ["hinglish", "hinglish"]
]);

/**
 * Detects the script/language tag of user text (`en`, `te`, `tenglish`, `hi`, `hinglish`, or explicit hint)
 * without mutating or translating the text itself.
 */
export function detectTextLanguage(text, hintLang = "") {
  const raw = String(text || "").trim();
  const normalizedHint = SUPPORTED_LANG_MAP.get(String(hintLang || "").trim().toLowerCase()) || "";

  if (/[\u0C00-\u0C7F]/.test(raw)) {
    return "te";
  }
  if (/[\u0900-\u097F]/.test(raw)) {
    return "hi";
  }
  if (
    /\b(naa|peru|nenu|cheppu|telugu|vachina|unnayi|chestanu|chadhuvutunna|chaduvaanu|andi|gaaru|ela|nundi|varaku|tenglish)\b/i.test(
      raw
    )
  ) {
    return "tenglish";
  }
  if (
    /\b(mera|naam|hai|hoon|kya|kaise|karta|karti|karunga|chahiye|nahi|aur|mein|acha|theek|hinglish)\b/i.test(
      raw
    )
  ) {
    return "hinglish";
  }
  if (normalizedHint) {
    return normalizedHint;
  }
  return "en";
}

const MULTILINGUAL_FIELD_ALIASES = [
  {
    canonical: "company",
    re: /(?:^|\b)(?:company|organization|employer)(?:\b|$)|(?:కంపెనీ|संस्था|कंपनी)/iu
  },
  {
    canonical: "projects",
    re: /(?:^|\b)(?:projects?|portfolio\s*projects?)(?:\b|$)|(?:ప్రాజెక్టులు|प्रोजेक्ट)/iu
  },
  {
    canonical: "yearsOfExperience",
    re: /(?:^|\b)(?:years?\s*of\s*experience|total\s*experience|work\s*experience\s*years?|yoe)(?:\b|$)|(?:అనుభవ\s*సంవత్సరాలు)/iu
  },
  {
    canonical: "workAuth",
    re: /(?:^|\b)(?:work\s*authorization|work\s*eligibility|employment\s*eligibility|eligible\s*to\s*work|right\s*to\s*work|visa(?:\s*status|\s*sponsorship)?|authorized\s*to\s*work|require\s*sponsorship|sponsorship|work\s*permit|citizenship|immigration\s*status)(?:\b|$)|(?:వీసా|వర్క్\s*పర్మిట్|వీసా\s*స్థాయి|वीज़ा|नागरिकता)/iu
  },
  {
    canonical: "email",
    re: /(?:^|\b)(?:e-?mail|mail\s*id)(?:\b|$)|(?:ఈమెయిల్|ఇమెయిల్|ईमेल|इमेल)/iu
  },
  {
    canonical: "phone",
    re: /(?:^|\b)(?:phone|mobile|telephone|contact(?:\s*no|\s*number)?|tel|whatsapp)(?:\b|$)|(?:ఫోన్|ఫోన్\s*నంబర్|మోబైల్|फ़ोन|मोबाइल|संपर्क)/iu
  },
  {
    canonical: "location",
    re: /(?:^|\b)(?:city|location|hometown|ooru|uru|shehar)(?:\b|$)|(?:నగరం|ఊరు|లోకేషన్|शहर|स्थान)/iu
  },
  {
    canonical: "address",
    re: /(?:^|\b)(?:address|street(?:\s*address)?)(?:\b|$)|(?:చిరునామా|అడ్రస్|पता)/iu
  },
  {
    canonical: "education",
    re: /(?:^|\b)(?:education|college|university|institute|school|degree|qualification|major|branch)(?:\b|$)|(?:చదువు|విద్య|కళాశాల|విశ్వవిద్యాలయం|शिक्षा|कॉलेज)/iu
  },
  {
    canonical: "experience",
    re: /(?:^|\b)(?:experience|work\s*experience|past\s*experience|internships?|anubhavam)(?:\b|$)|(?:అనుభవం|अनुभव)/iu
  },
  {
    canonical: "skills",
    re: /(?:^|\b)(?:skills?|tech\s*stack|technologies)(?:\b|$)|(?:నైపుణ్యాలు|कौशल)/iu
  },
  {
    canonical: "bio",
    re: /(?:^|\b)(?:bio|about|summary|intro)(?:\b|$)|(?:బయో|పరిచయం|परिचय)/iu
  },
  {
    canonical: "name",
    re: /(?:^|\b)(?:full\s*name|your\s*name|applicant\s*name|student\s*name|candidate\s*name|first\s*name|name|peru|naam)(?:\b|$)|(?:పేరు|నా\s*పేరు|పూర్తి\s*పేరు|नाम|पूरा\s*नाम)/iu
  }
];

/**
 * Normalizes multilingual / code-mixed field or Vault labels to canonical lookup keys
 * strictly for lookup/scoring without modifying stored Vault text.
 */
export function resolveCanonicalFieldKey(text) {
  const raw = String(text || "").trim();
  if (!raw) return "";
  for (const rule of MULTILINGUAL_FIELD_ALIASES) {
    if (rule.canonical === "name" && isNonPersonalNameHint(raw)) continue;
    if (rule.canonical === "projects" && /\bproject\s*name\b/i.test(raw)) continue;
    if (rule.re.test(raw)) return rule.canonical;
  }
  return "";
}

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
  const text = String(hint || "");
  if (isNonPersonalNameHint(text)) {
    return false;
  }
  return (
    /\b(full\s*name|your\s*name|applicant\s*name|student\s*name|candidate\s*name|first\s*name|name|peru|naam)\b/i.test(
      text
    ) || /(?:పేరు|నా\s*పేరు|పూర్తి\s*పేరు|नाम|पूरा\s*नाम)/u.test(text)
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
    safeEntries.push({
      label,
      value,
      sourceLang: detectTextLanguage(value, item?.sourceLang || item?.detectedLang),
      detectedLang: detectTextLanguage(value, item?.detectedLang || item?.sourceLang)
    });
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
export function parseVaultFacts(vaultInput) {
  const isEntryArray = Array.isArray(vaultInput);
  const text = isEntryArray ? vaultEntriesToText(vaultInput) : String(vaultInput || "");
  const facts = {};
  const customPairs = [];
  const fieldLangs = {};

  const assignFactFromPair = (rawKey, rawVal, explicitLang = "") => {
    const cleanKey = String(rawKey || "").trim().toLowerCase();
    const cleanVal = String(rawVal || "").trim();
    if (!cleanKey || !cleanVal || isSensitiveText(`${cleanKey} ${cleanVal}`)) return;

    const lang = detectTextLanguage(cleanVal, explicitLang);
    customPairs.push({ key: cleanKey, value: cleanVal, sourceLang: lang, detectedLang: lang });
    fieldLangs[cleanKey] = lang;

    if (/^(full\s*)?name$/.test(cleanKey)) {
      facts.name = cleanVal;
      fieldLangs.name = lang;
    } else if (/^e-?mail$/.test(cleanKey)) {
      facts.email = cleanVal;
      fieldLangs.email = lang;
    } else if (/^(phone|mobile|contact|tel)$/.test(cleanKey)) {
      facts.phone = cleanVal;
      fieldLangs.phone = lang;
    } else if (/^(target\s*role|desired\s*role|applying\s*(?:for|as)|preferred\s*role)$/.test(cleanKey)) {
      facts.targetRole = cleanVal;
      fieldLangs.targetRole = lang;
    } else if (/^(future\s*goals?|career\s*goals?|goals?|objective|career\s*objective)$/.test(cleanKey)) {
      facts.futureGoals = cleanVal;
      fieldLangs.futureGoals = lang;
    } else if (/^(headline|profile\s*headline)$/.test(cleanKey)) {
      facts.headline = cleanVal;
      fieldLangs.headline = lang;
    } else if (/^(role|title|occupation)$/.test(cleanKey)) {
      facts.role = cleanVal;
      fieldLangs.role = lang;
    } else if (/^(years?\s*of\s*experience|total\s*experience|work\s*experience\s*years?|yoe)$/.test(cleanKey)) {
      facts.yearsOfExperience = cleanVal;
      fieldLangs.yearsOfExperience = lang;
    } else if (/^(work\s*authorization|work\s*eligibility|employment\s*eligibility|right\s*to\s*work|visa(\s*status|\s*sponsorship)?|sponsorship|work\s*permit|authorized\s*to\s*work|citizenship|immigration\s*status)$/.test(cleanKey)) {
      facts.workAuth = cleanVal;
      fieldLangs.workAuth = lang;
    } else if (/^(experience|work\s*experience|past\s*experience|internships?)$/.test(cleanKey)) {
      facts.experience = cleanVal;
      fieldLangs.experience = lang;
    } else if (/^(certifications?|certificates?|credentials?)$/.test(cleanKey)) {
      facts.certifications = cleanVal;
      fieldLangs.certifications = lang;
    } else if (/^(bio|about|summary)$/.test(cleanKey)) {
      facts.bio = cleanVal;
      fieldLangs.bio = lang;
    } else if (/^(projects?|portfolio\s*projects?)$/.test(cleanKey)) {
      facts.projects = cleanVal;
      fieldLangs.projects = lang;
    } else if (/^(skills?|tech\s*stack)$/.test(cleanKey)) {
      facts.skills = cleanVal;
      fieldLangs.skills = lang;
    } else if (/^(links?|url|website|portfolio|github|linkedin)$/.test(cleanKey)) {
      facts.links = cleanVal;
      fieldLangs.links = lang;
    } else if (/^(city|location|hometown)$/.test(cleanKey)) {
      facts.location = cleanVal;
      fieldLangs.location = lang;
    } else if (/^(state|province|region)$/.test(cleanKey)) {
      facts.state = cleanVal;
      fieldLangs.state = lang;
    } else if (/^(address|street(\s*address)?)$/.test(cleanKey)) {
      facts.address = cleanVal;
      fieldLangs.address = lang;
    } else if (/^(zip|postal(\s*code)?|pin\s*code)$/.test(cleanKey)) {
      facts.zip = cleanVal;
      fieldLangs.zip = lang;
    } else if (/^country$/.test(cleanKey)) {
      facts.country = cleanVal;
      fieldLangs.country = lang;
    } else if (/^(company|organization|employer)$/.test(cleanKey)) {
      facts.company = cleanVal;
      fieldLangs.company = lang;
    } else if (/^(education|college|university|degree|major|branch|gpa|cgpa)$/.test(cleanKey)) {
      if (/gpa|cgpa/.test(cleanKey)) {
        facts.gpa = cleanVal;
        fieldLangs.gpa = lang;
      } else {
        facts.education = cleanVal;
        fieldLangs.education = lang;
      }
    } else if (/^(dob|date\s*of\s*birth)$/.test(cleanKey)) {
      facts.dob = cleanVal;
      fieldLangs.dob = lang;
    } else {
      const canonical = resolveCanonicalFieldKey(cleanKey);
      if (canonical && !facts[canonical]) {
        facts[canonical] = cleanVal;
        fieldLangs[canonical] = lang;
      }
    }
  };

  if (isEntryArray) {
    for (const entry of vaultInput) {
      if (!entry || entry.enabled === false) continue;
      assignFactFromPair(entry.label, entry.value, entry.sourceLang || entry.detectedLang || "");
    }
  } else {
    for (const line of text.split(/\n+/)) {
      const idx = line.indexOf(":");
      if (idx <= 0) continue;
      assignFactFromPair(line.slice(0, idx), line.slice(idx + 1));
    }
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
      fieldLangs.name = detectTextLanguage(facts.name);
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
  facts._fieldLangs = fieldLangs;
  return facts;
}

/**
 * Separates non-sensitive resume/Vault details into Verified Background vs Target Role & Future Goals
 * so Gemini prompts and fallback guards never hallucinate unrelated roles like generic frontend.
 * @param {string|Array<{label?: string, value?: string, enabled?: boolean}>} vaultInput
 */
export function buildResumeMemory(vaultInput) {
  const text = Array.isArray(vaultInput) ? vaultEntriesToText(vaultInput) : String(vaultInput || "").trim();
  const facts = parseVaultFacts(Array.isArray(vaultInput) ? vaultInput : text);
  const fieldLanguages = { ...(facts._fieldLangs || {}) };
  const langCounts = new Map();
  for (const lang of Object.values(fieldLanguages)) {
    if (!lang) continue;
    langCounts.set(lang, (langCounts.get(lang) || 0) + 1);
  }
  let dominantLang = detectTextLanguage(text);
  let bestCount = 0;
  for (const [lang, count] of langCounts.entries()) {
    if (lang !== "en" && count >= bestCount) {
      bestCount = count;
      dominantLang = lang;
    }
  }

  const verifiedBackground = {};
  if (facts.name) verifiedBackground.name = facts.name;
  if (facts.email) verifiedBackground.email = facts.email;
  if (facts.phone) verifiedBackground.phone = facts.phone;
  if (facts.location) verifiedBackground.location = facts.location;
  if (facts.state) verifiedBackground.state = facts.state;
  if (facts.address) verifiedBackground.address = facts.address;
  if (facts.zip) verifiedBackground.zip = facts.zip;
  if (facts.country) verifiedBackground.country = facts.country;
  if (facts.company) verifiedBackground.company = facts.company;
  if (facts.headline) verifiedBackground.headline = facts.headline;
  if (facts.role) verifiedBackground.currentOrPastRole = facts.role;
  if (facts.education) verifiedBackground.education = facts.education;
  if (facts.certifications) verifiedBackground.certifications = facts.certifications;
  if (facts.projects) verifiedBackground.projects = facts.projects;
  if (facts.experience) verifiedBackground.experience = facts.experience;
  if (facts.yearsOfExperience) verifiedBackground.yearsOfExperience = facts.yearsOfExperience;
  if (facts.workAuth) verifiedBackground.workAuth = facts.workAuth;
  if (facts.skills) verifiedBackground.skills = facts.skills;
  if (facts.bio) verifiedBackground.bio = facts.bio;
  if (facts.links) verifiedBackground.links = facts.links;

  const targetRoleAndGoals = {};
  if (facts.targetRole) targetRoleAndGoals.targetRole = facts.targetRole;
  if (facts.futureGoals) targetRoleAndGoals.futureGoals = facts.futureGoals;

  return {
    verifiedBackground,
    targetRoleAndGoals,
    fieldLanguages,
    sourceLang: dominantLang,
    detectedLang: dominantLang,
    mentionsFrontend: /\bfront[-\s]?end\b/i.test(text),
    rawSummary: text
  };
}

/**
 * Guards role-specific drafts against generic "frontend" drift when the user's saved resume/profile
 * specifies AI, Automation, Data Science, or other domains without mentioning frontend.
 */
export function repairRoleGroundingDraft({ label = "", draft = "", resumeMemory = null } = {}) {
  const rawDraft = String(draft ?? "").trim();
  if (!rawDraft || !resumeMemory || resumeMemory.mentionsFrontend) {
    return { draft: rawDraft, repaired: false };
  }

  const hasFrontendDrift = /\bfront[-\s]?end\b/i.test(rawDraft);
  if (!hasFrontendDrift) {
    return { draft: rawDraft, repaired: false };
  }

  const bg = resumeMemory.verifiedBackground || {};
  const goals = resumeMemory.targetRoleAndGoals || {};
  const focus =
    goals.targetRole ||
    goals.futureGoals ||
    bg.headline ||
    bg.currentOrPastRole ||
    "";
  const evidenceParts = [bg.projects, bg.experience, bg.skills, bg.certifications, bg.education]
    .map((v) => String(v || "").trim())
    .filter(Boolean)
    .slice(0, 3);

  if (!focus && evidenceParts.length === 0) {
    return { draft: rawDraft, repaired: false };
  }

  const isRoleQuestion = /\b(why\b.*\brole|why\s+join|target\s*role|career\s*goal|interested|role|position|bio|about)\b/i.test(
    String(label || "")
  );
  if (!isRoleQuestion && !focus) {
    return { draft: rawDraft, repaired: false };
  }

  const evidenceText = evidenceParts.join("; ");
  const repairedDraft =
    focus && evidenceText
      ? `My focus is ${focus}, backed by my work in ${evidenceText}. I want to contribute that hands-on experience to this role.`
      : focus
        ? `My focus is ${focus}, and I want to apply that directly in this role.`
        : `My background includes ${evidenceText}, which I want to apply directly to this role.`;

  return { draft: repairedDraft, repaired: true };
}

/**
 * Validates that a model-generated answer for a factual/personal-record field (education, employer,
 * certification, date, location, or projects) is actually grounded in `resumeMemory` or `userInstruction`
 * instead of extrapolating entities (e.g. expanding `City: Paris` into `"Paris University"`).
 */
export function validateGroundedFieldValue({
  label = "",
  value = "",
  resumeMemory = null,
  userInstruction = ""
} = {}) {
  const rawVal = String(value ?? "").trim();
  if (!rawVal) {
    return { grounded: false, value: "", reason: NOT_IN_RESUME_MARKER };
  }
  if (isNotInProfileValue(rawVal)) {
    return { grounded: false, value: NOT_IN_RESUME_MARKER, reason: NOT_IN_RESUME_MARKER };
  }

  const labelText = String(label || "").trim();
  const canonicalLabelKey = resolveCanonicalFieldKey(labelText);
  const bg = resumeMemory?.verifiedBackground || {};
  const goals = resumeMemory?.targetRoleAndGoals || {};
  const corpus = `${resumeMemory?.rawSummary || ""}\n${String(userInstruction || "")}`.toLowerCase();

  const normalizeWords = (str) =>
    (String(str || "").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || []).filter(
      (w) => w.length >= 2 && !/^\d$/.test(w)
    );

  const tokenMatchesText = (haystack, token) => {
    const source = String(haystack || "").toLowerCase();
    const tok = String(token || "").toLowerCase();
    if (!source || !tok) return false;
    if (/^[a-z0-9]+$/i.test(tok)) {
      return new RegExp(`\\b${escapeRegExp(tok)}\\b`, "i").test(source);
    }
    return new RegExp(`(?:^|[^\\p{L}\\p{M}\\p{N}_])${escapeRegExp(tok)}(?:$|[^\\p{L}\\p{M}\\p{N}_])`, "iu").test(source);
  };

  const genericEntityStopwords = new Set([
    "university",
    "college",
    "institute",
    "school",
    "academy",
    "technology",
    "engineering",
    "science",
    "company",
    "corp",
    "inc",
    "ltd",
    "llc",
    "certified",
    "certificate",
    "certification",
    "bachelor",
    "master",
    "degree",
    "btech",
    "mtech",
    "from",
    "the",
    "and",
    "for",
    "with"
  ]);

  const checkFactualCategory = (categoryTextPresent, rawCandidate) => {
    const valTokens = normalizeWords(rawCandidate).filter((w) => !genericEntityStopwords.has(w));
    const categoryBlob = `${String(categoryTextPresent || "")} ${String(userInstruction || "")}`.toLowerCase();
    const matchesCategoryExactPhrase =
      Boolean(String(categoryTextPresent || "").trim() || String(userInstruction || "").trim()) &&
      categoryBlob.includes(rawCandidate.toLowerCase());
    const matchesCorpusExactPhrase = corpus.includes(rawCandidate.toLowerCase());

    if (!categoryTextPresent) {
      if (!matchesCorpusExactPhrase) return false;
      if (valTokens.length === 0) return false;
      return valTokens.every((tok) => tokenMatchesText(corpus, tok));
    }
    if (matchesCategoryExactPhrase) {
      return true;
    }
    if (valTokens.length === 0) {
      return tokenMatchesText(categoryBlob, rawCandidate);
    }
    return valTokens.every((tok) => tokenMatchesText(categoryBlob, tok));
  };

  if (canonicalLabelKey === "education" || /\b(university|college|institute|school|academy|degree|qualification|major|branch|gpa|cgpa)\b/i.test(labelText)) {
    const bioEdu = /\b(educat|college|universit|institute|b\.?tech|m\.?tech|bachelor|master|degree|cgpa|gpa|graduat|school)\b/i.test(bg.bio || "") ? bg.bio : "";
    const eduSource = [bg.education, bioEdu].filter(Boolean).join(" ");
    if (!checkFactualCategory(eduSource, rawVal)) {
      return { grounded: false, value: NOT_IN_RESUME_MARKER, reason: NOT_IN_RESUME_MARKER };
    }
  } else if (canonicalLabelKey === "company" || /\b(company|employer|organization|firm|workplace)\b/i.test(labelText)) {
    const bioWork = /\b(work|company|intern|employer|engineer|developer|built|experience)\b/i.test(bg.bio || "") ? bg.bio : "";
    const empSource = [bg.experience, bg.currentOrPastRole, bioWork].filter(Boolean).join(" ");
    if (!checkFactualCategory(empSource, rawVal)) {
      return { grounded: false, value: NOT_IN_RESUME_MARKER, reason: NOT_IN_RESUME_MARKER };
    }
  } else if (/\b(certifications?|certificates?|licenses?|credentials?)\b/i.test(labelText)) {
    const bioCert = /\b(certif|aws|gcp|azure|license|credential|badge)\b/i.test(bg.bio || "") ? bg.bio : "";
    const certSource = [bg.certifications, bg.skills, bioCert].filter(Boolean).join(" ");
    if (!checkFactualCategory(certSource, rawVal)) {
      return { grounded: false, value: NOT_IN_RESUME_MARKER, reason: NOT_IN_RESUME_MARKER };
    }
  } else if (canonicalLabelKey === "yearsOfExperience" || /\b(years?\s*of\s*experience|total\s*experience|how\s+many\s+years.*experience|experience\s*\(years\)|yoe)\b/i.test(labelText)) {
    const yoeSource = `${[bg.yearsOfExperience, bg.experience, bg.bio].filter(Boolean).join(" ")} ${String(userInstruction || "")}`.trim();
    const valDigits = rawVal.match(/\d+(?:\.\d+)?/g) || [];
    const hasGroundedNumber =
      valDigits.length > 0 && valDigits.every((d) => new RegExp(`\\b${escapeRegExp(d)}\\b`).test(yoeSource));
    const hasGroundedWord = !valDigits.length && Boolean(yoeSource) && yoeSource.toLowerCase().includes(rawVal.toLowerCase());
    if (!yoeSource || (!hasGroundedNumber && !hasGroundedWord)) {
      return { grounded: false, value: NOT_IN_RESUME_MARKER, reason: NOT_IN_RESUME_MARKER };
    }
  } else if (canonicalLabelKey === "workAuth" || /\b(work\s*authorization|work\s*eligibility|employment\s*eligibility|eligible\s*to\s*work|right\s*to\s*work|visa(\s*status|\s*sponsorship)?|authorized\s*to\s*work|require\s*sponsorship|sponsorship|work\s*permit|citizenship|immigration\s*status)\b/i.test(labelText)) {
    const bioAuth = /\b(authoriz|visa|sponsor|citizen|permit|eligib|green\s*card|h-?1b|opt|cpt|ead|pr)\b/i.test(bg.bio || "") ? bg.bio : "";
    const authSource = `${[bg.workAuth, bioAuth].filter(Boolean).join(" ")} ${String(userInstruction || "")}`.trim();
    if (!authSource || !checkFactualCategory(authSource, rawVal)) {
      return { grounded: false, value: NOT_IN_RESUME_MARKER, reason: NOT_IN_RESUME_MARKER };
    }
  } else if (/\be-?mail\b/i.test(labelText)) {
    const emailSource = `${[bg.email].filter(Boolean).join(" ")} ${String(userInstruction || "")}`.toLowerCase();
    if (!emailSource.includes(rawVal.toLowerCase())) {
      return { grounded: false, value: NOT_IN_RESUME_MARKER, reason: NOT_IN_RESUME_MARKER };
    }
  } else if (/\b(phone|mobile|telephone|contact\s*number)\b/i.test(labelText)) {
    const phoneSource = `${[bg.phone].filter(Boolean).join(" ")} ${String(userInstruction || "")}`.replace(/\D/g, "");
    const candidateDigits = rawVal.replace(/\D/g, "");
    if (!candidateDigits || !phoneSource.includes(candidateDigits)) {
      return { grounded: false, value: NOT_IN_RESUME_MARKER, reason: NOT_IN_RESUME_MARKER };
    }
  } else if (/\b(graduation|start\s*date|end\s*date|dob|date\s*of\s*birth|joining\s*date)\b/i.test(labelText)) {
    const dateTokens = rawVal.match(/\b\d{4}\b|\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/g) || [];
    if (dateTokens.length > 0 && dateTokens.some((d) => !corpus.includes(d))) {
      return { grounded: false, value: NOT_IN_RESUME_MARKER, reason: NOT_IN_RESUME_MARKER };
    }
  } else if (
    canonicalLabelKey === "location" ||
    canonicalLabelKey === "address" ||
    /\b(city|location|hometown|address|street|state|province|region|zip|postal|pin\s*code|country)\b/i.test(labelText)
  ) {
    const locTokens = normalizeWords(rawVal);
    if (locTokens.length > 0 && !locTokens.every((t) => tokenMatchesText(corpus, t))) {
      return { grounded: false, value: NOT_IN_RESUME_MARKER, reason: NOT_IN_RESUME_MARKER };
    }
  } else if (/\b(?:father(?:'s|s)?|mother(?:'s|s)?|spouse(?:'s|s)?|guardian(?:'s|s)?|emergency\s*contact)\s*name\b/i.test(labelText)) {
    const relTokens = normalizeWords(rawVal);
    if (!relTokens.length || !relTokens.every((t) => tokenMatchesText(corpus, t))) {
      return { grounded: false, value: NOT_IN_RESUME_MARKER, reason: NOT_IN_RESUME_MARKER };
    }
  } else if (
    (canonicalLabelKey === "name" || isPersonalNameHint(labelText)) &&
    !/\b(?:what\s+is|explain|define|name\s+(?:an|some|two|three|the)\s+examples?)\b/i.test(labelText)
  ) {
    const nameSource = [bg.name].filter(Boolean).join(" ");
    if (!checkFactualCategory(nameSource, rawVal)) {
      return { grounded: false, value: NOT_IN_RESUME_MARKER, reason: NOT_IN_RESUME_MARKER };
    }
  } else if (
    /\b(linkedin|github|portfolio|website|personal\s*site|blog)\b/i.test(labelText) &&
    !/\b(?:what\s+is|explain|define)\b/i.test(labelText)
  ) {
    const linkSource = `${[bg.links, bg.bio].filter(Boolean).join(" ")} ${String(userInstruction || "")}`.toLowerCase();
    if (!linkSource.trim() || !linkSource.includes(rawVal.toLowerCase())) {
      return { grounded: false, value: NOT_IN_RESUME_MARKER, reason: NOT_IN_RESUME_MARKER };
    }
  } else if (
    /\b(?:salary|ctc|compensation|expected\s*(?:pay|salary|ctc|compensation)|current\s*(?:pay|salary|ctc|compensation)|notice\s*period|willing\s*to\s*relocate|relocat(?:e|ion)|gender|pronouns|veteran|disability|race|ethnicity|marital\s*status|your\s+age|candidate\s+age|^age$)\b/i.test(
      labelText
    )
  ) {
    const candTokens = normalizeWords(rawVal);
    if (!corpus.trim() || (candTokens.length > 0 && !candTokens.every((t) => tokenMatchesText(corpus, t))) || (candTokens.length === 0 && !corpus.includes(rawVal.toLowerCase()))) {
      return { grounded: false, value: NOT_IN_RESUME_MARKER, reason: NOT_IN_RESUME_MARKER };
    }
  } else if (canonicalLabelKey === "projects" || /\b(projects?\s+(?:have\s+you\s+done|built|summary|list)|your\s+projects?|past\s+projects?)\b/i.test(labelText)) {
    const projSource = [bg.projects, bg.experience, bg.bio].filter(Boolean).join(" ");
    if (!projSource && !corpus.includes(rawVal.toLowerCase())) {
      return { grounded: false, value: NOT_IN_RESUME_MARKER, reason: NOT_IN_RESUME_MARKER };
    }
  }

  // Still check role-drift on role/goal questions
  const roleCheck = repairRoleGroundingDraft({ label: labelText, draft: rawVal, resumeMemory });
  if (roleCheck.repaired) {
    return { grounded: true, value: roleCheck.draft, repaired: true, reason: "" };
  }
  void goals;
  return { grounded: true, value: rawVal, repaired: false, reason: "" };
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
  const canonicalPair = resolveCanonicalFieldKey(cleanKey);
  const target = `${label} ${placeholder}`.toLowerCase();
  const canonicalTarget = resolveCanonicalFieldKey(target);
  if (canonicalPair && canonicalTarget && canonicalPair === canonicalTarget) {
    return true;
  }
  const rawTokens = cleanKey.match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  const longTokens = rawTokens.filter((w) => w.length >= 3);
  const keyWords = longTokens.length > 0 ? longTokens : rawTokens.filter((w) => w.length >= 2);
  if (keyWords.length === 0) {
    return target.includes(cleanKey);
  }
  return keyWords.every((w) =>
    /^[a-z0-9]+$/i.test(w)
      ? new RegExp(`\\b${escapeRegExp(w)}\\b`, "i").test(target)
      : target.includes(w.toLowerCase())
  );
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
  vaultEntries = [],
  gapInstruction = "",
  existingFills = []
}) {
  const safeFields = Array.isArray(fields) ? fields : [];
  const facts =
    Array.isArray(vaultEntries) && vaultEntries.length > 0
      ? parseVaultFacts(vaultEntries)
      : parseVaultFacts(profileVault);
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
    const canonicalField = resolveCanonicalFieldKey(`${label} ${field.placeholder || ""}`);

    if (isSensitiveText(hint)) {
      continue;
    }

    let matchedValue = null;
    let source = "vault";
    let trust = "verified";
    let matchedLang = "";

    // 1. Explicit gap-note key/value overrides
    for (const pair of pairs) {
      if (matchesPairKeyToField(pair.key, label, field.placeholder || "", hint)) {
        matchedValue = pair.value;
        source = "gap";
        trust = "verified";
        matchedLang = detectTextLanguage(pair.value);
        break;
      }
    }

    // 2. Standard Profile Vault fields
    if (matchedValue == null) {
      if (field.type === "email" || canonicalField === "email" || /\b(e-?mail)\b/i.test(hint)) {
        matchedValue = facts.email || null;
        matchedLang = facts._fieldLangs?.email || "";
      } else if (field.type === "tel" || canonicalField === "phone" || /\b(phone|mobile|contact\s*no|whatsapp)\b/i.test(hint)) {
        matchedValue = facts.phone || null;
        matchedLang = facts._fieldLangs?.phone || "";
      } else if (canonicalField === "name" || isPersonalNameHint(hint)) {
        matchedValue = facts.name || null;
        matchedLang = facts._fieldLangs?.name || "";
      } else if (/\b(role|title|designation|position|occupation)\b/i.test(hint)) {
        matchedValue = facts.role || null;
        matchedLang = facts._fieldLangs?.role || "";
      } else if (field.type === "url" || /\b(website|portfolio|github|linkedin|link|url)\b/i.test(hint)) {
        matchedValue = facts.links || null;
        matchedLang = facts._fieldLangs?.links || "";
      } else if (canonicalField === "location" || /\b(city|location|hometown)\b/i.test(hint)) {
        matchedValue = facts.location || null;
        matchedLang = facts._fieldLangs?.location || "";
      } else if (canonicalField === "address" || /\b(address|street)\b/i.test(hint)) {
        matchedValue = facts.address || null;
        matchedLang = facts._fieldLangs?.address || "";
      } else if (/\b(zip|postal|pin\s*code)\b/i.test(hint)) {
        matchedValue = facts.zip || null;
        matchedLang = facts._fieldLangs?.zip || "";
      } else if (/\b(country)\b/i.test(hint)) {
        matchedValue = facts.country || null;
        matchedLang = facts._fieldLangs?.country || "";
      } else if (canonicalField === "company" || /\b(company|organization|employer)\b/i.test(hint)) {
        matchedValue = facts.company || null;
        matchedLang = facts._fieldLangs?.company || "";
      } else if (/\b(gpa|cgpa|grade)\b/i.test(hint)) {
        matchedValue = facts.gpa || null;
        matchedLang = facts._fieldLangs?.gpa || "";
      } else if (canonicalField === "education" || /\b(education|college|university|institute|course|branch|degree|qualification|major)\b/i.test(hint)) {
        matchedValue = facts.education || null;
        matchedLang = facts._fieldLangs?.education || "";
      } else if (field.type === "date" || /\b(dob|date\s*of\s*birth|birth\s*date)\b/i.test(hint)) {
        matchedValue = facts.dob || null;
        matchedLang = facts._fieldLangs?.dob || "";
      } else if (
        (field.tag === "textarea" || field.tag === "contenteditable") &&
        (canonicalField === "projects" || /\b(projects?|abstract|built|work)\b/i.test(hint)) &&
        facts.projects
      ) {
        matchedValue = facts.projects;
        matchedLang = facts._fieldLangs?.projects || "";
        trust = "draft";
      } else if (
        (field.tag === "textarea" || field.tag === "contenteditable") &&
        (canonicalField === "bio" || /\b(bio|about|summary|intro|profile|experience)\b/i.test(hint)) &&
        facts.bio
      ) {
        matchedValue = facts.bio;
        matchedLang = facts._fieldLangs?.bio || "";
      } else if (canonicalField === "workAuth" || /\b(work\s*authorization|work\s*eligibility|employment\s*eligibility|eligible\s*to\s*work|right\s*to\s*work|visa(\s*status|\s*sponsorship)?|authorized\s*to\s*work|require\s*sponsorship|sponsorship|work\s*permit|citizenship)\b/i.test(hint)) {
        matchedValue = facts.workAuth || null;
        matchedLang = facts._fieldLangs?.workAuth || "";
      } else if (canonicalField === "yearsOfExperience" || /\b(years?\s*of\s*experience|total\s*experience|yoe)\b/i.test(hint)) {
        matchedValue = facts.yearsOfExperience || null;
        matchedLang = facts._fieldLangs?.yearsOfExperience || "";
      } else if (canonicalField === "skills" || /\b(skills?|stack|technologies)\b/i.test(hint)) {
        matchedValue = facts.skills || null;
        matchedLang = facts._fieldLangs?.skills || "";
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
        matchedLang = detectTextLanguage(rawNote);
      } else if (
        canonicalField &&
        canonicalField !== "projects" &&
        canonicalField !== "bio" &&
        facts[canonicalField]
      ) {
        matchedValue = facts[canonicalField];
        matchedLang = facts._fieldLangs?.[canonicalField] || "";
      } else {
        // Check custom vault entry label matches
        for (const pair of facts._customPairs || []) {
          if (matchesPairKeyToField(pair.key, label, field.placeholder || "", hint)) {
            matchedValue = pair.value;
            source = "vault";
            trust = "verified";
            matchedLang = pair.sourceLang || facts._fieldLangs?.[pair.key] || "";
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
      matchedLang = prev.sourceLang || prev.detectedLang || "";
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

      const detected = detectTextLanguage(resolvedValue, matchedLang);
      filled.push({
        id: field.id,
        label,
        value: resolvedValue,
        confidence: trust === "verified" ? 0.95 : 0.78,
        source,
        trust,
        sourceLang: matchedLang || detected,
        detectedLang: detected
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
