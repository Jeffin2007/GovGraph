import { z } from 'zod';

export type Role = 'admin' | 'senior_officer' | 'officer' | 'auditor';

export type ServiceType =
  | 'ration_card'
  | 'housing_assistance'
  | 'social_pension'
  | 'income_certificate'
  | 'disability_benefit';

export type ApplicationStatus =
  | 'pending_review'
  | 'in_review'
  | 'clarification_requested'
  | 'field_verification'
  | 'verified'
  | 'rejected';

export type DocumentType =
  | 'identity_card'
  | 'income_certificate'
  | 'residence_proof'
  | 'ration_card'
  | 'application_form'
  | 'birth_certificate'
  | 'tax_return'
  | 'utility_bill';

export type DiscrepancyType =
  | 'name_variation'
  | 'dob_conflict'
  | 'address_inconsistency'
  | 'income_mismatch'
  | 'family_composition_difference'
  | 'relationship_inconsistency'
  | 'outdated_record'
  | 'temporal_change'
  | 'missing_required_info'
  | 'possible_duplicate';

export type Severity = 'critical' | 'high' | 'medium' | 'low';

export type DiscrepancyStatus =
  | 'open'
  | 'accepted_explanation'
  | 'clarification_requested'
  | 'field_verification'
  | 'resolved';

export type GroundTruthCategory =
  | 'planted_contradiction'
  | 'legitimate_change'
  | 'clean';

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  department: string;
  badgeId: string;
  role: Role;
  active: boolean;
  passwordHash: string;
  createdAt: string;
}

export type PublicUser = Omit<UserRecord, 'passwordHash'>;

export interface FamilyMember {
  name: string;
  normalizedName: string;
  relationship: string;
  dob?: string;
  age?: number;
}

export interface ExtractedFact {
  id: string;
  documentId: string;
  applicationId: string;
  fieldName:
    | 'full_name'
    | 'date_of_birth'
    | 'national_id'
    | 'address'
    | 'annual_income'
    | 'household_size'
    | 'family_members'
    | 'guardian_name'
    | 'relationship_status'
    | 'employer'
    | 'document_number';
  rawValue: string;
  normalizedValue: string;
  pageNumber: number;
  confidence: number;
  extractionMethod: 'pymupdf_text' | 'ocr_vision' | 'gemini_structured' | 'deterministic_parser';
  boundingSnippet: string;
  issuedDate?: string;
}

export interface DocumentRecord {
  id: string;
  applicationId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  documentType: DocumentType;
  classificationConfidence: number;
  processingStatus: 'queued' | 'processing' | 'extracted' | 'verified' | 'failed';
  pageCount: number;
  issuedDate: string;
  expiryDate?: string;
  issuingAuthority: string;
  rawText: string;
  pages: Array<{ pageNumber: number; content: string }>;
  facts: ExtractedFact[];
  familyMembers?: FamilyMember[];
  uploadedBy: string;
  uploadedAt: string;
  ocrEngine: string;
}

export type SourceAuthorityTier =
  | 'authoritative'
  | 'corroborating'
  | 'declared'
  | 'unverified';

export type AdversarialScenarioTag =
  | 'ocr_artifact'
  | 'outdated_record'
  | 'shared_residence'
  | 'similar_identity_distinct_person'
  | 'conflicting_authoritative_sources'
  | 'legitimate_life_change'
  | 'standard_contradiction'
  | 'clean_baseline';

export interface ConflictingValueRef {
  documentId: string;
  documentName: string;
  documentType: DocumentType;
  fieldName: string;
  rawValue: string;
  normalizedValue: string;
  pageNumber: number;
  issuedDate: string;
  expiryDate?: string;
  issuingAuthority?: string;
  authorityTier?: SourceAuthorityTier;
  authorityRank?: number;
  isAmendment?: boolean;
  applicationId?: string;
  caseNumber?: string;
  serviceType?: ServiceType;
}

export interface Discrepancy {
  id: string;
  applicationId: string;
  caseNumber: string;
  applicantName: string;
  serviceType: ServiceType;
  type: DiscrepancyType;
  severity: Severity;
  status: DiscrepancyStatus;
  confidence: number;
  ruleId: string;
  ruleCode: string;
  ruleName: string;
  conflictingValues: ConflictingValueRef[];
  temporalAuthorityNote?: string;
  newestIsNotAuthoritative?: boolean;
  hasConflictingAuthoritativeSources?: boolean;
  explanation: string;
  aiSummary?: string;
  recommendedAction: string;
  resolvedBy?: string;
  resolvedByName?: string;
  resolvedAt?: string;
  resolutionNotes?: string;
  createdAt: string;
}

export interface ApplicationRecord {
  id: string;
  caseNumber: string;
  applicantName: string;
  normalizedName: string;
  nationalIdMasked: string;
  nationalIdHash: string;
  dateOfBirth: string;
  primaryAddress: string;
  declaredAnnualIncome: number;
  declaredHouseholdSize: number;
  serviceType: ServiceType;
  district: string;
  status: ApplicationStatus;
  assignedOfficerId: string;
  assignedOfficerName: string;
  submittedAt: string;
  updatedAt: string;
  groundTruth?: {
    category: GroundTruthCategory;
    expectedDiscrepancyTypes: DiscrepancyType[];
    scenarioTag?: AdversarialScenarioTag;
    notes: string;
  };
}

export interface VerificationRule {
  id: string;
  code: string;
  name: string;
  serviceTypes: ServiceType[];
  discrepancyType: DiscrepancyType;
  severity: Severity;
  enabled: boolean;
  threshold: number;
  maxAgeDays?: number;
  requiredDocuments?: DocumentType[];
  description: string;
  legalReference: string;
  updatedAt: string;
  updatedBy: string;
}

export interface AuditLog {
  id: string;
  timestamp: string;
  actorId: string;
  actorName: string;
  actorRole: Role | 'system';
  action:
    | 'APPLICATION_CREATED'
    | 'APPLICATION_STATUS_UPDATED'
    | 'DOCUMENT_UPLOADED'
    | 'DOCUMENT_EXTRACTED'
    | 'VERIFICATION_EXECUTED'
    | 'DISCREPANCY_DETECTED'
    | 'DISCREPANCY_REVIEWED'
    | 'RULE_CREATED'
    | 'RULE_UPDATED'
    | 'SOURCE_AUTHORITY_UPDATED'
    | 'VERIFICATION_REPORT_GENERATED'
    | 'SETTINGS_UPDATED'
    | 'USER_ROLE_UPDATED'
    | 'OFFICER_SIGNED_IN'
    | 'MULTI_APP_COMPARISON_VIEWED'
    | 'MULTI_APP_FINDING_REVIEWED';
  entityType:
    | 'application'
    | 'document'
    | 'discrepancy'
    | 'rule'
    | 'user'
    | 'system'
    | 'multi_app_finding'
    | 'source_authority'
    | 'verification_report';
  entityId: string;
  applicationId?: string;
  caseNumber?: string;
  details: string;
  metadata?: Record<string, string | number | boolean>;
}

export interface AppSettings {
  agencyName: string;
  jurisdiction: string;
  ocrEngine: 'Structured Text + PDF Parser' | 'Deterministic Field Extractor' | 'Hybrid Vision + Deterministic';
  nameSimilarityThreshold: number;
  addressSimilarityThreshold: number;
  incomeVarianceTolerancePct: number;
  recordStalenessDays: number;
  enableLlmExplanations: boolean;
  requireDualSignoffCritical: boolean;
  retentionDays: number;
}

export type VerificationState = 'confirmed' | 'declared' | 'possible' | 'unresolved';

export interface GraphEvidenceRef {
  documentId: string;
  documentName: string;
  documentType: DocumentType;
  issuedDate: string;
  pageNumber: number;
  value: string;
  relationshipRole?: string;
  snippet?: string;
}

export type AssociationBasis =
  | 'documentary_kinship'
  | 'residential_association'
  | 'verified_identity_link';

export interface AssociatedApplicationRef {
  applicationId: string;
  caseNumber: string;
  applicantName: string;
  serviceType: ServiceType;
  status: ApplicationStatus;
  declaredHouseholdSize: number;
  declaredAnnualIncome?: number;
  submittedAt?: string;
  relationshipContext: string;
  associationBasis?: AssociationBasis;
  verificationState: VerificationState;
  sharedAddress?: string;
  overlappingMember?: string;
  supportingDocNames?: string[];
}

export interface TemporalHouseholdEvent {
  id: string;
  date: string;
  category: 'address' | 'household_size' | 'family_member' | 'name_change';
  classification: 'baseline' | 'legitimate_change' | 'inconsistency' | 'current';
  title: string;
  summary: string;
  documentId?: string;
  documentName: string;
  documentType?: DocumentType;
  pageNumber: number;
  discrepancyId?: string;
}

export interface GraphNodeData {
  id: string;
  kind:
    | 'applicant'
    | 'document'
    | 'fact'
    | 'family'
    | 'address'
    | 'conflict'
    | 'duplicate_candidate'
    | 'cross_application';
  label: string;
  sublabel: string;
  severity?: Severity;
  status?: string;
  verificationState?: VerificationState;
  isSharedAddress?: boolean;
  relationshipEvidence?: string;
  evidenceRefs?: GraphEvidenceRef[];
  associatedApplications?: AssociatedApplicationRef[];
  temporalHistory?: TemporalHouseholdEvent[];
  metadata: Record<string, string | number | boolean | undefined>;
}

export interface GraphEdgeData {
  id: string;
  source: string;
  target: string;
  relation:
    | 'SUBMITTED'
    | 'CONTAINS_FACT'
    | 'RESIDES_AT'
    | 'SHARED_ADDRESS'
    | 'RESIDENTIAL_ASSOCIATION'
    | 'DOCUMENTARY_KINSHIP'
    | 'FAMILY_MEMBER'
    | 'CROSS_APP_HOUSEHOLD'
    | 'CONFLICTS_WITH'
    | 'POSSIBLE_DUPLICATE'
    | 'SUPPORTED_BY';
  label: string;
  isConflict?: boolean;
  verificationState?: VerificationState;
  associationBasis?: AssociationBasis;
  discrepancyId?: string;
}

export interface CaseGraph {
  applicationId: string;
  caseNumber: string;
  nodes: GraphNodeData[];
  edges: GraphEdgeData[];
  householdTimeline?: TemporalHouseholdEvent[];
  crossApplications?: AssociatedApplicationRef[];
}

export interface EvaluationMetrics {
  totalCasesEvaluated: number;
  plantedContradictionCases: number;
  legitimateChangeCases: number;
  cleanCases: number;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  trueNegatives: number;
  precision: number;
  recall: number;
  f1Score: number;
  falsePositiveRate: number;
  byDiscrepancyType: Array<{
    type: DiscrepancyType;
    expected: number;
    detected: number;
    tp: number;
    fp: number;
    fn: number;
    tn: number;
    precision: number;
    recall: number;
    f1Score: number;
    falsePositiveRate: number;
  }>;
  byScenario?: Array<{
    scenarioTag: AdversarialScenarioTag;
    label: string;
    totalCases: number;
    tp: number;
    fp: number;
    fn: number;
    tn: number;
    precision: number;
    recall: number;
    f1Score: number;
    falsePositiveRate: number;
  }>;
}

export interface SourceAuthorityEntry {
  documentType: DocumentType;
  tier: SourceAuthorityTier;
  rank: number; // 1 = highest authority
  validityDays: number;
  amendable: boolean;
  authorityBasis: string;
}

export interface ServiceSourceAuthorityPolicy {
  serviceType: ServiceType;
  label: string;
  entries: SourceAuthorityEntry[];
  updatedAt: string;
  updatedBy: string;
}

export interface TemporalSourceRecordEvaluation {
  documentId: string;
  documentName: string;
  documentType: DocumentType;
  issuingAuthority: string;
  issuedDate: string;
  expiryDate?: string;
  authorityTier: SourceAuthorityTier;
  authorityRank: number;
  isExpired: boolean;
  isAmendment: boolean;
  validityState: 'active' | 'expired' | 'superseded_by_amendment' | 'unverified_low_confidence';
  rawValue: string;
  normalizedValue: string;
  pageNumber: number;
  rationale: string;
}

export interface TemporalSourceAssessment {
  fieldName: string;
  selectedDocumentId: string | null;
  selectedDocumentName: string | null;
  selectedAuthorityTier: SourceAuthorityTier | null;
  selectedValue: string | null;
  newestDocumentId: string | null;
  newestDocumentName: string | null;
  newestIsNotAuthoritative: boolean;
  hasConflictingAuthoritativeSources: boolean;
  requiresHumanAdjudication: boolean;
  selectionSummary: string;
  evaluatedRecords: TemporalSourceRecordEvaluation[];
}

export interface IdentityResolutionScreeningItem {
  comparedApplicationId: string;
  comparedCaseNumber: string;
  comparedApplicantName: string;
  nameSimilarity: number;
  addressSimilarity: number;
  sameDob: boolean;
  sameNationalId: boolean;
  isOcrNoiseMatch: boolean;
  score: number;
  disposition:
    | 'distinct'
    | 'insufficient_evidence_do_not_merge'
    | 'possible_duplicate_review_required';
  safeguardReason: string;
}

export interface StructuredVerificationReport {
  reportId: string;
  generatedAt: string;
  generatedBy: {
    id: string;
    name: string;
    role: Role;
    badgeId: string;
  };
  humanOversightNotice: string;
  application: {
    id: string;
    caseNumber: string;
    applicantName: string;
    nationalIdMasked: string;
    dateOfBirth: string;
    primaryAddress: string;
    serviceType: ServiceType;
    serviceLabel: string;
    district: string;
    status: ApplicationStatus;
    submittedAt: string;
    declaredAnnualIncome: number;
    declaredHouseholdSize: number;
  };
  sourceAuthorityPolicy: ServiceSourceAuthorityPolicy;
  documentInventory: Array<{
    id: string;
    fileName: string;
    documentType: DocumentType;
    authorityTier: SourceAuthorityTier;
    authorityRank: number;
    issuingAuthority: string;
    issuedDate: string;
    expiryDate?: string;
    classificationConfidence: number;
    pageCount: number;
  }>;
  temporalSourceAssessments: TemporalSourceAssessment[];
  discrepancies: Discrepancy[];
  multiApplicationFindings: MultiAppFinding[];
  identityResolutionSafeguards: IdentityResolutionScreeningItem[];
  recommendedOfficerActions: string[];
  auditHistory: AuditLog[];
}

export type StatutoryPurpose =
  | 'cross_scheme_eligibility_reconciliation'
  | 'duplicate_subsidy_screening'
  | 'household_dependency_verification'
  | 'periodic_statutory_audit';

export type MultiAppFindingType =
  | 'duplicate_application_claim'
  | 'cross_service_income_conflict'
  | 'cross_service_household_conflict'
  | 'cross_service_dependents_conflict'
  | 'shared_residence_unverified_kinship'
  | 'legitimate_temporal_household_change'
  | 'corroborated_multi_service_household';

export interface MultiAppEvidenceCitation {
  applicationId: string;
  caseNumber: string;
  applicantName: string;
  serviceType: ServiceType;
  applicationSubmittedAt: string;
  documentId: string;
  documentName: string;
  documentType: DocumentType;
  pageNumber: number;
  issuedDate: string;
  expiryDate?: string;
  validityStatus: 'active' | 'expired' | 'historical_superseded';
  authorityTier?: SourceAuthorityTier;
  fieldName: string;
  rawValue: string;
  normalizedValue: string;
}

export interface MultiAppFinding {
  id: string;
  clusterId: string;
  findingType: MultiAppFindingType;
  associationBasis: AssociationBasis;
  isActionableConflict: boolean;
  severity: Severity;
  status: DiscrepancyStatus;
  confidence: number;
  ruleCode: string;
  ruleName: string;
  legalReference: string;
  applicationIds: string[];
  caseNumbers: string[];
  applicantNames: string[];
  serviceTypes: ServiceType[];
  temporalComparison: {
    earliestApplicationDate: string;
    latestApplicationDate: string;
    applicationDayGap: number;
    earliestRecordDate: string;
    latestRecordDate: string;
    recordDayGap: number;
    overlappingValidityWindow: boolean;
    mostCurrentSourceDocument: string;
    mostCurrentSourceCase: string;
    temporalSummary: string;
  };
  citations: MultiAppEvidenceCitation[];
  explanation: string;
  recommendedAction: string;
  purposeLogged?: StatutoryPurpose;
  resolvedBy?: string;
  resolvedByName?: string;
  resolvedAt?: string;
  resolutionNotes?: string;
  createdAt: string;
}

export interface MultiAppCluster {
  id: string;
  label: string;
  associationBasis: AssociationBasis;
  applicationIds: string[];
  caseNumbers: string[];
  applicantNames: string[];
  serviceTypes: ServiceType[];
  sharedAddresses: string[];
  documentarilySupportedMembers: Array<{
    name: string;
    relationship: string;
    supportingDocuments: string[];
  }>;
  residentialOnlyMembers: string[];
  incomeRange: { min: number; max: number; variancePct: number };
  householdSizeRange: { min: number; max: number };
  findingIds: string[];
  groundTruthScenario?:
    | 'duplicate_applications'
    | 'inconsistent_cross_app_declarations'
    | 'shared_residence_distinct_households'
    | 'legitimate_cross_app_household_change'
    | 'independent_corroborating_sources';
}

export interface MultiAppEvaluationMetrics {
  totalClustersEvaluated: number;
  actionableConflictClusters: number;
  nonConflictClusters: number;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  trueNegatives: number;
  precision: number;
  recall: number;
  f1Score: number;
  falsePositiveRate: number;
  scenarioBreakdown: Array<{
    scenario: string;
    label: string;
    clusters: number;
    expectedConflict: boolean;
    correctlyClassified: number;
  }>;
}

export interface GovGraphDatabase {
  version: number;
  seededAt: string;
  users: UserRecord[];
  applications: ApplicationRecord[];
  documents: DocumentRecord[];
  discrepancies: Discrepancy[];
  multiAppFindings?: MultiAppFinding[];
  sourceAuthorityPolicies?: ServiceSourceAuthorityPolicy[];
  rules: VerificationRule[];
  auditLogs: AuditLog[];
  settings: AppSettings;
}

// Validation schemas for API endpoints
export const createApplicationSchema = z.object({
  applicantName: z.string().trim().min(2).max(120),
  nationalId: z.string().trim().min(4).max(32),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format'),
  primaryAddress: z.string().trim().min(6).max(240),
  declaredAnnualIncome: z.number().finite().min(0).max(50_000_000),
  declaredHouseholdSize: z.number().int().min(1).max(25),
  serviceType: z.enum([
    'ration_card',
    'housing_assistance',
    'social_pension',
    'income_certificate',
    'disability_benefit',
  ]),
  district: z.string().trim().min(2).max(80),
});

export const resolveDiscrepancySchema = z.object({
  action: z.enum([
    'accepted_explanation',
    'clarification_requested',
    'field_verification',
    'resolved',
    'open',
  ]),
  notes: z.string().trim().min(4, 'Officer justification notes are required (min 4 characters)').max(1000),
  purpose: z
    .enum([
      'cross_scheme_eligibility_reconciliation',
      'duplicate_subsidy_screening',
      'household_dependency_verification',
      'periodic_statutory_audit',
    ])
    .optional(),
});

export const updateApplicationStatusSchema = z.object({
  status: z.enum([
    'pending_review',
    'in_review',
    'clarification_requested',
    'field_verification',
    'verified',
    'rejected',
  ]),
  notes: z.string().trim().max(1000).optional(),
});

export const updateRuleSchema = z.object({
  enabled: z.boolean().optional(),
  severity: z.enum(['critical', 'high', 'medium', 'low']).optional(),
  threshold: z.number().finite().min(0).max(10000).optional(),
  maxAgeDays: z.number().int().min(30).max(3650).optional(),
  name: z.string().trim().min(3).max(120).optional(),
  description: z.string().trim().min(5).max(500).optional(),
});

export const createRuleSchema = z.object({
  code: z.string().trim().min(3).max(24),
  name: z.string().trim().min(3).max(120),
  serviceTypes: z
    .array(
      z.enum([
        'ration_card',
        'housing_assistance',
        'social_pension',
        'income_certificate',
        'disability_benefit',
      ])
    )
    .min(1),
  discrepancyType: z.enum([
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
  ]),
  severity: z.enum(['critical', 'high', 'medium', 'low']),
  threshold: z.number().finite().min(0).max(10000),
  maxAgeDays: z.number().int().min(30).max(3650).optional(),
  description: z.string().trim().min(5).max(500),
  legalReference: z.string().trim().min(2).max(120),
});

export const SERVICE_LABELS: Record<ServiceType, string> = {
  ration_card: 'Ration Card & Food Subsidy',
  housing_assistance: 'Public Housing Assistance',
  social_pension: 'Senior Social Pension',
  income_certificate: 'Official Income Certificate',
  disability_benefit: 'Disability Support Grant',
};

export const DOCUMENT_TYPE_LABELS: Record<DocumentType, string> = {
  identity_card: 'National Identity Card',
  income_certificate: 'Income Certificate',
  residence_proof: 'Residence Proof',
  ration_card: 'Household Ration Card',
  application_form: 'Benefit Application Form',
  birth_certificate: 'Birth Certificate',
  tax_return: 'Annual Tax Return',
  utility_bill: 'Municipal Utility Bill',
};

export const DISCREPANCY_TYPE_LABELS: Record<DiscrepancyType, string> = {
  name_variation: 'Name Variation',
  dob_conflict: 'Date-of-Birth Conflict',
  address_inconsistency: 'Address Inconsistency',
  income_mismatch: 'Income Mismatch',
  family_composition_difference: 'Family Composition Difference',
  relationship_inconsistency: 'Relationship Inconsistency',
  outdated_record: 'Outdated Record',
  temporal_change: 'Temporal Change',
  missing_required_info: 'Missing Required Information',
  possible_duplicate: 'Possible Duplicate Record',
};

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  pending_review: 'Pending Review',
  in_review: 'In Review',
  clarification_requested: 'Clarification Requested',
  field_verification: 'Field Verification',
  verified: 'Verified',
  rejected: 'Rejected',
};

export const DISCREPANCY_STATUS_LABELS: Record<DiscrepancyStatus, string> = {
  open: 'Open',
  accepted_explanation: 'Explanation Accepted',
  clarification_requested: 'Clarification Requested',
  field_verification: 'Field Verification',
  resolved: 'Resolved',
};

export const SOURCE_AUTHORITY_TIER_LABELS: Record<SourceAuthorityTier, string> = {
  authoritative: 'Authoritative',
  corroborating: 'Corroborating',
  declared: 'Self-Declared',
  unverified: 'Unverified',
};

