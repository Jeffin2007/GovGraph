/**
 * Deterministic normalization and entity resolution utilities.
 * Mirrors RapidFuzz token_sort_ratio / Levenshtein similarity and canonical
 * name, address, date, and numeric currency normalization without blindly merging entities.
 */

const HONORIFICS = new Set([
  'mr',
  'mrs',
  'ms',
  'miss',
  'dr',
  'shri',
  'smt',
  'kumari',
  'prof',
  'mx',
]);

const ADDRESS_ABBREVIATIONS: Record<string, string> = {
  rd: 'road',
  st: 'street',
  ave: 'avenue',
  av: 'avenue',
  blvd: 'boulevard',
  ln: 'lane',
  dr: 'drive',
  apt: 'apartment',
  flt: 'flat',
  blk: 'block',
  sec: 'sector',
  hno: 'house',
  no: 'number',
  n: 'north',
  s: 'south',
  e: 'east',
  w: 'west',
  dist: 'district',
  nagar: 'nagar',
  col: 'colony',
  extn: 'extension',
  ext: 'extension',
};

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

export function normalizeName(raw: string): string {
  const cleaned = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const tokens = cleaned
    .split(' ')
    .filter((token) => token.length > 0 && !HONORIFICS.has(token));

  return tokens.join(' ');
}

export function normalizeAddress(raw: string): string {
  const cleaned = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/h\.?\s*no\.?/g, 'house')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const expanded = cleaned
    .split(' ')
    .filter(Boolean)
    .map((token) => ADDRESS_ABBREVIATIONS[token] ?? token);

  return expanded.join(' ');
}

export function extractPostalCode(raw: string): string | null {
  const match = raw.match(/\b(\d{5,6})\b/);
  return match ? match[1] : null;
}

export function normalizeDate(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // ISO YYYY-MM-DD
  const iso = trimmed.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (iso) {
    const [, y, m, d] = iso;
    return validateIsoDate(Number(y), Number(m), Number(d));
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmy) {
    const first = Number(dmy[1]);
    const second = Number(dmy[2]);
    const year = Number(dmy[3]);
    // If first > 12, definitely DD/MM/YYYY; default government format DD/MM/YYYY unless second > 12
    if (second > 12 && first <= 12) {
      return validateIsoDate(year, first, second);
    }
    return validateIsoDate(year, second, first);
  }

  // DD Mon YYYY or Mon DD, YYYY
  const dMonY = trimmed.match(/^(\d{1,2})\s+([a-zA-Z]{3,9}),?\s+(\d{4})$/);
  if (dMonY) {
    const month = MONTH_MAP[dMonY[2].toLowerCase()];
    if (month) {
      return validateIsoDate(Number(dMonY[3]), Number(month), Number(dMonY[1]));
    }
  }

  const monDY = trimmed.match(/^([a-zA-Z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/);
  if (monDY) {
    const month = MONTH_MAP[monDY[1].toLowerCase()];
    if (month) {
      return validateIsoDate(Number(monDY[3]), Number(month), Number(monDY[2]));
    }
  }

  return null;
}

function validateIsoDate(year: number, month: number, day: number): string | null {
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function normalizeIncome(raw: string): number | null {
  const lower = raw.toLowerCase().trim();
  if (!lower) return null;

  const isMonthly =
    lower.includes('/mo') ||
    lower.includes('per month') ||
    lower.includes('monthly') ||
    lower.includes('p.m.');

  const numMatch = lower.replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
  if (!numMatch) return null;

  let value = Number.parseFloat(numMatch[1]);
  if (Number.isNaN(value)) return null;

  if (lower.includes('lakh') || lower.includes('lac')) {
    value *= 100_000;
  } else if (/\bk\b/.test(lower)) {
    value *= 1_000;
  }

  if (isMonthly) {
    value *= 12;
  }

  return Math.round(value);
}

export function normalizeNationalId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

export function maskNationalId(raw: string): string {
  const clean = normalizeNationalId(raw);
  if (clean.length <= 4) return 'XXXX';
  return `XXXX-XXXX-${clean.slice(-4)}`;
}

export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);

  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

export function stringSimilarity(a: string, b: string): number {
  if (!a && !b) return 1;
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  return Number(((maxLen - levenshteinDistance(a, b)) / maxLen).toFixed(4));
}

/**
 * RapidFuzz-compatible token_sort_ratio implementation (returns 0..1).
 */
export function tokenSortRatio(a: string, b: string): number {
  const normA = a
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(' ');
  const normB = b
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(' ');
  return stringSimilarity(normA, normB);
}

/**
 * Normalizes common OCR glyph confusions inside alphabetic personal names
 * (e.g. '0' -> 'o', '1'/'|' -> 'i'/'l', '5' -> 's', 'rn' -> 'm') for safe resilience checks.
 */
export function normalizeOcrName(raw: string): string {
  const deAccented = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/0/g, 'o')
    .replace(/[1|]/g, 'i')
    .replace(/5/g, 's')
    .replace(/rn/g, 'm')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return deAccented
    .split(' ')
    .filter((token) => token.length > 0 && !HONORIFICS.has(token))
    .join(' ');
}

function normalizeOcrNameAltL(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/0/g, 'o')
    .replace(/[1|]/g, 'l')
    .replace(/5/g, 's')
    .replace(/rn/g, 'm')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter((token) => token.length > 0 && !HONORIFICS.has(token))
    .join(' ');
}

/**
 * Checks whether two names differ only by minor middle-initial, OCR glyph noise,
 * or ordering vs genuine spelling/identity divergence.
 */
export function compareNames(nameA: string, nameB: string): {
  similarity: number;
  normalizedA: string;
  normalizedB: string;
  isExact: boolean;
  isInitialOnlyDifference: boolean;
  isOcrNoiseOnly: boolean;
} {
  const normalizedA = normalizeName(nameA);
  const normalizedB = normalizeName(nameB);
  const isExact = normalizedA === normalizedB;
  const similarity = tokenSortRatio(normalizedA, normalizedB);

  const tokensA = normalizedA.split(' ').filter(Boolean);
  const tokensB = normalizedB.split(' ').filter(Boolean);

  // Check if first & last name match exactly and difference is only a middle initial/name
  const isInitialOnlyDifference =
    !isExact &&
    tokensA.length >= 2 &&
    tokensB.length >= 2 &&
    tokensA[0] === tokensB[0] &&
    tokensA[tokensA.length - 1] === tokensB[tokensB.length - 1] &&
    Math.abs(tokensA.length - tokensB.length) <= 1;

  // Check if strings contain OCR digit/glyph noise ('0', '1', '5', '|', 'rn') and match after OCR normalization
  const hasOcrChars = /[015|]/.test(nameA) || /[015|]/.test(nameB) || nameA.toLowerCase().includes('rn') || nameB.toLowerCase().includes('rn');
  const ocrSimI = tokenSortRatio(normalizeOcrName(nameA), normalizeOcrName(nameB));
  const ocrSimL = tokenSortRatio(normalizeOcrNameAltL(nameA), normalizeOcrNameAltL(nameB));
  const bestOcrSim = Math.max(ocrSimI, ocrSimL);
  const isOcrNoiseOnly = !isExact && hasOcrChars && bestOcrSim >= 0.96;

  return {
    similarity: isOcrNoiseOnly ? bestOcrSim : similarity,
    normalizedA,
    normalizedB,
    isExact,
    isInitialOnlyDifference,
    isOcrNoiseOnly,
  };
}

export function daysBetween(isoA: string, isoB: string): number {
  const tA = Date.parse(isoA);
  const tB = Date.parse(isoB);
  if (Number.isNaN(tA) || Number.isNaN(tB)) return 0;
  return Math.round(Math.abs(tB - tA) / (1000 * 60 * 60 * 24));
}

export function compareAddresses(addrA: string, addrB: string): {
  similarity: number;
  normalizedA: string;
  normalizedB: string;
  samePostalCode: boolean;
} {
  const normalizedA = normalizeAddress(addrA);
  const normalizedB = normalizeAddress(addrB);
  const similarity = tokenSortRatio(normalizedA, normalizedB);
  const pinA = extractPostalCode(addrA);
  const pinB = extractPostalCode(addrB);
  const samePostalCode = Boolean(pinA && pinB && pinA === pinB);
  return { similarity, normalizedA, normalizedB, samePostalCode };
}

/**
 * Entity resolution match score between two citizen records.
 * Enforces strict anti-merge safeguards: never auto-merges, and explicitly
 * distinguishes 'insufficient_evidence_do_not_merge' (e.g. homonym names with
 * conflicting National IDs and DOBs) from 'possible_duplicate_review_required'.
 */
export function evaluateEntityMatch(
  a: { name: string; dob: string; nationalIdHash: string; address: string },
  b: { name: string; dob: string; nationalIdHash: string; address: string }
): {
  score: number;
  sameNationalId: boolean;
  nameSimilarity: number;
  isOcrNoiseMatch: boolean;
  sameDob: boolean;
  addressSimilarity: number;
  disposition:
    | 'distinct'
    | 'insufficient_evidence_do_not_merge'
    | 'possible_duplicate_review_required';
  safeguardReason: string;
} {
  const hasBothNids = Boolean(a.nationalIdHash && b.nationalIdHash);
  const sameNationalId = hasBothNids && a.nationalIdHash === b.nationalIdHash;
  const distinctNationalIds = hasBothNids && a.nationalIdHash !== b.nationalIdHash;

  const nameCmp = compareNames(a.name, b.name);
  const nameSimilarity = nameCmp.similarity;
  const hasBothDobs = Boolean(a.dob && b.dob);
  const sameDob = hasBothDobs && a.dob === b.dob;
  const distinctDobs = hasBothDobs && a.dob !== b.dob;
  const addressSimilarity = compareAddresses(a.address, b.address).similarity;

  let score = nameSimilarity * 0.45 + (sameDob ? 0.3 : 0) + addressSimilarity * 0.25;
  if (sameNationalId) {
    score = Math.max(score, 0.96);
  }
  score = Number(Math.min(1, score).toFixed(4));

  // Safeguard 1: Matching National ID OR (very high name match + identical DOB) -> candidate for human review
  if (sameNationalId) {
    return {
      score,
      sameNationalId,
      nameSimilarity,
      isOcrNoiseMatch: nameCmp.isOcrNoiseOnly,
      sameDob,
      addressSimilarity,
      disposition: 'possible_duplicate_review_required',
      safeguardReason:
        'Matching hashed National ID across filings. Flagged for authorised human review without automatic profile merging.',
    };
  }

  if (nameSimilarity >= 0.85 && sameDob && !distinctNationalIds) {
    return {
      score,
      sameNationalId,
      nameSimilarity,
      isOcrNoiseMatch: nameCmp.isOcrNoiseOnly,
      sameDob,
      addressSimilarity,
      disposition: 'possible_duplicate_review_required',
      safeguardReason:
        'High name similarity with identical date of birth and unconflicted identifier. Flagged for officer review only.',
    };
  }

  // Safeguard 2: Similar or identical name (homonym / relative / shared address) BUT conflicting DOB or distinct National IDs -> DO NOT MERGE
  if (nameSimilarity >= 0.82 && (distinctNationalIds || distinctDobs)) {
    return {
      score,
      sameNationalId,
      nameSimilarity,
      isOcrNoiseMatch: nameCmp.isOcrNoiseOnly,
      sameDob,
      addressSimilarity,
      disposition: 'insufficient_evidence_do_not_merge',
      safeguardReason:
        'Similar or identical applicant name detected, but distinct National ID hash and/or date of birth confirm separate individuals or insufficient corroboration. Automatic merge and duplicate alert suppressed.',
    };
  }

  if (nameSimilarity >= 0.9 && addressSimilarity >= 0.78 && !distinctNationalIds && !distinctDobs) {
    return {
      score,
      sameNationalId,
      nameSimilarity,
      isOcrNoiseMatch: nameCmp.isOcrNoiseOnly,
      sameDob,
      addressSimilarity,
      disposition: 'possible_duplicate_review_required',
      safeguardReason:
        'High name and residential address overlap without contradicting identifiers. Routed for manual officer review.',
    };
  }

  return {
    score,
    sameNationalId,
    nameSimilarity,
    isOcrNoiseMatch: nameCmp.isOcrNoiseOnly,
    sameDob,
    addressSimilarity,
    disposition: 'distinct',
    safeguardReason: 'Records represent distinct individuals with non-overlapping identity attributes.',
  };
}

