import { GoogleGenAI, Type } from '@google/genai';
import {
  Discrepancy,
  DocumentType,
  ExtractedFact,
  FamilyMember,
} from './types';
import {
  normalizeAddress,
  normalizeDate,
  normalizeIncome,
  normalizeName,
} from './normalization';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface StructuredExtractionResult {
  documentType: DocumentType;
  classificationConfidence: number;
  issuedDate: string;
  expiryDate?: string;
  issuingAuthority: string;
  rawText: string;
  pages: Array<{ pageNumber: number; content: string }>;
  facts: Omit<ExtractedFact, 'id' | 'documentId' | 'applicationId'>[];
  familyMembers: FamilyMember[];
  extractionEngine: string;
}

const VALID_DOC_TYPES: DocumentType[] = [
  'identity_card',
  'income_certificate',
  'residence_proof',
  'ration_card',
  'application_form',
  'birth_certificate',
  'tax_return',
  'utility_bill',
];

function inferDocumentTypeFromText(fileName: string, text: string): DocumentType {
  const combined = `${fileName} ${text}`.toLowerCase();
  if (combined.includes('ration')) return 'ration_card';
  if (combined.includes('income') || combined.includes('salary')) return 'income_certificate';
  if (combined.includes('tax return') || combined.includes('w-2') || combined.includes('itr')) return 'tax_return';
  if (combined.includes('utility') || combined.includes('electric') || combined.includes('water bill')) return 'utility_bill';
  if (combined.includes('residence') || combined.includes('lease') || combined.includes('domicile')) return 'residence_proof';
  if (combined.includes('birth')) return 'birth_certificate';
  if (combined.includes('identity') || combined.includes('national id') || combined.includes('passport')) return 'identity_card';
  return 'application_form';
}

/**
 * Deterministic structured text parser for plain text / PDF text layers / structured forms.
 */
export function deterministicExtractFromText(
  fileName: string,
  text: string,
  explicitDocType?: DocumentType
): StructuredExtractionResult {
  const pagesRaw = text.split(/\n?---\s*PAGE\s+\d+\s*---\n?/i).filter((p) => p.trim().length > 0);
  const pages = (pagesRaw.length > 0 ? pagesRaw : [text]).map((content, idx) => ({
    pageNumber: idx + 1,
    content: content.trim(),
  }));

  const docType = explicitDocType ?? inferDocumentTypeFromText(fileName, text);

  const findField = (patterns: RegExp[]): { value: string; pageNumber: number; snippet: string } | null => {
    for (const p of pages) {
      for (const regex of patterns) {
        const match = p.content.match(regex);
        if (match && match[1]) {
          return {
            value: match[1].trim(),
            pageNumber: p.pageNumber,
            snippet: match[0].trim(),
          };
        }
      }
    }
    return null;
  };

  const issuedMatch = findField([
    /(?:issued\s*date|date\s*of\s*issue|issue\s*date)\s*[:\-]\s*([^\n|]+)/i,
  ]);
  const expiryMatch = findField([
    /(?:valid\s*until|expiry\s*date|expires)\s*[:\-]\s*([^\n|]+)/i,
  ]);
  const authorityMatch = findField([
    /(?:issuing\s*authority|issued\s*by|department|office)\s*[:\-]\s*([^\n]+)/i,
  ]);

  const issuedDate =
    (issuedMatch ? normalizeDate(issuedMatch.value) : null) ??
    new Date().toISOString().slice(0, 10);
  const expiryDate = expiryMatch ? normalizeDate(expiryMatch.value) ?? undefined : undefined;

  const facts: Omit<ExtractedFact, 'id' | 'documentId' | 'applicationId'>[] = [];

  const nameMatch = findField([
    /(?:full\s*name|applicant\s*name|citizen\s*name|name)\s*[:\-]\s*([^\n]+)/i,
  ]);
  if (nameMatch) {
    facts.push({
      fieldName: 'full_name',
      rawValue: nameMatch.value,
      normalizedValue: normalizeName(nameMatch.value),
      pageNumber: nameMatch.pageNumber,
      confidence: 0.96,
      extractionMethod: 'deterministic_parser',
      boundingSnippet: nameMatch.snippet,
      issuedDate,
    });
  }

  const dobMatch = findField([
    /(?:date\s*of\s*birth|dob|birth\s*date)\s*[:\-]\s*([^\n]+)/i,
  ]);
  if (dobMatch) {
    facts.push({
      fieldName: 'date_of_birth',
      rawValue: dobMatch.value,
      normalizedValue: normalizeDate(dobMatch.value) ?? dobMatch.value,
      pageNumber: dobMatch.pageNumber,
      confidence: 0.97,
      extractionMethod: 'deterministic_parser',
      boundingSnippet: dobMatch.snippet,
      issuedDate,
    });
  }

  const addrMatch = findField([
    /(?:residential\s*address|current\s*address|permanent\s*address|address)\s*[:\-]\s*([^\n]+)/i,
  ]);
  if (addrMatch) {
    facts.push({
      fieldName: 'address',
      rawValue: addrMatch.value,
      normalizedValue: normalizeAddress(addrMatch.value),
      pageNumber: addrMatch.pageNumber,
      confidence: 0.94,
      extractionMethod: 'deterministic_parser',
      boundingSnippet: addrMatch.snippet,
      issuedDate,
    });
  }

  const incomeMatch = findField([
    /(?:verified\s*annual\s*income|annual\s*income|gross\s*income|total\s*income|income)\s*[:\-]\s*([^\n]+)/i,
  ]);
  if (incomeMatch) {
    const parsedIncome = normalizeIncome(incomeMatch.value);
    facts.push({
      fieldName: 'annual_income',
      rawValue: incomeMatch.value,
      normalizedValue: parsedIncome !== null ? String(parsedIncome) : incomeMatch.value,
      pageNumber: incomeMatch.pageNumber,
      confidence: 0.95,
      extractionMethod: 'deterministic_parser',
      boundingSnippet: incomeMatch.snippet,
      issuedDate,
    });
  }

  const sizeMatch = findField([
    /(?:recorded\s*household\s*size|household\s*size|family\s*size|members)\s*[:\-]\s*(\d+)/i,
  ]);
  if (sizeMatch) {
    facts.push({
      fieldName: 'household_size',
      rawValue: `${sizeMatch.value} members`,
      normalizedValue: sizeMatch.value,
      pageNumber: sizeMatch.pageNumber,
      confidence: 0.95,
      extractionMethod: 'deterministic_parser',
      boundingSnippet: sizeMatch.snippet,
      issuedDate,
    });
  }

  const familyMembers: FamilyMember[] = [];
  const familyLine = findField([
    /(?:registered\s*family\s*members|family\s*members|dependents)\s*[:\-]\s*([^\n]+)/i,
  ]);
  if (familyLine) {
    const entries = familyLine.value.split(/[,;]/);
    for (const rawEntry of entries) {
      const m = rawEntry.trim().match(/^([^(]+)\(([^)]+)\)$/);
      if (m) {
        familyMembers.push({
          name: m[1].trim(),
          normalizedName: normalizeName(m[1].trim()),
          relationship: m[2].trim(),
        });
      }
    }
  }

  return {
    documentType: docType,
    classificationConfidence: explicitDocType ? 0.99 : 0.91,
    issuedDate,
    expiryDate,
    issuingAuthority: authorityMatch?.value ?? 'Uploaded Government Record',
    rawText: text.trim(),
    pages,
    facts,
    familyMembers,
    extractionEngine: 'Deterministic Structured Text Parser',
  };
}

/**
 * Uses Gemini (gemini-4-hydrogen) strictly for structured OCR/document extraction
 * when binary PDF/image files are uploaded and GEMINI_API_KEY is available.
 * Never makes fraud or approval decisions.
 */
export async function extractStructuredDocument(params: {
  fileName: string;
  mimeType: string;
  base64Data?: string;
  plainText?: string;
  explicitDocType?: DocumentType;
}): Promise<StructuredExtractionResult> {
  // If plain text is provided and rich enough, run deterministic extraction first
  if (params.plainText && params.plainText.trim().length > 20 && !params.base64Data) {
    return deterministicExtractFromText(
      params.fileName,
      params.plainText,
      params.explicitDocType
    );
  }

  const ai = getGeminiClient();
  if (ai && params.base64Data) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: params.mimeType || 'application/pdf',
                data: params.base64Data,
              },
            },
            {
              text:
                'Extract structured government verification fields from this document. ' +
                'Do NOT judge fraud or eligibility. Only classify the document type, transcribe the text, ' +
                'and extract exact verbatim field values with page numbers.',
            },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              documentType: { type: Type.STRING },
              issuedDate: { type: Type.STRING },
              expiryDate: { type: Type.STRING },
              issuingAuthority: { type: Type.STRING },
              transcribedText: { type: Type.STRING },
              fullName: { type: Type.STRING },
              dateOfBirth: { type: Type.STRING },
              address: { type: Type.STRING },
              annualIncome: { type: Type.STRING },
              householdSize: { type: Type.STRING },
              familyMembers: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    relationship: { type: Type.STRING },
                  },
                },
              },
            },
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        documentType?: string;
        issuedDate?: string;
        expiryDate?: string;
        issuingAuthority?: string;
        transcribedText?: string;
        fullName?: string;
        dateOfBirth?: string;
        address?: string;
        annualIncome?: string;
        householdSize?: string;
        familyMembers?: Array<{ name?: string; relationship?: string }>;
      };

      const docType: DocumentType =
        params.explicitDocType ??
        (VALID_DOC_TYPES.includes(parsed.documentType as DocumentType)
          ? (parsed.documentType as DocumentType)
          : inferDocumentTypeFromText(params.fileName, parsed.transcribedText ?? ''));

      const issuedDate =
        normalizeDate(parsed.issuedDate ?? '') ?? new Date().toISOString().slice(0, 10);
      const expiryDate = normalizeDate(parsed.expiryDate ?? '') ?? undefined;

      const facts: Omit<ExtractedFact, 'id' | 'documentId' | 'applicationId'>[] = [];
      if (parsed.fullName) {
        facts.push({
          fieldName: 'full_name',
          rawValue: parsed.fullName,
          normalizedValue: normalizeName(parsed.fullName),
          pageNumber: 1,
          confidence: 0.94,
          extractionMethod: 'gemini_structured',
          boundingSnippet: `Full Name: ${parsed.fullName}`,
          issuedDate,
        });
      }
      if (parsed.dateOfBirth) {
        facts.push({
          fieldName: 'date_of_birth',
          rawValue: parsed.dateOfBirth,
          normalizedValue: normalizeDate(parsed.dateOfBirth) ?? parsed.dateOfBirth,
          pageNumber: 1,
          confidence: 0.95,
          extractionMethod: 'gemini_structured',
          boundingSnippet: `Date of Birth: ${parsed.dateOfBirth}`,
          issuedDate,
        });
      }
      if (parsed.address) {
        facts.push({
          fieldName: 'address',
          rawValue: parsed.address,
          normalizedValue: normalizeAddress(parsed.address),
          pageNumber: 1,
          confidence: 0.92,
          extractionMethod: 'gemini_structured',
          boundingSnippet: `Address: ${parsed.address}`,
          issuedDate,
        });
      }
      if (parsed.annualIncome) {
        const inc = normalizeIncome(parsed.annualIncome);
        facts.push({
          fieldName: 'annual_income',
          rawValue: parsed.annualIncome,
          normalizedValue: inc !== null ? String(inc) : parsed.annualIncome,
          pageNumber: 1,
          confidence: 0.93,
          extractionMethod: 'gemini_structured',
          boundingSnippet: `Annual Income: ${parsed.annualIncome}`,
          issuedDate,
        });
      }
      if (parsed.householdSize) {
        const num = parsed.householdSize.match(/\d+/)?.[0] ?? parsed.householdSize;
        facts.push({
          fieldName: 'household_size',
          rawValue: parsed.householdSize,
          normalizedValue: num,
          pageNumber: 1,
          confidence: 0.92,
          extractionMethod: 'gemini_structured',
          boundingSnippet: `Household Size: ${parsed.householdSize}`,
          issuedDate,
        });
      }

      const familyMembers: FamilyMember[] = (parsed.familyMembers ?? [])
        .filter((m) => m.name && m.relationship)
        .map((m) => ({
          name: m.name!.trim(),
          normalizedName: normalizeName(m.name!.trim()),
          relationship: m.relationship!.trim(),
        }));

      const rawText = parsed.transcribedText?.trim() || `Extracted structured fields from ${params.fileName}`;

      return {
        documentType: docType,
        classificationConfidence: 0.94,
        issuedDate,
        expiryDate,
        issuingAuthority: parsed.issuingAuthority || 'Extracted Government Document',
        rawText,
        pages: [{ pageNumber: 1, content: rawText }],
        facts,
        familyMembers,
        extractionEngine: 'Gemini Structured OCR (gemini-4-hydrogen)',
      };
    } catch (error) {
      console.error('Gemini structured extraction failed, falling back to text parser:', error);
    }
  }

  // Fallback for text/PDF uploads when Vision OCR is unavailable
  const extractFallbackText = (): string => {
    if (params.plainText?.trim()) return params.plainText.trim();
    if (!params.base64Data) return '';
    const buf = Buffer.from(params.base64Data, 'base64');
    const latin = buf.toString('latin1');
    if (latin.startsWith('%PDF')) {
      const lines: string[] = [];
      const tjRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g;
      let m: RegExpExecArray | null;
      while ((m = tjRegex.exec(latin)) !== null) {
        const unescaped = m[1]
          .replace(/\\\(/g, '(')
          .replace(/\\\)/g, ')')
          .replace(/\\\\/g, '\\')
          .trim();
        if (unescaped) lines.push(unescaped);
      }
      if (lines.length > 0) {
        return lines.join('\n');
      }
    }
    return buf.toString('utf8').replace(/[^\x20-\x7E\n\r\t]/g, ' ');
  };

  const decodedText = extractFallbackText();

  return deterministicExtractFromText(
    params.fileName,
    decodedText || `Document uploaded: ${params.fileName}`,
    params.explicitDocType
  );
}

/**
 * Generates an evidence-cited officer brief for a deterministically detected discrepancy.
 * Strictly prohibited from declaring fraud or approving/rejecting applications.
 */
export async function generateDiscrepancyBrief(discrepancy: Discrepancy): Promise<string> {
  const ai = getGeminiClient();
  const evidenceText = discrepancy.conflictingValues
    .map(
      (v) =>
        `- ${v.documentName} (${v.documentType}, p.${v.pageNumber}, issued ${v.issuedDate}): ${v.fieldName} = "${v.rawValue}" (normalized: "${v.normalizedValue}")`
    )
    .join('\n');

  if (!ai) {
    return `Evidence Summary (${discrepancy.ruleCode}): ${discrepancy.explanation} Officer Action: ${discrepancy.recommendedAction}`;
  }

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: [
      `Write a concise 3-sentence neutral government officer verification brief for discrepancy ${discrepancy.ruleCode} (${discrepancy.ruleName}).`,
      `Never declare fraud and never approve or reject the application. Cite exact documents and page numbers.`,
      `Deterministic finding: ${discrepancy.explanation}`,
      `Evidence:\n${evidenceText}`,
      `Recommended procedural next step: ${discrepancy.recommendedAction}`,
    ].join('\n\n'),
    config: {
      systemInstruction:
        'You are a formal public-sector record verification analyst. Be strictly objective, cite exact document names and page numbers, and never accuse applicants of fraud or issue approval decisions.',
    },
  });

  return (response.text ?? discrepancy.explanation).trim();
}
