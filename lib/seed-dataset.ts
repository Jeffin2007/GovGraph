import crypto from 'node:crypto';
import {
  ApplicationRecord,
  AppSettings,
  AuditLog,
  Discrepancy,
  DocumentRecord,
  DocumentType,
  ExtractedFact,
  FamilyMember,
  GovGraphDatabase,
  ServiceType,
  UserRecord,
  VerificationRule,
} from './types';
import {
  maskNationalId,
  normalizeAddress,
  normalizeDate,
  normalizeName,
  normalizeNationalId,
} from './normalization';
import {
  DEFAULT_REFERENCE_DATE,
  runDeterministicVerificationForCase,
} from './verification-engine';
import { buildMultiApplicationIntelligence } from './multi-application-intelligence';
import { createDefaultSourceAuthorityPolicies } from './source-authority';

function hashPasswordDeterministic(password: string, saltHex: string): string {
  const derived = crypto.scryptSync(password, saltHex, 32).toString('hex');
  return `${saltHex}:${derived}`;
}

function hashNationalId(raw: string): string {
  return crypto
    .createHash('sha256')
    .update(`govgraph-nid-v1:${normalizeNationalId(raw)}`)
    .digest('hex')
    .slice(0, 16);
}

export const DEFAULT_SETTINGS: AppSettings = {
  agencyName: 'Department of Civic Verification & Public Benefits',
  jurisdiction: 'Metropolitan Civic District',
  ocrEngine: 'Structured Text + PDF Parser',
  nameSimilarityThreshold: 0.85,
  addressSimilarityThreshold: 0.72,
  incomeVarianceTolerancePct: 15,
  recordStalenessDays: 365,
  enableLlmExplanations: true,
  requireDualSignoffCritical: true,
  retentionDays: 2555,
};

export function createDefaultRules(): VerificationRule[] {
  const allServices: ServiceType[] = [
    'ration_card',
    'housing_assistance',
    'social_pension',
    'income_certificate',
    'disability_benefit',
  ];

  return [
    {
      id: 'rule-name-01',
      code: 'GG-ID-001',
      name: 'Cross-Document Name Consistency',
      serviceTypes: allServices,
      discrepancyType: 'name_variation',
      severity: 'medium',
      enabled: true,
      threshold: 0.85,
      description:
        'Flags applicant name spelling or surname divergences below 85% normalized token-sort similarity across submitted documents, while ignoring minor middle-initial expansions.',
      legalReference: 'Civic Identity Verification Standard §4.2',
      updatedAt: '2026-10-01T09:00:00.000Z',
      updatedBy: 'Elena Vance',
    },
    {
      id: 'rule-dob-01',
      code: 'GG-ID-002',
      name: 'Immutable Date-of-Birth Match',
      serviceTypes: allServices,
      discrepancyType: 'dob_conflict',
      severity: 'critical',
      enabled: true,
      threshold: 1.0,
      description:
        'Requires exact ISO date-of-birth agreement across National Identity Card, Application Form, and supporting civil records.',
      legalReference: 'Civil Registry Integrity Directive §2.1',
      updatedAt: '2026-10-01T09:00:00.000Z',
      updatedBy: 'Elena Vance',
    },
    {
      id: 'rule-addr-01',
      code: 'GG-RES-003',
      name: 'Residential Address Consistency',
      serviceTypes: allServices,
      discrepancyType: 'address_inconsistency',
      severity: 'medium',
      enabled: true,
      threshold: 0.72,
      description:
        'Detects conflicting residential addresses below 72% normalized address similarity unless supported by documented relocation continuity.',
      legalReference: 'Municipal Residency Ordinance §11.4',
      updatedAt: '2026-10-01T09:00:00.000Z',
      updatedBy: 'Elena Vance',
    },
    {
      id: 'rule-inc-01',
      code: 'GG-FIN-004',
      name: 'Annual Household Income Reconciliation',
      serviceTypes: ['ration_card', 'housing_assistance', 'social_pension', 'income_certificate'],
      discrepancyType: 'income_mismatch',
      severity: 'high',
      enabled: true,
      threshold: 15,
      description:
        'Flags income discrepancies exceeding 15% variance between application declarations, income certificates, and tax returns, distinguishing documented gradual annual wage increments.',
      legalReference: 'Public Subsidy Means-Testing Act §8.3',
      updatedAt: '2026-10-05T11:30:00.000Z',
      updatedBy: 'Elena Vance',
    },
    {
      id: 'rule-fam-01',
      code: 'GG-FAM-005',
      name: 'Household Composition Reconciliation',
      serviceTypes: ['ration_card', 'housing_assistance'],
      discrepancyType: 'family_composition_difference',
      severity: 'high',
      enabled: true,
      threshold: 0,
      description:
        'Verifies that declared household headcount on the application matches the municipal ration card and residency dossier unless explained by a recent birth or marriage event.',
      legalReference: 'Household Allocation Regulation §6.1',
      updatedAt: '2026-10-08T14:00:00.000Z',
      updatedBy: 'Elena Vance',
    },
    {
      id: 'rule-rel-01',
      code: 'GG-FAM-006',
      name: 'Family Relationship Graph Consistency',
      serviceTypes: ['ration_card', 'housing_assistance', 'social_pension'],
      discrepancyType: 'relationship_inconsistency',
      severity: 'high',
      enabled: true,
      threshold: 1,
      description:
        'Detects conflicting kinship relationships assigned to the same named household member across different documents.',
      legalReference: 'Dependent Eligibility Schedule §3.7',
      updatedAt: '2026-10-10T10:15:00.000Z',
      updatedBy: 'Elena Vance',
    },
    {
      id: 'rule-stale-01',
      code: 'GG-TMP-007',
      name: 'Certificate Recency & Expiry Check',
      serviceTypes: allServices,
      discrepancyType: 'outdated_record',
      severity: 'medium',
      enabled: true,
      threshold: 365,
      maxAgeDays: 365,
      description:
        'Flags expired records or income/residency certificates older than 365 days at the time of officer verification.',
      legalReference: 'Document Validity Schedule §5.0',
      updatedAt: '2026-10-12T16:20:00.000Z',
      updatedBy: 'Elena Vance',
    },
    {
      id: 'rule-temp-01',
      code: 'GG-TMP-008',
      name: 'Legitimate Temporal Change Tracking',
      serviceTypes: allServices,
      discrepancyType: 'temporal_change',
      severity: 'low',
      enabled: true,
      threshold: 365,
      description:
        'Classifies documented life changes (relocation with lease proof, modest annual wage increments, marriage surname updates, newborn additions) as low-severity temporal transitions rather than contradictions.',
      legalReference: 'Longitudinal Record Continuity Policy §9.2',
      updatedAt: '2026-10-14T08:45:00.000Z',
      updatedBy: 'Elena Vance',
    },
    {
      id: 'rule-miss-01',
      code: 'GG-DOC-009',
      name: 'Mandatory Statutory Dossier Completeness',
      serviceTypes: allServices,
      discrepancyType: 'missing_required_info',
      severity: 'high',
      enabled: true,
      threshold: 1,
      description:
        'Checks that every application includes all required statutory documents and mandatory identity/address fields for its service category.',
      legalReference: 'Administrative Completeness Rule §1.4',
      updatedAt: '2026-10-15T12:00:00.000Z',
      updatedBy: 'Elena Vance',
    },
    {
      id: 'rule-dup-01',
      code: 'GG-ENT-010',
      name: 'Non-Merging Duplicate Record Screening',
      serviceTypes: allServices,
      discrepancyType: 'possible_duplicate',
      severity: 'critical',
      enabled: true,
      threshold: 0.85,
      description:
        'Flags overlapping applicant identities across active applications (matching national ID hash or high name+DOB/address similarity) for manual officer review without automatically merging citizen profiles.',
      legalReference: 'Duplicate Benefit Prevention Mandate §12.1',
      updatedAt: '2026-10-18T15:00:00.000Z',
      updatedBy: 'Elena Vance',
    },
  ];
}

export function createDefaultUsers(): UserRecord[] {
  return [
    {
      id: 'usr-admin-01',
      email: 'elena.vance@civicverify.gov',
      name: 'Elena Vance',
      department: 'Verification Policy & Governance',
      badgeId: 'GOV-ADM-104',
      role: 'admin',
      active: true,
      passwordHash: hashPasswordDeterministic('GovGraphAdmin!2026', 'a1b2c3d4e5f60718'),
      createdAt: '2026-01-15T08:00:00.000Z',
    },
    {
      id: 'usr-senior-01',
      email: 'marcus.chen@civicverify.gov',
      name: 'Marcus Chen',
      department: 'Public Benefits Adjudication',
      badgeId: 'GOV-SNR-219',
      role: 'senior_officer',
      active: true,
      passwordHash: hashPasswordDeterministic('SeniorReview!2026', 'b2c3d4e5f6071829'),
      createdAt: '2026-02-10T08:30:00.000Z',
    },
    {
      id: 'usr-officer-01',
      email: 'priya.nair@civicverify.gov',
      name: 'Priya Nair',
      department: 'Ration & Housing Verification Unit',
      badgeId: 'GOV-OFF-342',
      role: 'officer',
      active: true,
      passwordHash: hashPasswordDeterministic('VerifyCase!2026', 'c3d4e5f60718293a'),
      createdAt: '2026-03-04T09:15:00.000Z',
    },
    {
      id: 'usr-auditor-01',
      email: 'david.okafor@civicverify.gov',
      name: 'David Okafor',
      department: 'Office of the Inspector General',
      badgeId: 'GOV-AUD-408',
      role: 'auditor',
      active: true,
      passwordHash: hashPasswordDeterministic('AuditLog!2026', 'd4e5f60718293a4b'),
      createdAt: '2026-04-20T10:00:00.000Z',
    },
  ];
}

function makeFact(
  docId: string,
  appId: string,
  fieldName: ExtractedFact['fieldName'],
  rawValue: string,
  normalizedValue: string,
  pageNumber: number,
  confidence: number,
  issuedDate: string,
  snippet: string
): ExtractedFact {
  return {
    id: `fact-${docId}-${fieldName}`,
    documentId: docId,
    applicationId: appId,
    fieldName,
    rawValue,
    normalizedValue,
    pageNumber,
    confidence,
    extractionMethod: 'pymupdf_text',
    boundingSnippet: snippet,
    issuedDate,
  };
}

export function generateSyntheticSeedDatabase(): GovGraphDatabase {
  const users = createDefaultUsers();
  const rules = createDefaultRules();
  const sourceAuthorityPolicies = createDefaultSourceAuthorityPolicies();
  const settings = { ...DEFAULT_SETTINGS };

  const appId = 'app-035';
  const caseNumber = 'GG-2026-1035';
  const fullName = 'Ethan Kerr';
  const dob = '1965-11-09';
  const rawNid = 'CIV40223795';
  const district = 'Northbridge Ward';
  const address = '264 Harbor Terrace Road, Northbridge Ward, 560134';
  const serviceType: ServiceType = 'ration_card';
  const baseIncome = 244000;
  const householdSize = 3;
  const assignedOfficer = users[1];
  const submittedAt = '2026-11-15T09:58:00.000Z';

  const app: ApplicationRecord = {
    id: appId,
    caseNumber,
    applicantName: fullName,
    normalizedName: normalizeName(fullName),
    nationalIdMasked: maskNationalId(rawNid),
    nationalIdHash: hashNationalId(rawNid),
    dateOfBirth: dob,
    primaryAddress: address,
    declaredAnnualIncome: baseIncome,
    declaredHouseholdSize: householdSize,
    serviceType,
    district,
    status: 'in_review',
    assignedOfficerId: assignedOfficer.id,
    assignedOfficerName: assignedOfficer.name,
    submittedAt,
    updatedAt: submittedAt,
  };

  const applications: ApplicationRecord[] = [app];
  const documents: DocumentRecord[] = [];

  const baseMembers: FamilyMember[] = [
    {
      name: 'Maya Rao',
      normalizedName: normalizeName('Maya Rao'),
      relationship: 'Spouse',
      dob: '1968-04-14',
    },
    {
      name: 'Owen Kerr',
      normalizedName: normalizeName('Owen Kerr'),
      relationship: 'Dependent Child',
      dob: '2015-08-22',
    },
  ];

  const addDocument = (params: {
    suffix: string;
    docType: DocumentType;
    fileName: string;
    issuedDate: string;
    expiryDate?: string;
    authority: string;
    docIncomeValue?: number;
    docHouseholdSize?: number;
    members?: FamilyMember[];
  }) => {
    const docId = `doc-${appId}-${params.suffix}`;
    const page1Text = [
      `OFFICIAL RECORD — ${params.authority.toUpperCase()}`,
      `Document Type: ${params.docType.replace(/_/g, ' ').toUpperCase()}`,
      `Case Reference: ${caseNumber}`,
      `Issued Date: ${params.issuedDate}${params.expiryDate ? ` | Valid Until: ${params.expiryDate}` : ''}`,
      `Full Name: ${fullName}`,
      `Date of Birth: ${dob}`,
      `National ID: ${maskNationalId(rawNid)}`,
      `Residential Address: ${address}`,
    ].join('\n');

    const page2Lines = [
      'SECTION B — ECONOMIC & HOUSEHOLD VERIFICATION',
      params.docIncomeValue !== undefined
        ? `Verified Annual Income: ₹${params.docIncomeValue.toLocaleString('en-IN')}`
        : 'Verified Annual Income: Not Applicable',
      params.docHouseholdSize !== undefined
        ? `Recorded Household Size: ${params.docHouseholdSize} members`
        : 'Recorded Household Size: Not Recorded',
    ];
    if (params.members && params.members.length > 0) {
      page2Lines.push(
        `Registered Family Members: ${params.members.map((m) => `${m.name} (${m.relationship})`).join(', ')}`
      );
    }
    const page2Text = page2Lines.join('\n');

    const facts: ExtractedFact[] = [
      makeFact(
        docId,
        appId,
        'full_name',
        fullName,
        normalizeName(fullName),
        1,
        0.98,
        params.issuedDate,
        `Full Name: ${fullName}`
      ),
      makeFact(
        docId,
        appId,
        'date_of_birth',
        dob,
        normalizeDate(dob) ?? dob,
        1,
        0.99,
        params.issuedDate,
        `Date of Birth: ${dob}`
      ),
      makeFact(
        docId,
        appId,
        'address',
        address,
        normalizeAddress(address),
        1,
        0.95,
        params.issuedDate,
        `Residential Address: ${address}`
      ),
    ];

    if (params.docIncomeValue !== undefined) {
      facts.push(
        makeFact(
          docId,
          appId,
          'annual_income',
          `₹${params.docIncomeValue.toLocaleString('en-IN')}`,
          String(params.docIncomeValue),
          2,
          0.97,
          params.issuedDate,
          `Verified Annual Income: ₹${params.docIncomeValue.toLocaleString('en-IN')}`
        )
      );
    }

    if (params.docHouseholdSize !== undefined) {
      facts.push(
        makeFact(
          docId,
          appId,
          'household_size',
          `${params.docHouseholdSize} members`,
          String(params.docHouseholdSize),
          2,
          0.96,
          params.issuedDate,
          `Recorded Household Size: ${params.docHouseholdSize} members`
        )
      );
    }

    documents.push({
      id: docId,
      applicationId: appId,
      fileName: params.fileName,
      mimeType: 'application/pdf',
      fileSize: 184_200,
      documentType: params.docType,
      classificationConfidence: 0.97,
      processingStatus: 'verified',
      pageCount: 2,
      issuedDate: params.issuedDate,
      expiryDate: params.expiryDate,
      issuingAuthority: params.authority,
      rawText: `${page1Text}\n\n--- PAGE 2 ---\n${page2Text}`,
      pages: [
        { pageNumber: 1, content: page1Text },
        { pageNumber: 2, content: page2Text },
      ],
      facts,
      familyMembers: params.members,
      uploadedBy: assignedOfficer.name,
      uploadedAt: submittedAt,
      ocrEngine: settings.ocrEngine,
    });
  };

  addDocument({
    suffix: 'appform',
    docType: 'application_form',
    fileName: `${caseNumber}_Application_Form.pdf`,
    issuedDate: '2026-11-15',
    authority: 'Civic Benefits Intake Portal',
    docIncomeValue: baseIncome,
    docHouseholdSize: householdSize,
    members: baseMembers,
  });

  addDocument({
    suffix: 'idcard',
    docType: 'identity_card',
    fileName: `${caseNumber}_National_ID_Card.pdf`,
    issuedDate: '2025-05-12',
    expiryDate: '2035-05-12',
    authority: 'National Civil Identity Registry',
  });

  addDocument({
    suffix: 'income',
    docType: 'income_certificate',
    fileName: `${caseNumber}_Income_Certificate.pdf`,
    issuedDate: '2026-09-18',
    expiryDate: '2027-09-18',
    authority: 'Municipal Revenue & Taxation Office',
    docIncomeValue: baseIncome,
  });

  addDocument({
    suffix: 'residence',
    docType: 'residence_proof',
    fileName: `${caseNumber}_Residence_Proof.pdf`,
    issuedDate: '2026-10-08',
    expiryDate: '2027-10-08',
    authority: 'Municipal Utility & Residency Bureau',
  });

  addDocument({
    suffix: 'ration',
    docType: 'ration_card',
    fileName: `${caseNumber}_Household_Ration_Card.pdf`,
    issuedDate: '2026-06-15',
    expiryDate: '2028-06-15',
    authority: 'Civil Supplies & Food Distribution Directorate',
    docHouseholdSize: householdSize,
    members: baseMembers,
  });

  const discrepancies: Discrepancy[] = runDeterministicVerificationForCase(
    app,
    documents,
    applications,
    rules,
    settings,
    DEFAULT_REFERENCE_DATE,
    [],
    sourceAuthorityPolicies
  );

  const auditLogs: AuditLog[] = [
    {
      id: 'aud-seed-ingest-035',
      timestamp: app.submittedAt,
      actorId: app.assignedOfficerId,
      actorName: app.assignedOfficerName,
      actorRole: 'senior_officer',
      action: 'DOCUMENT_EXTRACTED',
      entityType: 'document',
      entityId: documents[0].id,
      applicationId: app.id,
      caseNumber: app.caseNumber,
      details: `Extracted ${documents.reduce((acc, d) => acc + d.facts.length, 0)} structured facts across ${documents.length} documents for ${app.applicantName}.`,
      metadata: { documentsCount: documents.length },
    },
  ];

  const multiAppIntel = buildMultiApplicationIntelligence(
    applications,
    documents,
    [],
    DEFAULT_REFERENCE_DATE
  );

  return {
    version: 2,
    seededAt: '2026-11-23T00:00:00.000Z',
    users,
    applications,
    documents,
    discrepancies,
    multiAppFindings: multiAppIntel.findings,
    rules,
    sourceAuthorityPolicies,
    auditLogs,
    settings,
  };
}
