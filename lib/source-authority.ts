import {
  ApplicationRecord,
  AuditLog,
  Discrepancy,
  DocumentRecord,
  DocumentType,
  IdentityResolutionScreeningItem,
  MultiAppFinding,
  SERVICE_LABELS,
  ServiceSourceAuthorityPolicy,
  ServiceType,
  SourceAuthorityEntry,
  SourceAuthorityTier,
  StructuredVerificationReport,
  TemporalSourceAssessment,
  TemporalSourceRecordEvaluation,
  UserRecord,
} from './types';
import { daysBetween, evaluateEntityMatch } from './normalization';

export const DEFAULT_AUTHORITY_REF_DATE = '2026-11-23';

const TIER_WEIGHT: Record<SourceAuthorityTier, number> = {
  authoritative: 400,
  corroborating: 250,
  declared: 120,
  unverified: 40,
};

/**
 * Default configurable source-authority hierarchies per government service.
 * Explicitly distinguishes authoritative, corroborating, declared, and unverified records.
 */
export function createDefaultSourceAuthorityPolicies(): ServiceSourceAuthorityPolicy[] {
  const updatedAt = '2026-10-20T09:00:00.000Z';
  const updatedBy = 'Elena Vance';

  const makeEntries = (overrides: Partial<Record<DocumentType, Partial<SourceAuthorityEntry>>>): SourceAuthorityEntry[] => {
    const base: SourceAuthorityEntry[] = [
      {
        documentType: 'identity_card',
        tier: 'authoritative',
        rank: 1,
        validityDays: 3650,
        amendable: true,
        authorityBasis: 'National Civil Identity Registry (Primary Identity & DOB Authority)',
      },
      {
        documentType: 'birth_certificate',
        tier: 'authoritative',
        rank: 1,
        validityDays: 36500,
        amendable: true,
        authorityBasis: 'Municipal Civil Vital Statistics Registry (Primary Birth & Kinship Authority)',
      },
      {
        documentType: 'income_certificate',
        tier: 'authoritative',
        rank: 2,
        validityDays: 365,
        amendable: true,
        authorityBasis: 'Municipal Revenue & Taxation Office (Statutory Income Authority)',
      },
      {
        documentType: 'tax_return',
        tier: 'authoritative',
        rank: 2,
        validityDays: 365,
        amendable: true,
        authorityBasis: 'Revenue Assessment Ledger (Audited Fiscal Income Authority)',
      },
      {
        documentType: 'ration_card',
        tier: 'authoritative',
        rank: 3,
        validityDays: 1095,
        amendable: true,
        authorityBasis: 'Civil Supplies Directorate (Statutory Household Composition Roster)',
      },
      {
        documentType: 'residence_proof',
        tier: 'corroborating',
        rank: 4,
        validityDays: 365,
        amendable: true,
        authorityBasis: 'Municipal Utility & Residency Bureau (Corroborating Domicile Record)',
      },
      {
        documentType: 'utility_bill',
        tier: 'corroborating',
        rank: 5,
        validityDays: 180,
        amendable: false,
        authorityBasis: 'Regulated Municipal Utility Billing Statement (Corroborating Occupancy)',
      },
      {
        documentType: 'application_form',
        tier: 'declared',
        rank: 6,
        validityDays: 180,
        amendable: false,
        authorityBasis: 'Applicant Self-Declaration Form (Requires Authoritative Verification)',
      },
    ];

    return base
      .map((entry) => ({
        ...entry,
        ...(overrides[entry.documentType] ?? {}),
      }))
      .sort((a, b) => a.rank - b.rank);
  };

  return [
    {
      serviceType: 'ration_card',
      label: SERVICE_LABELS.ration_card,
      entries: makeEntries({
        ration_card: { rank: 1, tier: 'authoritative' },
        residence_proof: { rank: 3, tier: 'corroborating' },
      }),
      updatedAt,
      updatedBy,
    },
    {
      serviceType: 'housing_assistance',
      label: SERVICE_LABELS.housing_assistance,
      entries: makeEntries({
        income_certificate: { rank: 1, tier: 'authoritative' },
        tax_return: { rank: 1, tier: 'authoritative' },
        residence_proof: { rank: 3, tier: 'corroborating' },
      }),
      updatedAt,
      updatedBy,
    },
    {
      serviceType: 'social_pension',
      label: SERVICE_LABELS.social_pension,
      entries: makeEntries({
        birth_certificate: { rank: 1, tier: 'authoritative' },
        identity_card: { rank: 1, tier: 'authoritative' },
        income_certificate: { rank: 2, tier: 'authoritative' },
      }),
      updatedAt,
      updatedBy,
    },
    {
      serviceType: 'income_certificate',
      label: SERVICE_LABELS.income_certificate,
      entries: makeEntries({
        tax_return: { rank: 1, tier: 'authoritative' },
        income_certificate: { rank: 1, tier: 'authoritative' },
      }),
      updatedAt,
      updatedBy,
    },
    {
      serviceType: 'disability_benefit',
      label: SERVICE_LABELS.disability_benefit,
      entries: makeEntries({
        identity_card: { rank: 1, tier: 'authoritative' },
        residence_proof: { rank: 3, tier: 'corroborating' },
      }),
      updatedAt,
      updatedBy,
    },
  ];
}

export function getPolicyForService(
  serviceType: ServiceType,
  policies?: ServiceSourceAuthorityPolicy[]
): ServiceSourceAuthorityPolicy {
  const list =
    policies && policies.length > 0 ? policies : createDefaultSourceAuthorityPolicies();
  return list.find((p) => p.serviceType === serviceType) ?? list[0];
}

export function classifyDocumentAuthority(
  doc: Pick<
    DocumentRecord,
    'documentType' | 'classificationConfidence' | 'issuingAuthority' | 'rawText'
  >,
  serviceType: ServiceType,
  policies?: ServiceSourceAuthorityPolicy[]
): {
  tier: SourceAuthorityTier;
  rank: number;
  validityDays: number;
  authorityBasis: string;
  isAmendment: boolean;
} {
  const policy = getPolicyForService(serviceType, policies);
  const entry = policy.entries.find((e) => e.documentType === doc.documentType) ?? {
    documentType: doc.documentType,
    tier: 'unverified' as SourceAuthorityTier,
    rank: 9,
    validityDays: 365,
    amendable: false,
    authorityBasis: 'Unclassified External Attachment',
  };

  const lowerText = (doc.rawText ?? '').toLowerCase();
  const isAmendment =
    lowerText.includes('amendment') ||
    lowerText.includes('amended') ||
    lowerText.includes('correction order') ||
    lowerText.includes('gazette notice') ||
    lowerText.includes('superseded');

  // Downgrade to unverified if OCR/classification confidence is below threshold or issuing authority is missing/unverified
  const missingAuthority =
    !doc.issuingAuthority ||
    doc.issuingAuthority.toLowerCase().includes('unverified') ||
    doc.issuingAuthority.toLowerCase().includes('unknown');

  if (doc.classificationConfidence < 0.72 || missingAuthority) {
    return {
      tier: 'unverified',
      rank: 8,
      validityDays: entry.validityDays,
      authorityBasis: 'Downgraded to Unverified (low extraction confidence or unverified issuer)',
      isAmendment,
    };
  }

  return {
    tier: entry.tier,
    rank: entry.rank,
    validityDays: entry.validityDays,
    authorityBasis: entry.authorityBasis,
    isAmendment,
  };
}

/**
 * Temporal Source Reasoning Engine.
 * Evaluates issue dates, validity periods, amendments, issuing authorities,
 * and service-specific source authority hierarchy.
 *
 * CRITICAL SAFEGUARD: Never assumes the newest document is automatically authoritative.
 * - Active authoritative records outrank newer self-declared or unverified documents.
 * - Two active conflicting authoritative sources cannot be auto-resolved and require human adjudication.
 */
export function assessTemporalSourceAuthority(
  fieldName: string,
  entries: Array<{
    doc: DocumentRecord;
    rawValue: string;
    normalizedValue: string;
    pageNumber: number;
  }>,
  serviceType: ServiceType,
  policies?: ServiceSourceAuthorityPolicy[],
  referenceDate: string = DEFAULT_AUTHORITY_REF_DATE
): TemporalSourceAssessment {
  if (entries.length === 0) {
    return {
      fieldName,
      selectedDocumentId: null,
      selectedDocumentName: null,
      selectedAuthorityTier: null,
      selectedValue: null,
      newestDocumentId: null,
      newestDocumentName: null,
      newestIsNotAuthoritative: false,
      hasConflictingAuthoritativeSources: false,
      requiresHumanAdjudication: false,
      selectionSummary: 'No extracted source records available for this attribute.',
      evaluatedRecords: [],
    };
  }

  const refTs = Date.parse(referenceDate) || Date.parse(DEFAULT_AUTHORITY_REF_DATE);

  const evaluated: Array<
    TemporalSourceRecordEvaluation & { _score: number }
  > = entries.map((item) => {
    const auth = classifyDocumentAuthority(item.doc, serviceType, policies);
    const issuedTs = Date.parse(item.doc.issuedDate) || 0;
    const ageDays = Math.max(0, daysBetween(item.doc.issuedDate, referenceDate));
    const expiredByExpiryDate = item.doc.expiryDate
      ? (Date.parse(item.doc.expiryDate) || Infinity) < refTs
      : false;
    const expiredByWindow =
      item.doc.documentType !== 'birth_certificate' &&
      item.doc.documentType !== 'identity_card' &&
      ageDays > auth.validityDays;
    const isExpired = expiredByExpiryDate || expiredByWindow;

    let validityState: TemporalSourceRecordEvaluation['validityState'] = 'active';
    if (auth.tier === 'unverified') {
      validityState = 'unverified_low_confidence';
    } else if (isExpired) {
      validityState = 'expired';
    }

    // Score prioritizes Authority Tier & Statutory Validity OVER sheer recency
    let score = TIER_WEIGHT[auth.tier] - auth.rank * 12;
    if (isExpired) score -= 220;
    if (auth.isAmendment && !isExpired) score += 35;
    // Small recency tie-breaker (max 15 pts) only among same-tier active records
    const recencyTieBreaker = Math.max(0, 15 - Math.min(15, Math.floor(ageDays / 60)));
    score += recencyTieBreaker;

    const rationaleParts: string[] = [
      `Tier: ${auth.tier.toUpperCase()} (Rank #${auth.rank})`,
      `Issued ${item.doc.issuedDate}${item.doc.expiryDate ? ` (valid until ${item.doc.expiryDate})` : ''}`,
    ];
    if (isExpired) rationaleParts.push('EXPIRED statutory validity');
    if (auth.isAmendment) rationaleParts.push('Contains formal amendment/correction reference');

    return {
      documentId: item.doc.id,
      documentName: item.doc.fileName,
      documentType: item.doc.documentType,
      issuingAuthority: item.doc.issuingAuthority,
      issuedDate: item.doc.issuedDate,
      expiryDate: item.doc.expiryDate,
      authorityTier: auth.tier,
      authorityRank: auth.rank,
      isExpired,
      isAmendment: auth.isAmendment,
      validityState,
      rawValue: item.rawValue,
      normalizedValue: item.normalizedValue,
      pageNumber: item.pageNumber,
      rationale: rationaleParts.join(' · '),
      _score: score,
    };
  });

  // Sort by issuedDate descending to know which record is chronologically newest
  const byNewest = [...evaluated].sort((a, b) => b.issuedDate.localeCompare(a.issuedDate));
  const newest = byNewest[0];

  // Check if there are multiple active authoritative records with conflicting normalized values
  const activeAuthoritative = evaluated.filter(
    (r) => r.authorityTier === 'authoritative' && !r.isExpired
  );
  const distinctAuthValues = new Set(activeAuthoritative.map((r) => r.normalizedValue));
  const hasAmendmentAmongAuth = activeAuthoritative.some((r) => r.isAmendment);
  const hasConflictingAuthoritativeSources =
    distinctAuthValues.size > 1 && !hasAmendmentAmongAuth;

  // Sort by authority-aware score (descending)
  const byAuthorityScore = [...evaluated].sort((a, b) => b._score - a._score);
  const winner = byAuthorityScore[0];

  // If a newer amendment exists among active records, mark prior records as superseded_by_amendment
  if (winner.isAmendment && !winner.isExpired) {
    for (const r of evaluated) {
      if (r.documentId !== winner.documentId && r.issuedDate < winner.issuedDate && !r.isExpired) {
        r.validityState = 'superseded_by_amendment';
      }
    }
  }

  const newestIsNotAuthoritative =
    newest.documentId !== winner.documentId &&
    (newest.authorityTier === 'declared' ||
      newest.authorityTier === 'unverified' ||
      newest.authorityTier === 'corroborating') &&
    winner.authorityTier === 'authoritative';

  let selectionSummary: string;
  if (hasConflictingAuthoritativeSources) {
    selectionSummary = `Conflicting active authoritative records detected (${activeAuthoritative
      .map((r) => `${r.documentName}: "${r.rawValue}"`)
      .join(' vs ')}). Recency alone does not resolve statutory conflicts — authorised officer adjudication is required.`;
  } else if (newestIsNotAuthoritative) {
    selectionSummary = `Selected ${winner.documentName} (${winner.authorityTier.toUpperCase()}, issued ${winner.issuedDate}) over newer ${newest.documentName} (${newest.authorityTier.toUpperCase()}, issued ${newest.issuedDate}) because a newer self-declared or corroborating record cannot override an active authoritative statutory certificate.`;
  } else if (winner.isAmendment) {
    selectionSummary = `Selected ${winner.documentName} (${winner.authorityTier.toUpperCase()} amendment, issued ${winner.issuedDate}) superseding prior unamended records.`;
  } else {
    selectionSummary = `Selected ${winner.documentName} (${winner.authorityTier.toUpperCase()}, rank #${winner.authorityRank}, issued ${winner.issuedDate}) as highest-authority active record.`;
  }

  return {
    fieldName,
    selectedDocumentId: hasConflictingAuthoritativeSources ? null : winner.documentId,
    selectedDocumentName: hasConflictingAuthoritativeSources ? null : winner.documentName,
    selectedAuthorityTier: hasConflictingAuthoritativeSources ? null : winner.authorityTier,
    selectedValue: hasConflictingAuthoritativeSources ? null : winner.rawValue,
    newestDocumentId: newest.documentId,
    newestDocumentName: newest.documentName,
    newestIsNotAuthoritative,
    hasConflictingAuthoritativeSources,
    requiresHumanAdjudication:
      hasConflictingAuthoritativeSources ||
      newestIsNotAuthoritative ||
      new Set(evaluated.map((e) => e.normalizedValue)).size > 1,
    selectionSummary,
    evaluatedRecords: evaluated
      .sort((a, b) => b.issuedDate.localeCompare(a.issuedDate))
      .map((item) => {
        const { _score, ...clean } = item;
        void _score;
        return clean;
      }),
  };
}

/**
 * Generates an Explainable Structured Verification Report for an application dossier.
 */
export function generateStructuredVerificationReport(params: {
  application: ApplicationRecord;
  caseDocuments: DocumentRecord[];
  discrepancies: Discrepancy[];
  multiAppFindings: MultiAppFinding[];
  allApplications: ApplicationRecord[];
  policies?: ServiceSourceAuthorityPolicy[];
  auditLogs: AuditLog[];
  actor: UserRecord;
  referenceDate?: string;
}): StructuredVerificationReport {
  const {
    application,
    caseDocuments,
    discrepancies,
    multiAppFindings,
    allApplications,
    policies,
    auditLogs,
    actor,
    referenceDate = DEFAULT_AUTHORITY_REF_DATE,
  } = params;

  const policy = getPolicyForService(application.serviceType, policies);

  const documentInventory = caseDocuments.map((doc) => {
    const auth = classifyDocumentAuthority(doc, application.serviceType, policies);
    return {
      id: doc.id,
      fileName: doc.fileName,
      documentType: doc.documentType,
      authorityTier: auth.tier,
      authorityRank: auth.rank,
      issuingAuthority: doc.issuingAuthority,
      issuedDate: doc.issuedDate,
      expiryDate: doc.expiryDate,
      classificationConfidence: doc.classificationConfidence,
      pageCount: doc.pageCount,
    };
  });

  // Run temporal source reasoning across key verification attributes
  const fieldsToAssess: Array<DocumentRecord['facts'][number]['fieldName']> = [
    'full_name',
    'date_of_birth',
    'address',
    'annual_income',
    'household_size',
  ];

  const temporalSourceAssessments: TemporalSourceAssessment[] = [];
  for (const fieldName of fieldsToAssess) {
    const entries: Array<{
      doc: DocumentRecord;
      rawValue: string;
      normalizedValue: string;
      pageNumber: number;
    }> = [];
    for (const doc of caseDocuments) {
      for (const fact of doc.facts) {
        if (fact.fieldName === fieldName) {
          entries.push({
            doc,
            rawValue: fact.rawValue,
            normalizedValue: fact.normalizedValue,
            pageNumber: fact.pageNumber,
          });
        }
      }
    }
    if (entries.length > 0) {
      temporalSourceAssessments.push(
        assessTemporalSourceAuthority(
          fieldName,
          entries,
          application.serviceType,
          policies,
          referenceDate
        )
      );
    }
  }

  // Identity Resolution Safeguards screening across registry (non-merging)
  const identityResolutionSafeguards: IdentityResolutionScreeningItem[] = [];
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

    if (match.disposition !== 'distinct') {
      identityResolutionSafeguards.push({
        comparedApplicationId: other.id,
        comparedCaseNumber: other.caseNumber,
        comparedApplicantName: other.applicantName,
        nameSimilarity: match.nameSimilarity,
        addressSimilarity: match.addressSimilarity,
        sameDob: match.sameDob,
        sameNationalId: match.sameNationalId,
        isOcrNoiseMatch: match.isOcrNoiseMatch,
        score: match.score,
        disposition: match.disposition,
        safeguardReason: match.safeguardReason,
      });
    }
  }

  const relevantMultiApp = multiAppFindings.filter((f) =>
    f.applicationIds.includes(application.id)
  );

  const recommendedActionsSet = new Set<string>();
  for (const d of discrepancies) {
    recommendedActionsSet.add(`[${d.ruleCode}] ${d.recommendedAction}`);
  }
  for (const mf of relevantMultiApp) {
    if (mf.isActionableConflict) {
      recommendedActionsSet.add(`[${mf.ruleCode}] ${mf.recommendedAction}`);
    }
  }
  for (const tsa of temporalSourceAssessments) {
    if (tsa.hasConflictingAuthoritativeSources) {
      recommendedActionsSet.add(
        `[AUTHORITY CONFLICT: ${tsa.fieldName}] Escalate conflicting active authoritative sources to Senior Officer for statutory verification.`
      );
    }
  }
  if (recommendedActionsSet.size === 0) {
    recommendedActionsSet.add(
      'All extracted facts and source-authority determinations align across submitted records. Officer may proceed with standard eligibility sign-off.'
    );
  }

  const caseAuditHistory = auditLogs.filter(
    (log) =>
      log.applicationId === application.id ||
      log.caseNumber?.includes(application.caseNumber) ||
      log.entityId === application.id
  );

  return {
    reportId: `RPT-${application.caseNumber}-${Date.now().toString(36).toUpperCase()}`,
    generatedAt: new Date().toISOString(),
    generatedBy: {
      id: actor.id,
      name: actor.name,
      role: actor.role,
      badgeId: actor.badgeId,
    },
    humanOversightNotice:
      'STATUTORY OVERSIGHT MANDATE: This report is an evidence-cited decision-support record. GovGraph never automatically rejects benefit applications, accuses citizens of fraud, merges uncertain identities, or renders final eligibility determinations. All determinations require authorised human officer review.',
    application: {
      id: application.id,
      caseNumber: application.caseNumber,
      applicantName: application.applicantName,
      nationalIdMasked: application.nationalIdMasked,
      dateOfBirth: application.dateOfBirth,
      primaryAddress: application.primaryAddress,
      serviceType: application.serviceType,
      serviceLabel: SERVICE_LABELS[application.serviceType],
      district: application.district,
      status: application.status,
      submittedAt: application.submittedAt,
      declaredAnnualIncome: application.declaredAnnualIncome,
      declaredHouseholdSize: application.declaredHouseholdSize,
    },
    sourceAuthorityPolicy: policy,
    documentInventory,
    temporalSourceAssessments,
    discrepancies,
    multiApplicationFindings: relevantMultiApp,
    identityResolutionSafeguards,
    recommendedOfficerActions: Array.from(recommendedActionsSet),
    auditHistory: caseAuditHistory,
  };
}
