import {
  AdversarialScenarioTag,
  ApplicationRecord,
  AppSettings,
  AssociatedApplicationRef,
  AssociationBasis,
  CaseGraph,
  ConflictingValueRef,
  Discrepancy,
  DiscrepancyType,
  DocumentRecord,
  DocumentType,
  EvaluationMetrics,
  ExtractedFact,
  GraphEdgeData,
  GraphEvidenceRef,
  GraphNodeData,
  ServiceSourceAuthorityPolicy,
  ServiceType,
  TemporalHouseholdEvent,
  VerificationRule,
  VerificationState,
} from './types';
import {
  compareAddresses,
  compareNames,
  daysBetween,
  evaluateEntityMatch,
  normalizeAddress,
  normalizeDate,
  normalizeIncome,
  normalizeName,
} from './normalization';
import {
  assessTemporalSourceAuthority,
  classifyDocumentAuthority,
} from './source-authority';

export const DEFAULT_REFERENCE_DATE = '2026-11-23';

export const REQUIRED_DOCS_BY_SERVICE: Record<ServiceType, DocumentType[]> = {
  ration_card: ['identity_card', 'residence_proof', 'income_certificate', 'application_form'],
  housing_assistance: ['identity_card', 'income_certificate', 'residence_proof', 'application_form'],
  social_pension: ['identity_card', 'income_certificate', 'application_form'],
  income_certificate: ['identity_card', 'residence_proof', 'application_form'],
  disability_benefit: ['identity_card', 'residence_proof', 'application_form'],
};

function findRule(
  rules: VerificationRule[],
  type: DiscrepancyType,
  serviceType: ServiceType
): VerificationRule | undefined {
  return rules.find(
    (r) =>
      r.enabled &&
      r.discrepancyType === type &&
      (r.serviceTypes.includes(serviceType) || r.serviceTypes.length === 0)
  );
}

function makeDiscrepancyId(applicationId: string, type: DiscrepancyType, suffix: string): string {
  return `disc-${applicationId}-${type}-${suffix}`;
}

function getFactEntries(
  docs: DocumentRecord[],
  fieldName: ExtractedFact['fieldName']
): Array<{ doc: DocumentRecord; fact: ExtractedFact }> {
  const results: Array<{ doc: DocumentRecord; fact: ExtractedFact }> = [];
  for (const doc of docs) {
    for (const fact of doc.facts) {
      if (fact.fieldName === fieldName && fact.rawValue.trim().length > 0) {
        results.push({ doc, fact });
      }
    }
  }
  return results;
}

function toRef(
  doc: DocumentRecord,
  fact: ExtractedFact,
  serviceType: ServiceType,
  policies?: ServiceSourceAuthorityPolicy[]
): ConflictingValueRef {
  const auth = classifyDocumentAuthority(doc, serviceType, policies);
  return {
    documentId: doc.id,
    documentName: doc.fileName,
    documentType: doc.documentType,
    fieldName: fact.fieldName,
    rawValue: fact.rawValue,
    normalizedValue: fact.normalizedValue,
    pageNumber: fact.pageNumber,
    issuedDate: fact.issuedDate ?? doc.issuedDate,
    expiryDate: doc.expiryDate,
    issuingAuthority: doc.issuingAuthority,
    applicationId: doc.applicationId,
    authorityTier: auth.tier,
    authorityRank: auth.rank,
    isAmendment: auth.isAmendment,
  };
}

/**
 * Deterministic Cross-Document Verification Engine.
 * Evaluates all 10 discrepancy types using explicit rules, timestamps, source-authority hierarchies, and evidence citations.
 * Never uses an LLM to declare fraud or approve/reject an application.
 */
export function runDeterministicVerificationForCase(
  application: ApplicationRecord,
  caseDocuments: DocumentRecord[],
  allApplications: ApplicationRecord[],
  rules: VerificationRule[],
  settings: AppSettings,
  referenceDate: string = DEFAULT_REFERENCE_DATE,
  existingDiscrepancies: Discrepancy[] = [],
  sourceAuthorityPolicies?: ServiceSourceAuthorityPolicy[]
): Discrepancy[] {
  const findings: Discrepancy[] = [];
  const existingMap = new Map(existingDiscrepancies.map((d) => [d.id, d]));
  const docMap = new Map(caseDocuments.map((d) => [d.id, d]));

  const ref = (doc: DocumentRecord, fact: ExtractedFact) =>
    toRef(doc, fact, application.serviceType, sourceAuthorityPolicies);

  const pushFinding = (draft: Omit<Discrepancy, 'status' | 'createdAt'>) => {
    const prev = existingMap.get(draft.id);
    const enrichedValues = draft.conflictingValues.map((cv) => {
      if (cv.authorityTier !== undefined) return cv;
      const doc = docMap.get(cv.documentId);
      if (!doc) return cv;
      const auth = classifyDocumentAuthority(
        doc,
        application.serviceType,
        sourceAuthorityPolicies
      );
      return {
        ...cv,
        authorityTier: auth.tier,
        authorityRank: auth.rank,
        isAmendment: auth.isAmendment,
      };
    });

    // Perform Temporal Source Authority Reasoning across the conflicting documents
    const assessmentEntries: Array<{
      doc: DocumentRecord;
      rawValue: string;
      normalizedValue: string;
      pageNumber: number;
    }> = [];
    const seenDocIds = new Set<string>();
    for (const cv of enrichedValues) {
      const doc = docMap.get(cv.documentId);
      if (doc && !seenDocIds.has(doc.id)) {
        seenDocIds.add(doc.id);
        assessmentEntries.push({
          doc,
          rawValue: cv.rawValue,
          normalizedValue: cv.normalizedValue,
          pageNumber: cv.pageNumber,
        });
      }
    }

    let temporalAuthorityNote = draft.temporalAuthorityNote;
    let newestIsNotAuthoritative = draft.newestIsNotAuthoritative;
    let hasConflictingAuthoritativeSources = draft.hasConflictingAuthoritativeSources;

    if (assessmentEntries.length >= 2) {
      const fieldName = enrichedValues[0]?.fieldName ?? 'attribute';
      const assessment = assessTemporalSourceAuthority(
        fieldName,
        assessmentEntries,
        application.serviceType,
        sourceAuthorityPolicies,
        referenceDate
      );
      temporalAuthorityNote = assessment.selectionSummary;
      newestIsNotAuthoritative = assessment.newestIsNotAuthoritative;
      hasConflictingAuthoritativeSources = assessment.hasConflictingAuthoritativeSources;
    }

    findings.push({
      ...draft,
      conflictingValues: enrichedValues,
      temporalAuthorityNote,
      newestIsNotAuthoritative,
      hasConflictingAuthoritativeSources,
      status: prev?.status ?? 'open',
      resolvedBy: prev?.resolvedBy,
      resolvedByName: prev?.resolvedByName,
      resolvedAt: prev?.resolvedAt,
      resolutionNotes: prev?.resolutionNotes,
      aiSummary: prev?.aiSummary,
      createdAt: prev?.createdAt ?? new Date(referenceDate).toISOString(),
    });
  };

  // 1. Missing Required Information / Required Documents
  const missingRule = findRule(rules, 'missing_required_info', application.serviceType);
  if (missingRule) {
    const requiredDocs =
      missingRule.requiredDocuments ?? REQUIRED_DOCS_BY_SERVICE[application.serviceType];
    const presentTypes = new Set(caseDocuments.map((d) => d.documentType));
    const missingTypes = requiredDocs.filter((docType) => !presentTypes.has(docType));

    const hasDob = getFactEntries(caseDocuments, 'date_of_birth').length > 0;
    const hasAddress = getFactEntries(caseDocuments, 'address').length > 0;
    const missingCriticalFields: string[] = [];
    if (caseDocuments.length > 0 && !hasDob) missingCriticalFields.push('Date of Birth');
    if (caseDocuments.length > 0 && !hasAddress) missingCriticalFields.push('Residential Address');

    if (missingTypes.length > 0 || missingCriticalFields.length > 0) {
      const missingSummary = [
        ...missingTypes.map((t) => `Missing ${t.replace(/_/g, ' ')}`),
        ...missingCriticalFields.map((f) => `Missing extracted field: ${f}`),
      ].join('; ');

      pushFinding({
        id: makeDiscrepancyId(application.id, 'missing_required_info', '01'),
        applicationId: application.id,
        caseNumber: application.caseNumber,
        applicantName: application.applicantName,
        serviceType: application.serviceType,
        type: 'missing_required_info',
        severity: missingRule.severity,
        confidence: 0.99,
        ruleId: missingRule.id,
        ruleCode: missingRule.code,
        ruleName: missingRule.name,
        conflictingValues: [
          {
            documentId: caseDocuments[0]?.id ?? 'application-dossier',
            documentName: caseDocuments[0]?.fileName ?? `${application.caseNumber} Dossier`,
            documentType: caseDocuments[0]?.documentType ?? 'application_form',
            fieldName: 'required_documents',
            rawValue: missingSummary,
            normalizedValue: missingTypes.join(', ') || missingCriticalFields.join(', '),
            pageNumber: 1,
            issuedDate: application.submittedAt.slice(0, 10),
          },
        ],
        explanation: `Service eligibility checklist for ${application.serviceType.replace(/_/g, ' ')} is incomplete: ${missingSummary}. Verification cannot be finalized without mandatory statutory evidence.`,
        recommendedAction:
          'Issue a formal clarification request listing the missing statutory documents before proceeding to determination.',
      });
    }
  }

  // 2. Name Variations
  const nameRule = findRule(rules, 'name_variation', application.serviceType);
  if (nameRule) {
    const nameEntries = getFactEntries(caseDocuments, 'full_name');
    const nameThreshold =
      nameRule.threshold > 0 && nameRule.threshold <= 1
        ? nameRule.threshold
        : settings.nameSimilarityThreshold;

    let worstPair: {
      a: { doc: DocumentRecord; fact: ExtractedFact };
      b: { doc: DocumentRecord; fact: ExtractedFact };
      similarity: number;
    } | null = null;

    for (let i = 0; i < nameEntries.length; i++) {
      for (let j = i + 1; j < nameEntries.length; j++) {
        const cmp = compareNames(nameEntries[i].fact.rawValue, nameEntries[j].fact.rawValue);
        // Ignore harmless middle-initial expansion and pure OCR glyph confusions (0/O, 1/I/l, 5/S, rn/m)
        if (cmp.isExact || cmp.isInitialOnlyDifference || cmp.isOcrNoiseOnly) continue;
        if (cmp.similarity < nameThreshold) {
          if (!worstPair || cmp.similarity < worstPair.similarity) {
            worstPair = { a: nameEntries[i], b: nameEntries[j], similarity: cmp.similarity };
          }
        }
      }
    }

    if (worstPair) {
      // Check if this is a documented temporal name change (e.g. > 365 days apart and same first name + marriage/surname change note)
      const dayGap = daysBetween(worstPair.a.doc.issuedDate, worstPair.b.doc.issuedDate);
      const firstA = normalizeName(worstPair.a.fact.rawValue).split(' ')[0];
      const firstB = normalizeName(worstPair.b.fact.rawValue).split(' ')[0];
      const mentionsMarriageChange =
        worstPair.a.doc.rawText.toLowerCase().includes('marriage') ||
        worstPair.b.doc.rawText.toLowerCase().includes('marriage') ||
        worstPair.a.doc.rawText.toLowerCase().includes('gazette') ||
        worstPair.b.doc.rawText.toLowerCase().includes('gazette');

      if (dayGap >= 365 && firstA === firstB && mentionsMarriageChange) {
        const tempRule = findRule(rules, 'temporal_change', application.serviceType);
        if (tempRule) {
          pushFinding({
            id: makeDiscrepancyId(application.id, 'temporal_change', 'name'),
            applicationId: application.id,
            caseNumber: application.caseNumber,
            applicantName: application.applicantName,
            serviceType: application.serviceType,
            type: 'temporal_change',
            severity: 'low',
            confidence: 0.88,
            ruleId: tempRule.id,
            ruleCode: tempRule.code,
            ruleName: tempRule.name,
            conflictingValues: [
              ref(worstPair.a.doc, worstPair.a.fact),
              ref(worstPair.b.doc, worstPair.b.fact),
            ],
            explanation: `Surname changed from "${worstPair.a.fact.rawValue}" (${worstPair.a.doc.issuedDate}) to "${worstPair.b.fact.rawValue}" (${worstPair.b.doc.issuedDate}) across ${dayGap} days with marriage/gazette reference noted in source text.`,
            recommendedAction:
              'Verify attached marriage/gazette endorsement and accept explanation if legal continuity is confirmed.',
          });
        }
      } else {
        pushFinding({
          id: makeDiscrepancyId(application.id, 'name_variation', '01'),
          applicationId: application.id,
          caseNumber: application.caseNumber,
          applicantName: application.applicantName,
          serviceType: application.serviceType,
          type: 'name_variation',
          severity: worstPair.similarity < 0.65 ? 'high' : nameRule.severity,
          confidence: Number((1 - worstPair.similarity * 0.25).toFixed(2)),
          ruleId: nameRule.id,
          ruleCode: nameRule.code,
          ruleName: nameRule.name,
          conflictingValues: [
            ref(worstPair.a.doc, worstPair.a.fact),
            ref(worstPair.b.doc, worstPair.b.fact),
          ],
          explanation: `Applicant name differs across records ("${worstPair.a.fact.rawValue}" on ${worstPair.a.doc.fileName} p.${worstPair.a.fact.pageNumber} vs "${worstPair.b.fact.rawValue}" on ${worstPair.b.doc.fileName} p.${worstPair.b.fact.pageNumber}). Normalized token similarity is ${Math.round(worstPair.similarity * 100)}%, below the ${Math.round(nameThreshold * 100)}% policy threshold.`,
          recommendedAction:
            'Request legal name-change affidavit, gazette notice, or corrected issuing-authority certificate without merging identities.',
        });
      }
    }
  }

  // 3. Date-of-Birth Conflicts
  const dobRule = findRule(rules, 'dob_conflict', application.serviceType);
  if (dobRule) {
    const dobEntries = getFactEntries(caseDocuments, 'date_of_birth');
    const uniqueDobs = new Map<string, { doc: DocumentRecord; fact: ExtractedFact }>();
    for (const entry of dobEntries) {
      const iso = normalizeDate(entry.fact.normalizedValue) ?? normalizeDate(entry.fact.rawValue);
      if (iso && !uniqueDobs.has(iso)) {
        uniqueDobs.set(iso, entry);
      }
    }
    if (uniqueDobs.size > 1) {
      const entries = Array.from(uniqueDobs.values());
      const valuesSummary = entries
        .map((e) => `${e.fact.normalizedValue} (${e.doc.fileName} p.${e.fact.pageNumber})`)
        .join(' vs ');
      pushFinding({
        id: makeDiscrepancyId(application.id, 'dob_conflict', '01'),
        applicationId: application.id,
        caseNumber: application.caseNumber,
        applicantName: application.applicantName,
        serviceType: application.serviceType,
        type: 'dob_conflict',
        severity: dobRule.severity,
        confidence: 0.98,
        ruleId: dobRule.id,
        ruleCode: dobRule.code,
        ruleName: dobRule.name,
        conflictingValues: entries.map((e) => ref(e.doc, e.fact)),
        explanation: `Immutable date-of-birth attribute conflicts across verified documents: ${valuesSummary}. Date of birth cannot legitimately change over time.`,
        recommendedAction:
          'Hold eligibility determination and require primary civil birth registry extract or municipal correction order.',
      });
    }
  }

  // 4. Address Inconsistencies vs Legitimate Temporal Relocation
  const addrRule = findRule(rules, 'address_inconsistency', application.serviceType);
  if (addrRule) {
    const addrEntries = getFactEntries(caseDocuments, 'address').sort((a, b) =>
      a.doc.issuedDate.localeCompare(b.doc.issuedDate)
    );
    const addrThreshold =
      addrRule.threshold > 0 && addrRule.threshold <= 1
        ? addrRule.threshold
        : settings.addressSimilarityThreshold;

    let worstAddrPair: {
      older: { doc: DocumentRecord; fact: ExtractedFact };
      newer: { doc: DocumentRecord; fact: ExtractedFact };
      similarity: number;
      dayGap: number;
    } | null = null;

    for (let i = 0; i < addrEntries.length; i++) {
      for (let j = i + 1; j < addrEntries.length; j++) {
        const cmp = compareAddresses(addrEntries[i].fact.rawValue, addrEntries[j].fact.rawValue);
        if (cmp.similarity < addrThreshold) {
          const dayGap = daysBetween(addrEntries[i].doc.issuedDate, addrEntries[j].doc.issuedDate);
          if (!worstAddrPair || cmp.similarity < worstAddrPair.similarity) {
            worstAddrPair = {
              older: addrEntries[i],
              newer: addrEntries[j],
              similarity: cmp.similarity,
              dayGap,
            };
          }
        }
      }
    }

    if (worstAddrPair) {
      const hasRelocationProof =
        worstAddrPair.dayGap >= 365 &&
        caseDocuments.some((d) => {
          const lower = d.rawText.toLowerCase();
          return (
            d.issuedDate >= worstAddrPair!.older.doc.issuedDate &&
            (lower.includes('relocat') ||
              lower.includes('moved') ||
              lower.includes('new lease') ||
              lower.includes('address updated'))
          );
        });

      if (hasRelocationProof) {
        const tempRule = findRule(rules, 'temporal_change', application.serviceType);
        if (tempRule) {
          pushFinding({
            id: makeDiscrepancyId(application.id, 'temporal_change', 'address'),
            applicationId: application.id,
            caseNumber: application.caseNumber,
            applicantName: application.applicantName,
            serviceType: application.serviceType,
            type: 'temporal_change',
            severity: 'low',
            confidence: 0.9,
            ruleId: tempRule.id,
            ruleCode: tempRule.code,
            ruleName: tempRule.name,
            conflictingValues: [
              ref(worstAddrPair.older.doc, worstAddrPair.older.fact),
              ref(worstAddrPair.newer.doc, worstAddrPair.newer.fact),
            ],
            explanation: `Address changed between ${worstAddrPair.older.doc.issuedDate} ("${worstAddrPair.older.fact.rawValue}") and ${worstAddrPair.newer.doc.issuedDate} ("${worstAddrPair.newer.fact.rawValue}") over ${worstAddrPair.dayGap} days with relocation/lease documentation present.`,
            recommendedAction:
              'Confirm current utility or lease address matches the application form and mark older record as superseded.',
          });
        }
      } else {
        pushFinding({
          id: makeDiscrepancyId(application.id, 'address_inconsistency', '01'),
          applicationId: application.id,
          caseNumber: application.caseNumber,
          applicantName: application.applicantName,
          serviceType: application.serviceType,
          type: 'address_inconsistency',
          severity: worstAddrPair.dayGap < 180 ? 'high' : addrRule.severity,
          confidence: Number((0.95 - worstAddrPair.similarity * 0.2).toFixed(2)),
          ruleId: addrRule.id,
          ruleCode: addrRule.code,
          ruleName: addrRule.name,
          conflictingValues: [
            ref(worstAddrPair.older.doc, worstAddrPair.older.fact),
            ref(worstAddrPair.newer.doc, worstAddrPair.newer.fact),
          ],
          explanation: `Conflicting residential addresses recorded (${Math.round(worstAddrPair.similarity * 100)}% similarity across ${worstAddrPair.dayGap} days): "${worstAddrPair.older.fact.rawValue}" (${worstAddrPair.older.doc.fileName} p.${worstAddrPair.older.fact.pageNumber}) vs "${worstAddrPair.newer.fact.rawValue}" (${worstAddrPair.newer.doc.fileName} p.${worstAddrPair.newer.fact.pageNumber}) without documented relocation continuity.`,
          recommendedAction:
            'Assign for ward-level address verification or request recent municipal utility bill and lease proof.',
        });
      }
    }
  }

  // 5. Income Mismatches (accounting for legitimate modest annual growth over time)
  const incomeRule = findRule(rules, 'income_mismatch', application.serviceType);
  if (incomeRule) {
    const incomeEntries = getFactEntries(caseDocuments, 'annual_income')
      .map((entry) => ({
        ...entry,
        amount:
          normalizeIncome(entry.fact.normalizedValue) ?? normalizeIncome(entry.fact.rawValue),
      }))
      .filter((entry): entry is { doc: DocumentRecord; fact: ExtractedFact; amount: number } =>
        entry.amount !== null
      )
      .sort((a, b) => a.doc.issuedDate.localeCompare(b.doc.issuedDate));

    const tolerancePct =
      incomeRule.threshold > 0 ? incomeRule.threshold : settings.incomeVarianceTolerancePct;

    let worstIncomePair: {
      older: (typeof incomeEntries)[number];
      newer: (typeof incomeEntries)[number];
      variancePct: number;
      dayGap: number;
    } | null = null;

    for (let i = 0; i < incomeEntries.length; i++) {
      for (let j = i + 1; j < incomeEntries.length; j++) {
        const a = incomeEntries[i];
        const b = incomeEntries[j];
        const base = Math.max(a.amount, b.amount, 1);
        const diff = Math.abs(a.amount - b.amount);
        const variancePct = Number(((diff / base) * 100).toFixed(1));
        const dayGap = daysBetween(a.doc.issuedDate, b.doc.issuedDate);

        if (variancePct > tolerancePct) {
          if (!worstIncomePair || variancePct > worstIncomePair.variancePct) {
            worstIncomePair = { older: a, newer: b, variancePct, dayGap };
          }
        }
      }
    }

    if (worstIncomePair) {
      // Distinguish legitimate gradual wage growth (> 365 days apart and <= 24% increase with salary progression note)
      const hasIncrementNote = caseDocuments.some((d) => {
        const lower = d.rawText.toLowerCase();
        return (
          lower.includes('increment') ||
          lower.includes('annual revision') ||
          lower.includes('promotion')
        );
      });

      const isModestTemporalGrowth =
        worstIncomePair.dayGap >= 365 &&
        worstIncomePair.variancePct <= 24 &&
        worstIncomePair.newer.amount > worstIncomePair.older.amount &&
        hasIncrementNote;

      if (isModestTemporalGrowth) {
        const tempRule = findRule(rules, 'temporal_change', application.serviceType);
        if (tempRule) {
          pushFinding({
            id: makeDiscrepancyId(application.id, 'temporal_change', 'income'),
            applicationId: application.id,
            caseNumber: application.caseNumber,
            applicantName: application.applicantName,
            serviceType: application.serviceType,
            type: 'temporal_change',
            severity: 'low',
            confidence: 0.87,
            ruleId: tempRule.id,
            ruleCode: tempRule.code,
            ruleName: tempRule.name,
            conflictingValues: [
              ref(worstIncomePair.older.doc, worstIncomePair.older.fact),
              ref(worstIncomePair.newer.doc, worstIncomePair.newer.fact),
            ],
            explanation: `Reported annual income increased by ${worstIncomePair.variancePct}% across ${worstIncomePair.dayGap} days (₹${worstIncomePair.older.amount.toLocaleString('en-IN')} on ${worstIncomePair.older.doc.issuedDate} to ₹${worstIncomePair.newer.amount.toLocaleString('en-IN')} on ${worstIncomePair.newer.doc.issuedDate}) consistent with documented annual wage progression.`,
            recommendedAction:
              'Evaluate eligibility using the most recent verified income figure and log temporal progression.',
          });
        }
      } else {
        pushFinding({
          id: makeDiscrepancyId(application.id, 'income_mismatch', '01'),
          applicationId: application.id,
          caseNumber: application.caseNumber,
          applicantName: application.applicantName,
          serviceType: application.serviceType,
          type: 'income_mismatch',
          severity: worstIncomePair.variancePct >= 35 ? 'critical' : incomeRule.severity,
          confidence: 0.96,
          ruleId: incomeRule.id,
          ruleCode: incomeRule.code,
          ruleName: incomeRule.name,
          conflictingValues: [
            ref(worstIncomePair.older.doc, worstIncomePair.older.fact),
            ref(worstIncomePair.newer.doc, worstIncomePair.newer.fact),
          ],
          explanation: `Annual income differs by ${worstIncomePair.variancePct}% (threshold: ${tolerancePct}%) between ${worstIncomePair.older.doc.fileName} (₹${worstIncomePair.older.amount.toLocaleString('en-IN')}, p.${worstIncomePair.older.fact.pageNumber}, issued ${worstIncomePair.older.doc.issuedDate}) and ${worstIncomePair.newer.doc.fileName} (₹${worstIncomePair.newer.amount.toLocaleString('en-IN')}, p.${worstIncomePair.newer.fact.pageNumber}, issued ${worstIncomePair.newer.doc.issuedDate}).`,
          recommendedAction:
            'Cross-check latest tax assessment and employer payroll ledger; request applicant clarification on undisclosed income streams.',
        });
      }
    }
  }

  // 6. Family Composition Differences
  const familyRule = findRule(rules, 'family_composition_difference', application.serviceType);
  if (familyRule) {
    const sizeEntries = getFactEntries(caseDocuments, 'household_size')
      .map((entry) => ({
        ...entry,
        size: Number.parseInt(entry.fact.normalizedValue, 10),
      }))
      .filter((entry) => !Number.isNaN(entry.size));

    const uniqueSizes = new Map<number, (typeof sizeEntries)[number]>();
    for (const entry of sizeEntries) {
      if (!uniqueSizes.has(entry.size)) uniqueSizes.set(entry.size, entry);
    }

    if (uniqueSizes.size > 1) {
      const sorted = Array.from(uniqueSizes.values()).sort((a, b) =>
        a.doc.issuedDate.localeCompare(b.doc.issuedDate)
      );
      const first = sorted[0];
      const last = sorted[sorted.length - 1];
      const dayGap = daysBetween(first.doc.issuedDate, last.doc.issuedDate);
      const hasLifeEvent = caseDocuments.some((d) => {
        const lower = d.rawText.toLowerCase();
        return (
          lower.includes('newborn') ||
          lower.includes('birth certificate') ||
          lower.includes('marriage')
        );
      });

      if (dayGap >= 180 && hasLifeEvent && Math.abs(last.size - first.size) === 1) {
        const tempRule = findRule(rules, 'temporal_change', application.serviceType);
        if (tempRule) {
          pushFinding({
            id: makeDiscrepancyId(application.id, 'temporal_change', 'family'),
            applicationId: application.id,
            caseNumber: application.caseNumber,
            applicantName: application.applicantName,
            serviceType: application.serviceType,
            type: 'temporal_change',
            severity: 'low',
            confidence: 0.89,
            ruleId: tempRule.id,
            ruleCode: tempRule.code,
            ruleName: tempRule.name,
            conflictingValues: sorted.map((e) => ref(e.doc, e.fact)),
            explanation: `Household size changed from ${first.size} (${first.doc.issuedDate}) to ${last.size} (${last.doc.issuedDate}) following a documented birth/marriage life event.`,
            recommendedAction:
              'Confirm supporting birth or marriage certificate and update active household roster.',
          });
        }
      } else {
        pushFinding({
          id: makeDiscrepancyId(application.id, 'family_composition_difference', '01'),
          applicationId: application.id,
          caseNumber: application.caseNumber,
          applicantName: application.applicantName,
          serviceType: application.serviceType,
          type: 'family_composition_difference',
          severity: familyRule.severity,
          confidence: 0.94,
          ruleId: familyRule.id,
          ruleCode: familyRule.code,
          ruleName: familyRule.name,
          conflictingValues: sorted.map((e) => ref(e.doc, e.fact)),
          explanation: `Declared household headcount conflicts across documents: ${sorted
            .map((e) => `${e.size} members in ${e.doc.fileName} (p.${e.fact.pageNumber})`)
            .join(' vs ')}.`,
          recommendedAction:
            'Reconcile household roster against municipal ration card registry and verify dependent residency.',
        });
      }
    }
  }

  // 7. Relationship Inconsistencies (same person listed with conflicting relationships across docs)
  const relRule = findRule(rules, 'relationship_inconsistency', application.serviceType);
  if (relRule) {
    const memberMap = new Map<
      string,
      Array<{ doc: DocumentRecord; name: string; relationship: string }>
    >();

    for (const doc of caseDocuments) {
      for (const member of doc.familyMembers ?? []) {
        const key = normalizeName(member.name);
        if (!key) continue;
        const list = memberMap.get(key) ?? [];
        list.push({
          doc,
          name: member.name,
          relationship: member.relationship.trim().toLowerCase(),
        });
        memberMap.set(key, list);
      }
    }

    for (const [, occurrences] of memberMap.entries()) {
      const distinctRels = new Set(occurrences.map((o) => o.relationship));
      if (distinctRels.size > 1) {
        const first = occurrences[0];
        const second = occurrences.find((o) => o.relationship !== first.relationship)!;
        pushFinding({
          id: makeDiscrepancyId(application.id, 'relationship_inconsistency', '01'),
          applicationId: application.id,
          caseNumber: application.caseNumber,
          applicantName: application.applicantName,
          serviceType: application.serviceType,
          type: 'relationship_inconsistency',
          severity: relRule.severity,
          confidence: 0.95,
          ruleId: relRule.id,
          ruleCode: relRule.code,
          ruleName: relRule.name,
          conflictingValues: [
            {
              documentId: first.doc.id,
              documentName: first.doc.fileName,
              documentType: first.doc.documentType,
              fieldName: 'family_relationship',
              rawValue: `${first.name} (${first.relationship})`,
              normalizedValue: first.relationship,
              pageNumber: 1,
              issuedDate: first.doc.issuedDate,
            },
            {
              documentId: second.doc.id,
              documentName: second.doc.fileName,
              documentType: second.doc.documentType,
              fieldName: 'family_relationship',
              rawValue: `${second.name} (${second.relationship})`,
              normalizedValue: second.relationship,
              pageNumber: 1,
              issuedDate: second.doc.issuedDate,
            },
          ],
          explanation: `Household member "${first.name}" is declared as "${first.relationship}" in ${first.doc.fileName} (p.1) but recorded as "${second.relationship}" in ${second.doc.fileName} (p.1).`,
          recommendedAction:
            'Request civil registry proof of kinship (birth or marriage record) before finalizing dependency credits.',
        });
        break;
      }
    }
  }

  // 8. Outdated Records
  const outdatedRule = findRule(rules, 'outdated_record', application.serviceType);
  if (outdatedRule) {
    const maxAgeDays = outdatedRule.maxAgeDays ?? settings.recordStalenessDays;
    // Check staleness against the most recent document of each type so historical comparison docs do not false-positive
    const latestByType = new Map<DocumentType, DocumentRecord>();
    for (const doc of caseDocuments) {
      const existing = latestByType.get(doc.documentType);
      if (!existing || doc.issuedDate > existing.issuedDate) {
        latestByType.set(doc.documentType, doc);
      }
    }

    const hasCurrentIncomeCert =
      latestByType.has('income_certificate') &&
      daysBetween(latestByType.get('income_certificate')!.issuedDate, referenceDate) <= maxAgeDays;

    const staleDocs = Array.from(latestByType.values()).filter((doc) => {
      if (
        doc.documentType === 'identity_card' ||
        doc.documentType === 'birth_certificate' ||
        doc.documentType === 'ration_card'
      ) {
        return Boolean(doc.expiryDate && doc.expiryDate < referenceDate);
      }
      if (doc.documentType === 'tax_return' && hasCurrentIncomeCert) {
        return false;
      }
      if (doc.expiryDate && doc.expiryDate < referenceDate) return true;
      const ageDays = daysBetween(doc.issuedDate, referenceDate);
      return ageDays > maxAgeDays;
    });

    if (staleDocs.length > 0) {
      const targetDoc = staleDocs[0];
      const ageDays = daysBetween(targetDoc.issuedDate, referenceDate);
      pushFinding({
        id: makeDiscrepancyId(application.id, 'outdated_record', targetDoc.id.slice(-4)),
        applicationId: application.id,
        caseNumber: application.caseNumber,
        applicantName: application.applicantName,
        serviceType: application.serviceType,
        type: 'outdated_record',
        severity: outdatedRule.severity,
        confidence: 0.99,
        ruleId: outdatedRule.id,
        ruleCode: outdatedRule.code,
        ruleName: outdatedRule.name,
        conflictingValues: [
          {
            documentId: targetDoc.id,
            documentName: targetDoc.fileName,
            documentType: targetDoc.documentType,
            fieldName: 'issued_date',
            rawValue: `Issued ${targetDoc.issuedDate}${targetDoc.expiryDate ? ` (Expired ${targetDoc.expiryDate})` : ''}`,
            normalizedValue: `${ageDays} days old`,
            pageNumber: 1,
            issuedDate: targetDoc.issuedDate,
          },
        ],
        explanation: `${targetDoc.fileName} (${targetDoc.documentType.replace(/_/g, ' ')}) was issued on ${targetDoc.issuedDate} (${ageDays} days prior to review date ${referenceDate}), exceeding the ${maxAgeDays}-day validity window.`,
        recommendedAction:
          'Request a freshly issued certificate or current-cycle utility/income statement from the applicant.',
      });
    }
  }

  // 9. Possible Duplicate Records (Cross-application non-merging entity resolution)
  const dupRule = findRule(rules, 'possible_duplicate', application.serviceType);
  if (dupRule) {
    for (const other of allApplications) {
      if (other.id === application.id) continue;
      const match = evaluateEntityMatch(
        {
          name: application.applicantName,
          dob: application.dateOfBirth,
          nationalIdHash: application.nationalIdHash,
          address: application.primaryAddress,
        },
        {
          name: other.applicantName,
          dob: other.dateOfBirth,
          nationalIdHash: other.nationalIdHash,
          address: other.primaryAddress,
        }
      );

      if (match.disposition === 'possible_duplicate_review_required') {
        const pairKey = [application.id, other.id].sort().join('_').slice(-8);
        pushFinding({
          id: makeDiscrepancyId(application.id, 'possible_duplicate', pairKey),
          applicationId: application.id,
          caseNumber: application.caseNumber,
          applicantName: application.applicantName,
          serviceType: application.serviceType,
          type: 'possible_duplicate',
          severity: match.sameNationalId ? 'critical' : dupRule.severity,
          confidence: match.score,
          ruleId: dupRule.id,
          ruleCode: dupRule.code,
          ruleName: dupRule.name,
          conflictingValues: [
            {
              documentId: application.id,
              documentName: `${application.caseNumber} (${application.serviceType.replace(/_/g, ' ')})`,
              documentType: 'application_form',
              fieldName: 'applicant_identity',
              rawValue: `${application.applicantName} | DOB ${application.dateOfBirth} | ID ${application.nationalIdMasked}`,
              normalizedValue: application.normalizedName,
              pageNumber: 1,
              issuedDate: application.submittedAt.slice(0, 10),
              applicationId: application.id,
            },
            {
              documentId: other.id,
              documentName: `${other.caseNumber} (${other.serviceType.replace(/_/g, ' ')})`,
              documentType: 'application_form',
              fieldName: 'applicant_identity',
              rawValue: `${other.applicantName} | DOB ${other.dateOfBirth} | ID ${other.nationalIdMasked}`,
              normalizedValue: other.normalizedName,
              pageNumber: 1,
              issuedDate: other.submittedAt.slice(0, 10),
              applicationId: other.id,
            },
          ],
          explanation: `Entity resolution flagged a ${Math.round(match.score * 100)}% identity overlap with ${other.caseNumber} (${other.applicantName})${match.sameNationalId ? ' including matching National ID hash' : ''}. Identities are intentionally kept separate pending officer adjudication.`,
          recommendedAction:
            'Inspect both case dossiers side-by-side to determine whether this is a duplicate claim, co-resident family member, or concurrent multi-scheme enrollment.',
        });
        break;
      }
    }
  }

  return findings;
}

/**
 * Constructs a property-graph representation (Neo4j-compatible node/edge topology)
 * for a selected application, connecting Applicant, Documents, Extracted Facts,
 * Addresses, Family Members, Conflicts, and Cross-Case Duplicate Candidates.
 */
export function buildCaseGraph(
  application: ApplicationRecord,
  caseDocuments: DocumentRecord[],
  caseDiscrepancies: Discrepancy[],
  allApplications: ApplicationRecord[],
  allDocuments: DocumentRecord[] = []
): CaseGraph {
  const nodes: GraphNodeData[] = [];
  const edges: GraphEdgeData[] = [];
  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();

  const addNode = (node: GraphNodeData) => {
    if (!nodeIds.has(node.id)) {
      nodeIds.add(node.id);
      nodes.push(node);
    }
  };

  const addEdge = (edge: GraphEdgeData) => {
    if (!edgeIds.has(edge.id)) {
      edgeIds.add(edge.id);
      edges.push(edge);
    }
  };

  const applicantNodeId = `applicant:${application.id}`;
  addNode({
    id: applicantNodeId,
    kind: 'applicant',
    label: application.applicantName,
    sublabel: `${application.caseNumber} · ${application.nationalIdMasked}`,
    status: application.status,
    verificationState: 'confirmed',
    metadata: {
      caseNumber: application.caseNumber,
      dateOfBirth: application.dateOfBirth,
      serviceType: application.serviceType,
      district: application.district,
      declaredIncome: application.declaredAnnualIncome,
      householdSize: application.declaredHouseholdSize,
    },
  });

  // Track rich provenance per normalized address & normalized family member
  const addressNodeMap = new Map<string, string>();
  const addressTracking = new Map<
    string,
    {
      rawValue: string;
      normalizedValue: string;
      evidenceRefs: GraphEvidenceRef[];
      docIds: Set<string>;
    }
  >();

  const familyNodeMap = new Map<string, string>();
  const familyTracking = new Map<
    string,
    {
      displayName: string;
      dob?: string;
      relationships: Set<string>;
      evidenceRefs: GraphEvidenceRef[];
      docIds: Set<string>;
    }
  >();

  const factNodesByDocField = new Map<string, string>();
  const sortedDocs = [...caseDocuments].sort((a, b) => a.issuedDate.localeCompare(b.issuedDate));

  for (const doc of sortedDocs) {
    const docNodeId = `doc:${doc.id}`;
    addNode({
      id: docNodeId,
      kind: 'document',
      label: doc.fileName,
      sublabel: `${doc.documentType.replace(/_/g, ' ')} · Issued ${doc.issuedDate}`,
      status: doc.processingStatus,
      evidenceRefs: [
        {
          documentId: doc.id,
          documentName: doc.fileName,
          documentType: doc.documentType,
          issuedDate: doc.issuedDate,
          pageNumber: 1,
          value: doc.issuingAuthority,
        },
      ],
      metadata: {
        documentId: doc.id,
        documentType: doc.documentType,
        issuedDate: doc.issuedDate,
        issuingAuthority: doc.issuingAuthority,
        pageCount: doc.pageCount,
        confidence: doc.classificationConfidence,
      },
    });

    addEdge({
      id: `edge:${applicantNodeId}->${docNodeId}`,
      source: applicantNodeId,
      target: docNodeId,
      relation: 'SUBMITTED',
      label: 'SUBMITTED',
      verificationState: 'confirmed',
    });

    for (const fact of doc.facts) {
      if (fact.fieldName === 'address') {
        const addrKey = fact.normalizedValue.toLowerCase();
        let addrNodeId = addressNodeMap.get(addrKey);
        if (!addrNodeId) {
          addrNodeId = `addr:${addressNodeMap.size + 1}:${application.id}`;
          addressNodeMap.set(addrKey, addrNodeId);
          addressTracking.set(addrNodeId, {
            rawValue: fact.rawValue,
            normalizedValue: fact.normalizedValue,
            evidenceRefs: [],
            docIds: new Set<string>(),
          });
          addNode({
            id: addrNodeId,
            kind: 'address',
            label: fact.rawValue,
            sublabel: `Normalized Address · p.${fact.pageNumber}`,
            verificationState: 'declared',
            metadata: {
              normalizedAddress: fact.normalizedValue,
              sourceDocument: doc.fileName,
              pageNumber: fact.pageNumber,
            },
          });
          addEdge({
            id: `edge:${applicantNodeId}->${addrNodeId}`,
            source: applicantNodeId,
            target: addrNodeId,
            relation: 'RESIDES_AT',
            label: 'RESIDES_AT',
            verificationState: 'declared',
          });
        }
        const tracker = addressTracking.get(addrNodeId)!;
        tracker.docIds.add(doc.id);
        tracker.evidenceRefs.push({
          documentId: doc.id,
          documentName: doc.fileName,
          documentType: doc.documentType,
          issuedDate: doc.issuedDate,
          pageNumber: fact.pageNumber,
          value: fact.rawValue,
          snippet: fact.boundingSnippet,
        });

        addEdge({
          id: `edge:${docNodeId}->${addrNodeId}:${fact.id}`,
          source: docNodeId,
          target: addrNodeId,
          relation: 'CONTAINS_FACT',
          label: `p.${fact.pageNumber}`,
        });
        factNodesByDocField.set(`${doc.id}:${fact.fieldName}`, addrNodeId);
      } else if (
        fact.fieldName === 'full_name' ||
        fact.fieldName === 'date_of_birth' ||
        fact.fieldName === 'annual_income' ||
        fact.fieldName === 'household_size'
      ) {
        const factNodeId = `fact:${fact.id}`;
        addNode({
          id: factNodeId,
          kind: 'fact',
          label: `${fact.fieldName.replace(/_/g, ' ')}: ${fact.rawValue}`,
          sublabel: `p.${fact.pageNumber} · ${Math.round(fact.confidence * 100)}% conf`,
          evidenceRefs: [
            {
              documentId: doc.id,
              documentName: doc.fileName,
              documentType: doc.documentType,
              issuedDate: doc.issuedDate,
              pageNumber: fact.pageNumber,
              value: fact.rawValue,
              snippet: fact.boundingSnippet,
            },
          ],
          metadata: {
            fieldName: fact.fieldName,
            rawValue: fact.rawValue,
            normalizedValue: fact.normalizedValue,
            pageNumber: fact.pageNumber,
            confidence: fact.confidence,
            documentName: doc.fileName,
          },
        });
        addEdge({
          id: `edge:${docNodeId}->${factNodeId}`,
          source: docNodeId,
          target: factNodeId,
          relation: 'CONTAINS_FACT',
          label: fact.fieldName,
        });
        factNodesByDocField.set(`${doc.id}:${fact.fieldName}`, factNodeId);
      }
    }

    for (const member of doc.familyMembers ?? []) {
      const famKey = normalizeName(member.name);
      if (!famKey) continue;
      let famNodeId = familyNodeMap.get(famKey);
      if (!famNodeId) {
        famNodeId = `family:${familyNodeMap.size + 1}:${application.id}`;
        familyNodeMap.set(famKey, famNodeId);
        familyTracking.set(famNodeId, {
          displayName: member.name,
          dob: member.dob,
          relationships: new Set<string>(),
          evidenceRefs: [],
          docIds: new Set<string>(),
        });
        addNode({
          id: famNodeId,
          kind: 'family',
          label: member.name,
          sublabel: `Household · ${member.relationship}`,
          verificationState: 'declared',
          metadata: {
            relationship: member.relationship,
            dob: member.dob,
            sourceDocument: doc.fileName,
          },
        });
        addEdge({
          id: `edge:${applicantNodeId}->${famNodeId}`,
          source: applicantNodeId,
          target: famNodeId,
          relation: 'FAMILY_MEMBER',
          label: member.relationship.toUpperCase(),
          verificationState: 'declared',
        });
      }
      const famTrack = familyTracking.get(famNodeId)!;
      famTrack.docIds.add(doc.id);
      famTrack.relationships.add(member.relationship);
      famTrack.evidenceRefs.push({
        documentId: doc.id,
        documentName: doc.fileName,
        documentType: doc.documentType,
        issuedDate: doc.issuedDate,
        pageNumber: doc.pages.length >= 2 ? 2 : 1,
        value: `${member.name} (${member.relationship})`,
        relationshipRole: member.relationship,
        snippet: `Registered Family Members: ${member.name} (${member.relationship})`,
      });
      factNodesByDocField.set(`${doc.id}:family:${famKey}`, famNodeId);

      addEdge({
        id: `edge:${docNodeId}->${famNodeId}:${member.relationship}`,
        source: docNodeId,
        target: famNodeId,
        relation: 'SUPPORTED_BY',
        label: member.relationship,
      });
    }
  }

  // Evaluate cross-application shared addresses and overlapping household members
  const crossApplicationsMap = new Map<string, AssociatedApplicationRef>();
  const docsByApp = new Map<string, DocumentRecord[]>();
  for (const d of allDocuments) {
    const list = docsByApp.get(d.applicationId) ?? [];
    list.push(d);
    docsByApp.set(d.applicationId, list);
  }

  const dupAppIds = new Set<string>();
  for (const disc of caseDiscrepancies) {
    if (disc.type === 'possible_duplicate') {
      for (const cv of disc.conflictingValues) {
        if (cv.applicationId && cv.applicationId !== application.id) {
          dupAppIds.add(cv.applicationId);
        }
      }
    }
  }

  const ensureCrossAppNode = (
    otherApp: ApplicationRecord,
    context: string,
    state: VerificationState,
    sharedAddress?: string,
    overlappingMember?: string,
    basis: AssociationBasis = 'residential_association',
    supportingDocs: string[] = []
  ): string => {
    const existing = crossApplicationsMap.get(otherApp.id);
    if (!existing) {
      crossApplicationsMap.set(otherApp.id, {
        applicationId: otherApp.id,
        caseNumber: otherApp.caseNumber,
        applicantName: otherApp.applicantName,
        serviceType: otherApp.serviceType,
        status: otherApp.status,
        declaredHouseholdSize: otherApp.declaredHouseholdSize,
        declaredAnnualIncome: otherApp.declaredAnnualIncome,
        submittedAt: otherApp.submittedAt,
        relationshipContext: context,
        associationBasis: basis,
        verificationState: state,
        sharedAddress,
        overlappingMember,
        supportingDocNames: supportingDocs.length > 0 ? supportingDocs : undefined,
      });
    } else {
      if (!existing.relationshipContext.includes(context)) {
        existing.relationshipContext = `${existing.relationshipContext}; ${context}`;
      }
      if (sharedAddress && !existing.sharedAddress) existing.sharedAddress = sharedAddress;
      if (overlappingMember && !existing.overlappingMember) {
        existing.overlappingMember = overlappingMember;
      }
      if (basis === 'documentary_kinship' || basis === 'verified_identity_link') {
        existing.associationBasis = basis;
      }
      if (supportingDocs.length > 0) {
        const merged = new Set([...(existing.supportingDocNames ?? []), ...supportingDocs]);
        existing.supportingDocNames = Array.from(merged);
      }
      if (state === 'unresolved') existing.verificationState = 'unresolved';
    }

    const crossNodeId = dupAppIds.has(otherApp.id) ? `dup:${otherApp.id}` : `cross:${otherApp.id}`;
    if (!nodeIds.has(crossNodeId)) {
      addNode({
        id: crossNodeId,
        kind: dupAppIds.has(otherApp.id) ? 'duplicate_candidate' : 'cross_application',
        label: otherApp.applicantName,
        sublabel: `${otherApp.caseNumber} · ${otherApp.serviceType.replace(/_/g, ' ')}`,
        status: otherApp.status,
        verificationState: state,
        associatedApplications: [crossApplicationsMap.get(otherApp.id)!],
        metadata: {
          applicationId: otherApp.id,
          caseNumber: otherApp.caseNumber,
          dateOfBirth: otherApp.dateOfBirth,
          serviceType: otherApp.serviceType,
          declaredHouseholdSize: otherApp.declaredHouseholdSize,
          declaredAnnualIncome: otherApp.declaredAnnualIncome,
          primaryAddress: otherApp.primaryAddress,
          associationBasis: basis,
          relationshipContext: context,
        },
      });
    } else {
      const existingNode = nodes.find((n) => n.id === crossNodeId);
      if (existingNode) {
        existingNode.metadata.associationBasis = crossApplicationsMap.get(otherApp.id)?.associationBasis;
        existingNode.metadata.relationshipContext = crossApplicationsMap.get(otherApp.id)?.relationshipContext;
      }
    }
    return crossNodeId;
  };

  // Match shared addresses across other applications
  for (const [addrNodeId, track] of addressTracking.entries()) {
    const associatedAppsForAddr: AssociatedApplicationRef[] = [];
    for (const otherApp of allApplications) {
      if (otherApp.id === application.id) continue;
      const otherDocs = docsByApp.get(otherApp.id) ?? [];
      const otherAddressCandidates = [
        otherApp.primaryAddress,
        ...otherDocs.flatMap((d) =>
          d.facts.filter((f) => f.fieldName === 'address').map((f) => f.rawValue)
        ),
      ];
      const hasMatch = otherAddressCandidates.some(
        (candidate) =>
          normalizeAddress(candidate) === track.normalizedValue.toLowerCase() ||
          compareAddresses(candidate, track.rawValue).similarity >= 0.88
      );
      if (hasMatch) {
        const isDup = dupAppIds.has(otherApp.id);
        const contextLabel = isDup
          ? 'Concurrent application with identity & address overlap'
          : 'Residential association (shared address across distinct applications)';
        const linkState: VerificationState = isDup ? 'unresolved' : 'possible';
        const basis: AssociationBasis = isDup
          ? 'verified_identity_link'
          : 'residential_association';
        const crossNodeId = ensureCrossAppNode(
          otherApp,
          contextLabel,
          linkState,
          track.rawValue,
          undefined,
          basis
        );
        addEdge({
          id: `edge:${addrNodeId}->${crossNodeId}:shared_addr`,
          source: addrNodeId,
          target: crossNodeId,
          relation: isDup ? 'SHARED_ADDRESS' : 'RESIDENTIAL_ASSOCIATION',
          label: isDup ? 'SHARED_ADDRESS' : 'RESIDENTIAL_ASSOC',
          verificationState: linkState,
          associationBasis: basis,
        });
        associatedAppsForAddr.push(crossApplicationsMap.get(otherApp.id)!);
      }
    }
    const addrNode = nodes.find((n) => n.id === addrNodeId);
    if (addrNode && associatedAppsForAddr.length > 0) {
      addrNode.isSharedAddress = true;
      addrNode.associatedApplications = associatedAppsForAddr;
      addrNode.metadata.sharedWithCases = associatedAppsForAddr
        .map((a) => `${a.caseNumber} (${a.applicantName})`)
        .join(', ');
    }
  }

  // Match overlapping household members across other applications
  for (const [famNodeId, famTrack] of familyTracking.entries()) {
    const associatedAppsForFam: AssociatedApplicationRef[] = [];
    const famNorm = normalizeName(famTrack.displayName);
    for (const otherApp of allApplications) {
      if (otherApp.id === application.id) continue;
      const otherDocs = docsByApp.get(otherApp.id) ?? [];
      const applicantMatch = compareNames(otherApp.applicantName, famTrack.displayName).similarity >= 0.9;
      const otherMemberMatch = otherDocs.some((d) =>
        (d.familyMembers ?? []).some(
          (m) =>
            m.normalizedName === famNorm ||
            compareNames(m.name, famTrack.displayName).similarity >= 0.9
        )
      );

      if (applicantMatch || otherMemberMatch) {
        const hasStatutoryKinshipDoc = famTrack.evidenceRefs.some(
          (r) =>
            r.documentType === 'ration_card' ||
            r.documentType === 'birth_certificate' ||
            r.documentType === 'identity_card'
        );
        const basis: AssociationBasis = hasStatutoryKinshipDoc
          ? 'documentary_kinship'
          : 'residential_association';
        const supportingDocs = famTrack.evidenceRefs.map((r) => r.documentName);
        const contextLabel = applicantMatch
          ? `Documentarily linked household member is primary applicant on ${otherApp.caseNumber}`
          : `Household member also declared on ${otherApp.caseNumber}`;
        const crossNodeId = ensureCrossAppNode(
          otherApp,
          contextLabel,
          hasStatutoryKinshipDoc ? 'confirmed' : 'possible',
          undefined,
          famTrack.displayName,
          basis,
          supportingDocs
        );
        addEdge({
          id: `edge:${famNodeId}->${crossNodeId}:cross_hh`,
          source: famNodeId,
          target: crossNodeId,
          relation: hasStatutoryKinshipDoc ? 'DOCUMENTARY_KINSHIP' : 'CROSS_APP_HOUSEHOLD',
          label: hasStatutoryKinshipDoc ? 'DOC_KINSHIP' : applicantMatch ? 'CO-APPLICANT' : 'SHARED_MEMBER',
          verificationState: hasStatutoryKinshipDoc ? 'confirmed' : 'possible',
          associationBasis: basis,
        });
        associatedAppsForFam.push(crossApplicationsMap.get(otherApp.id)!);
      }
    }
    const famNode = nodes.find((n) => n.id === famNodeId);
    if (famNode && associatedAppsForFam.length > 0) {
      famNode.associatedApplications = associatedAppsForFam;
      famNode.metadata.associatedCases = associatedAppsForFam
        .map((a) => `${a.caseNumber} (${a.applicantName})`)
        .join(', ');
    }
  }

  // Compute verification states & evidence provenance for Address and Family nodes
  const hasAddressConflict = caseDiscrepancies.some(
    (d) =>
      d.type === 'address_inconsistency' &&
      d.status !== 'resolved' &&
      d.status !== 'accepted_explanation'
  );
  const hasTemporalAddressChange = caseDiscrepancies.some(
    (d) => d.type === 'temporal_change' && d.id.endsWith('-address')
  );
  const hasCompositionConflict = caseDiscrepancies.some(
    (d) =>
      d.type === 'family_composition_difference' &&
      d.status !== 'resolved' &&
      d.status !== 'accepted_explanation'
  );

  for (const [addrNodeId, track] of addressTracking.entries()) {
    const addrNode = nodes.find((n) => n.id === addrNodeId);
    if (!addrNode) continue;

    const matchingDiscrepancy = caseDiscrepancies.find(
      (d) =>
        d.type === 'address_inconsistency' &&
        d.conflictingValues.some(
          (cv) => normalizeAddress(cv.rawValue).toLowerCase() === track.normalizedValue.toLowerCase()
        )
    );

    let state: VerificationState = 'declared';
    if (
      matchingDiscrepancy &&
      matchingDiscrepancy.status !== 'resolved' &&
      matchingDiscrepancy.status !== 'accepted_explanation'
    ) {
      state = 'unresolved';
    } else if (hasAddressConflict && addressTracking.size > 1) {
      state = 'unresolved';
    } else if (addrNode.isSharedAddress) {
      state = track.docIds.size >= 2 ? 'possible' : 'possible';
    } else if (hasTemporalAddressChange) {
      const isCurrent = normalizeAddress(application.primaryAddress).toLowerCase() === track.normalizedValue.toLowerCase();
      state = isCurrent ? 'confirmed' : 'possible';
    } else if (track.docIds.size >= 2) {
      state = 'confirmed';
    }

    addrNode.verificationState = state;
    addrNode.evidenceRefs = track.evidenceRefs;
    addrNode.relationshipEvidence =
      state === 'confirmed'
        ? `Corroborated across ${track.docIds.size} independent documents.`
        : state === 'unresolved'
        ? 'Address differs from other residential records in this dossier without documented relocation continuity.'
        : addrNode.isSharedAddress
        ? `Shared across ${addrNode.associatedApplications?.length ?? 1} additional application(s); requires co-residency verification.`
        : 'Recorded on a single source document; awaiting secondary corroboration.';
    addrNode.sublabel = `${state.toUpperCase()} · ${track.evidenceRefs.length} source ref(s)`;
    addrNode.metadata.verificationState = state;
    addrNode.metadata.supportingDocumentCount = track.docIds.size;

    const appAddrEdge = edges.find(
      (e) => e.source === applicantNodeId && e.target === addrNodeId && e.relation === 'RESIDES_AT'
    );
    if (appAddrEdge) {
      appAddrEdge.verificationState = state;
      appAddrEdge.label =
        addrNode.isSharedAddress && state !== 'unresolved' ? 'SHARED_ADDRESS' : 'RESIDES_AT';
    }
  }

  for (const [famNodeId, famTrack] of familyTracking.entries()) {
    const famNode = nodes.find((n) => n.id === famNodeId);
    if (!famNode) continue;

    const famNorm = normalizeName(famTrack.displayName);
    const relConflict = caseDiscrepancies.find(
      (d) =>
        d.type === 'relationship_inconsistency' &&
        d.conflictingValues.some((cv) => normalizeName(cv.rawValue).includes(famNorm))
    );

    let state: VerificationState = 'declared';
    if (
      relConflict &&
      relConflict.status !== 'resolved' &&
      relConflict.status !== 'accepted_explanation'
    ) {
      state = 'unresolved';
    } else if (famTrack.relationships.size > 1) {
      state = 'unresolved';
    } else if (hasCompositionConflict && (famNode.associatedApplications?.length ?? 0) > 0) {
      state = 'unresolved';
    } else if (famTrack.docIds.size >= 2) {
      state = 'confirmed';
    } else if ((famNode.associatedApplications?.length ?? 0) > 0) {
      state = 'possible';
    }

    const relSummary = Array.from(famTrack.relationships).join(' vs ');
    famNode.verificationState = state;
    famNode.evidenceRefs = famTrack.evidenceRefs;
    famNode.relationshipEvidence =
      state === 'unresolved'
        ? `Conflicting relationship roles recorded (${relSummary}) across ${famTrack.docIds.size} documents.`
        : state === 'confirmed'
        ? `Confirmed as ${relSummary} across ${famTrack.docIds.size} independent documents.`
        : state === 'possible'
        ? `Declared as ${relSummary} and cross-referenced in ${famNode.associatedApplications?.length ?? 1} associated application(s).`
        : `Declared as ${relSummary} on 1 document without secondary corroboration.`;
    famNode.sublabel = `${relSummary} · ${state.toUpperCase()}`;
    famNode.metadata.verificationState = state;
    famNode.metadata.relationship = relSummary;
    famNode.metadata.supportingDocumentCount = famTrack.docIds.size;

    const famEdge = edges.find(
      (e) => e.source === applicantNodeId && e.target === famNodeId && e.relation === 'FAMILY_MEMBER'
    );
    if (famEdge) {
      famEdge.verificationState = state;
      famEdge.label = `${relSummary.toUpperCase()} (${state})`;
    }
  }

  // Conflict nodes and conflict edges (with explicit discrepancyId for exact path focusing)
  for (const disc of caseDiscrepancies) {
    const conflictNodeId = `conflict:${disc.id}`;
    const isResolved = disc.status === 'resolved' || disc.status === 'accepted_explanation';
    const discState: VerificationState = isResolved
      ? 'confirmed'
      : disc.type === 'temporal_change'
      ? 'possible'
      : 'unresolved';

    addNode({
      id: conflictNodeId,
      kind: 'conflict',
      label: disc.ruleName,
      sublabel: `${disc.severity.toUpperCase()} · ${disc.status.replace(/_/g, ' ')}`,
      severity: disc.severity,
      status: disc.status,
      verificationState: discState,
      evidenceRefs: disc.conflictingValues.map((cv) => ({
        documentId: cv.documentId,
        documentName: cv.documentName,
        documentType: cv.documentType,
        issuedDate: cv.issuedDate,
        pageNumber: cv.pageNumber,
        value: cv.rawValue,
      })),
      metadata: {
        discrepancyId: disc.id,
        type: disc.type,
        ruleCode: disc.ruleCode,
        confidence: disc.confidence,
        explanation: disc.explanation,
        recommendedAction: disc.recommendedAction,
      },
    });

    if (disc.type === 'possible_duplicate') {
      const otherRef = disc.conflictingValues.find(
        (v) => v.applicationId && v.applicationId !== application.id
      );
      if (otherRef?.applicationId) {
        const otherApp = allApplications.find((a) => a.id === otherRef.applicationId);
        if (otherApp) {
          const dupNodeId = ensureCrossAppNode(
            otherApp,
            `Entity resolution overlap (${Math.round(disc.confidence * 100)}% match)`,
            isResolved ? 'confirmed' : 'possible',
            otherApp.primaryAddress,
            undefined
          );
          addEdge({
            id: `edge:${applicantNodeId}->${conflictNodeId}`,
            source: applicantNodeId,
            target: conflictNodeId,
            relation: 'POSSIBLE_DUPLICATE',
            label: `${Math.round(disc.confidence * 100)}% overlap`,
            isConflict: true,
            verificationState: discState,
            discrepancyId: disc.id,
          });
          addEdge({
            id: `edge:${conflictNodeId}->${dupNodeId}`,
            source: conflictNodeId,
            target: dupNodeId,
            relation: 'POSSIBLE_DUPLICATE',
            label: 'REVIEW LINK',
            isConflict: true,
            verificationState: discState,
            discrepancyId: disc.id,
          });
        }
      }
    } else {
      for (const ref of disc.conflictingValues) {
        let targetNodeId =
          factNodesByDocField.get(`${ref.documentId}:${ref.fieldName}`) ?? `doc:${ref.documentId}`;

        // Connect relationship inconsistencies directly to the affected Family Member node
        if (disc.type === 'relationship_inconsistency') {
          for (const [famKey, famNodeId] of familyNodeMap.entries()) {
            if (normalizeName(ref.rawValue).includes(famKey)) {
              targetNodeId = famNodeId;
              break;
            }
          }
        }

        if (nodeIds.has(targetNodeId)) {
          addEdge({
            id: `edge:${conflictNodeId}->${targetNodeId}:${ref.documentId}:${ref.rawValue.slice(0, 10)}`,
            source: conflictNodeId,
            target: targetNodeId,
            relation: 'CONFLICTS_WITH',
            label: `p.${ref.pageNumber}`,
            isConflict: !isResolved && disc.type !== 'temporal_change',
            verificationState: discState,
            discrepancyId: disc.id,
          });
        }
      }
    }
  }

  // Build Temporal Household History timeline (addresses, household sizes, family changes, inconsistencies)
  const householdTimeline: TemporalHouseholdEvent[] = [];
  const addrDisc = caseDiscrepancies.find((d) => d.type === 'address_inconsistency');
  const tempAddrDisc = caseDiscrepancies.find(
    (d) => d.type === 'temporal_change' && d.id.endsWith('-address')
  );
  const compDisc = caseDiscrepancies.find((d) => d.type === 'family_composition_difference');
  const tempFamDisc = caseDiscrepancies.find(
    (d) => d.type === 'temporal_change' && d.id.endsWith('-family')
  );
  const relDisc = caseDiscrepancies.find((d) => d.type === 'relationship_inconsistency');

  let prevAddressNorm: string | null = null;
  let prevHouseholdSize: number | null = null;
  const seenMembers = new Set<string>();

  for (const doc of sortedDocs) {
    const addrFact = doc.facts.find((f) => f.fieldName === 'address');
    if (addrFact) {
      const addrNorm = addrFact.normalizedValue.toLowerCase();
      const changed = prevAddressNorm !== null && prevAddressNorm !== addrNorm;
      let classification: TemporalHouseholdEvent['classification'] =
        prevAddressNorm === null ? 'baseline' : 'current';
      if (changed) {
        classification = tempAddrDisc ? 'legitimate_change' : addrDisc ? 'inconsistency' : 'current';
      }
      householdTimeline.push({
        id: `th-addr-${doc.id}`,
        date: doc.issuedDate,
        category: 'address',
        classification,
        title:
          classification === 'legitimate_change'
            ? 'Documented Residential Relocation'
            : classification === 'inconsistency'
            ? 'Unreconciled Address Divergence'
            : prevAddressNorm === null
            ? 'Initial Address Record'
            : 'Corroborated Residential Address',
        summary: `${addrFact.rawValue} (${doc.fileName}, p.${addrFact.pageNumber})`,
        documentId: doc.id,
        documentName: doc.fileName,
        documentType: doc.documentType,
        pageNumber: addrFact.pageNumber,
        discrepancyId: changed ? (tempAddrDisc?.id ?? addrDisc?.id) : undefined,
      });
      prevAddressNorm = addrNorm;
    }

    const hhFact = doc.facts.find((f) => f.fieldName === 'household_size');
    if (hhFact) {
      const size = Number.parseInt(hhFact.normalizedValue, 10);
      const changed = prevHouseholdSize !== null && !Number.isNaN(size) && prevHouseholdSize !== size;
      let classification: TemporalHouseholdEvent['classification'] =
        prevHouseholdSize === null ? 'baseline' : 'current';
      if (changed) {
        classification = tempFamDisc ? 'legitimate_change' : compDisc ? 'inconsistency' : 'current';
      }
      householdTimeline.push({
        id: `th-hh-${doc.id}`,
        date: doc.issuedDate,
        category: 'household_size',
        classification,
        title:
          classification === 'legitimate_change'
            ? 'Documented Household Roster Update'
            : classification === 'inconsistency'
            ? 'Household Size Difference'
            : prevHouseholdSize === null
            ? 'Baseline Household Count'
            : 'Consistent Household Count',
        summary: `${hhFact.rawValue} recorded in ${doc.fileName} (p.${hhFact.pageNumber})`,
        documentId: doc.id,
        documentName: doc.fileName,
        documentType: doc.documentType,
        pageNumber: hhFact.pageNumber,
        discrepancyId: changed ? (tempFamDisc?.id ?? compDisc?.id) : undefined,
      });
      if (!Number.isNaN(size)) prevHouseholdSize = size;
    }

    for (const member of doc.familyMembers ?? []) {
      const famKey = normalizeName(member.name);
      if (!seenMembers.has(famKey) || relDisc) {
        const isRelConflict =
          Boolean(relDisc) &&
          relDisc!.conflictingValues.some((cv) => normalizeName(cv.rawValue).includes(famKey));
        if (!seenMembers.has(famKey) || isRelConflict) {
          const isNewMemberAddition =
            seenMembers.size > 0 && !seenMembers.has(famKey) && Boolean(tempFamDisc);
          householdTimeline.push({
            id: `th-fam-${doc.id}-${famKey}`,
            date: doc.issuedDate,
            category: 'family_member',
            classification: isRelConflict
              ? 'inconsistency'
              : isNewMemberAddition
              ? 'legitimate_change'
              : seenMembers.has(famKey)
              ? 'current'
              : 'baseline',
            title: isRelConflict
              ? `Relationship Role Discrepancy (${member.name})`
              : isNewMemberAddition
              ? `Household Addition (${member.name})`
              : `Household Member Recorded (${member.name})`,
            summary: `Listed as ${member.relationship} in ${doc.fileName} (p.${doc.pages.length >= 2 ? 2 : 1})`,
            documentId: doc.id,
            documentName: doc.fileName,
            documentType: doc.documentType,
            pageNumber: doc.pages.length >= 2 ? 2 : 1,
            discrepancyId: isRelConflict ? relDisc?.id : tempFamDisc?.id,
          });
        }
        seenMembers.add(famKey);
      }
    }
  }

  householdTimeline.sort((a, b) => a.date.localeCompare(b.date));

  // Attach relevant temporal events to address & family nodes
  for (const node of nodes) {
    if (node.kind === 'address') {
      node.temporalHistory = householdTimeline.filter((e) => e.category === 'address');
    } else if (node.kind === 'family') {
      const famKey = normalizeName(node.label);
      node.temporalHistory = householdTimeline.filter(
        (e) =>
          e.category === 'household_size' ||
          (e.category === 'family_member' && normalizeName(e.title).includes(famKey))
      );
    }
  }

  return {
    applicationId: application.id,
    caseNumber: application.caseNumber,
    nodes,
    edges,
    householdTimeline,
    crossApplications: Array.from(crossApplicationsMap.values()),
  };
}

/**
 * Evaluates precision, recall, F1 score, and false-positive rate against the
 * synthetic dataset's ground-truth labels (planted contradictions vs legitimate changes vs clean cases).
 */
export function evaluateEngineMetrics(
  applications: ApplicationRecord[],
  discrepancies: Discrepancy[]
): EvaluationMetrics {
  const byApp = new Map<string, Discrepancy[]>();
  for (const d of discrepancies) {
    const list = byApp.get(d.applicationId) ?? [];
    list.push(d);
    byApp.set(d.applicationId, list);
  }

  const allTypes: DiscrepancyType[] = [
    'name_variation',
    'dob_conflict',
    'address_inconsistency',
    'income_mismatch',
    'family_composition_difference',
    'relationship_inconsistency',
    'outdated_record',
    'temporal_change',
    'missing_required_info',
    'possible_duplicate',
  ];

  const typeStats = new Map<
    DiscrepancyType,
    { expected: number; detected: number; tp: number; fp: number; fn: number; tn: number }
  >();
  for (const t of allTypes) {
    typeStats.set(t, { expected: 0, detected: 0, tp: 0, fp: 0, fn: 0, tn: 0 });
  }

  const SCENARIO_LABELS: Record<AdversarialScenarioTag, string> = {
    ocr_artifact: 'OCR Glyph & Scan Artifacts',
    outdated_record: 'Outdated / Expired Records',
    shared_residence: 'Shared Residence (Distinct Households)',
    similar_identity_distinct_person: 'Similar Identity / Homonym Safeguard',
    conflicting_authoritative_sources: 'Conflicting & Non-Recency Authority',
    legitimate_life_change: 'Legitimate Temporal Life Changes',
    standard_contradiction: 'Standard Statutory Contradictions',
    clean_baseline: 'Clean Baseline Dossiers',
  };

  const scenarioTags = Object.keys(SCENARIO_LABELS) as AdversarialScenarioTag[];
  const scenarioStats = new Map<
    AdversarialScenarioTag,
    { total: number; tp: number; fp: number; fn: number; tn: number }
  >();
  for (const tag of scenarioTags) {
    scenarioStats.set(tag, { total: 0, tp: 0, fp: 0, fn: 0, tn: 0 });
  }

  let plantedContradictionCases = 0;
  let legitimateChangeCases = 0;
  let cleanCases = 0;
  let truePositives = 0;
  let falsePositives = 0;
  let falseNegatives = 0;
  let trueNegatives = 0;

  const evaluated = applications.filter((a) => Boolean(a.groundTruth));

  for (const app of evaluated) {
    const gt = app.groundTruth!;
    if (gt.category === 'planted_contradiction') plantedContradictionCases++;
    else if (gt.category === 'legitimate_change') legitimateChangeCases++;
    else cleanCases++;

    const expectedSet = new Set(gt.expectedDiscrepancyTypes);
    const detectedTypes = new Set((byApp.get(app.id) ?? []).map((d) => d.type));

    // Type-level TP/FP/FN/TN
    for (const t of allTypes) {
      const stat = typeStats.get(t)!;
      const inExpected = expectedSet.has(t);
      const inDetected = detectedTypes.has(t);
      if (inExpected) stat.expected++;
      if (inDetected) stat.detected++;
      if (inExpected && inDetected) stat.tp++;
      else if (!inExpected && inDetected) stat.fp++;
      else if (inExpected && !inDetected) stat.fn++;
      else stat.tn++;
    }

    // Case-level contradiction binary classification (contradiction vs non-contradiction)
    // Note: 'temporal_change' is an informational legitimate change, not a contradiction alert
    const detectedContradictions = (byApp.get(app.id) ?? []).filter(
      (d) => d.type !== 'temporal_change'
    );
    const isActuallyContradiction = gt.category === 'planted_contradiction';
    const flaggedAsContradiction = detectedContradictions.length > 0;

    if (isActuallyContradiction && flaggedAsContradiction) truePositives++;
    else if (!isActuallyContradiction && flaggedAsContradiction) falsePositives++;
    else if (isActuallyContradiction && !flaggedAsContradiction) falseNegatives++;
    else trueNegatives++;

    // Scenario-level evaluation
    const tag: AdversarialScenarioTag =
      gt.scenarioTag ??
      (gt.category === 'legitimate_change'
        ? 'legitimate_life_change'
        : gt.category === 'planted_contradiction'
        ? gt.expectedDiscrepancyTypes.includes('outdated_record')
          ? 'outdated_record'
          : 'standard_contradiction'
        : 'clean_baseline');

    const scStat = scenarioStats.get(tag);
    if (scStat) {
      scStat.total++;
      if (isActuallyContradiction && flaggedAsContradiction) scStat.tp++;
      else if (!isActuallyContradiction && flaggedAsContradiction) scStat.fp++;
      else if (isActuallyContradiction && !flaggedAsContradiction) scStat.fn++;
      else scStat.tn++;
    }
  }

  const precision =
    truePositives + falsePositives > 0
      ? Number((truePositives / (truePositives + falsePositives)).toFixed(4))
      : 1;
  const recall =
    truePositives + falseNegatives > 0
      ? Number((truePositives / (truePositives + falseNegatives)).toFixed(4))
      : 1;
  const f1Score =
    precision + recall > 0 ? Number(((2 * precision * recall) / (precision + recall)).toFixed(4)) : 0;
  const falsePositiveRate =
    falsePositives + trueNegatives > 0
      ? Number((falsePositives / (falsePositives + trueNegatives)).toFixed(4))
      : 0;

  return {
    totalCasesEvaluated: evaluated.length,
    plantedContradictionCases,
    legitimateChangeCases,
    cleanCases,
    truePositives,
    falsePositives,
    falseNegatives,
    trueNegatives,
    precision,
    recall,
    f1Score,
    falsePositiveRate,
    byDiscrepancyType: allTypes.map((type) => {
      const s = typeStats.get(type)!;
      const p = s.tp + s.fp > 0 ? Number((s.tp / (s.tp + s.fp)).toFixed(4)) : 1;
      const r = s.tp + s.fn > 0 ? Number((s.tp / (s.tp + s.fn)).toFixed(4)) : 1;
      const f1 = p + r > 0 ? Number(((2 * p * r) / (p + r)).toFixed(4)) : 0;
      const fpr = s.fp + s.tn > 0 ? Number((s.fp / (s.fp + s.tn)).toFixed(4)) : 0;
      return {
        type,
        expected: s.expected,
        detected: s.detected,
        tp: s.tp,
        fp: s.fp,
        fn: s.fn,
        tn: s.tn,
        precision: p,
        recall: r,
        f1Score: f1,
        falsePositiveRate: fpr,
      };
    }),
    byScenario: scenarioTags
      .filter((tag) => (scenarioStats.get(tag)?.total ?? 0) > 0)
      .map((scenarioTag) => {
        const s = scenarioStats.get(scenarioTag)!;
        const p = s.tp + s.fp > 0 ? Number((s.tp / (s.tp + s.fp)).toFixed(4)) : 1;
        const r = s.tp + s.fn > 0 ? Number((s.tp / (s.tp + s.fn)).toFixed(4)) : 1;
        const f1 = p + r > 0 ? Number(((2 * p * r) / (p + r)).toFixed(4)) : 0;
        const fpr = s.fp + s.tn > 0 ? Number((s.fp / (s.fp + s.tn)).toFixed(4)) : 0;
        return {
          scenarioTag,
          label: SCENARIO_LABELS[scenarioTag],
          totalCases: s.total,
          tp: s.tp,
          fp: s.fp,
          fn: s.fn,
          tn: s.tn,
          precision: p,
          recall: r,
          f1Score: f1,
          falsePositiveRate: fpr,
        };
      }),
  };
}
