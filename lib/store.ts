import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  ApplicationRecord,
  ApplicationStatus,
  AppSettings,
  AuditLog,
  CaseGraph,
  Discrepancy,
  DiscrepancyStatus,
  DocumentRecord,
  DocumentType,
  EvaluationMetrics,
  GovGraphDatabase,
  MultiAppCluster,
  MultiAppEvaluationMetrics,
  MultiAppFinding,
  Role,
  SERVICE_LABELS,
  ServiceSourceAuthorityPolicy,
  ServiceType,
  SourceAuthorityEntry,
  StatutoryPurpose,
  StructuredVerificationReport,
  UserRecord,
  VerificationRule,
} from './types';
import { generateSyntheticSeedDatabase } from './seed-dataset';
import {
  buildCaseGraph,
  DEFAULT_REFERENCE_DATE,
  evaluateEngineMetrics,
  runDeterministicVerificationForCase,
} from './verification-engine';
import {
  buildCrossApplicationComparisonGraph,
  buildMultiApplicationIntelligence,
} from './multi-application-intelligence';
import {
  createDefaultSourceAuthorityPolicies,
  generateStructuredVerificationReport,
} from './source-authority';
import { maskNationalId, normalizeAddress, normalizeName, normalizeNationalId } from './normalization';
import { StructuredExtractionResult } from './gemini-extractor';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.resolve(DATA_DIR, 'govgraph-store.json');

declare global {
  var _govGraphDbCache: GovGraphDatabase | undefined;
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function persistDatabase(db: GovGraphDatabase): void {
  ensureDataDir();
  const tmpPath = `${DB_PATH}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpPath, DB_PATH);
  global._govGraphDbCache = db;
}

export function getDatabase(): GovGraphDatabase {
  if (global._govGraphDbCache) {
    return global._govGraphDbCache;
  }

  ensureDataDir();
  if (fs.existsSync(DB_PATH)) {
    try {
      const raw = fs.readFileSync(DB_PATH, 'utf8');
      const parsed = JSON.parse(raw) as GovGraphDatabase;
      if (parsed && Array.isArray(parsed.applications) && parsed.applications.length > 0) {
        if (!parsed.sourceAuthorityPolicies || parsed.sourceAuthorityPolicies.length === 0) {
          parsed.sourceAuthorityPolicies = createDefaultSourceAuthorityPolicies();
        }
        global._govGraphDbCache = parsed;
        return parsed;
      }
    } catch (error) {
      console.error('Failed to read persisted GovGraph store, regenerating seed database:', error);
    }
  }

  const seeded = generateSyntheticSeedDatabase();
  persistDatabase(seeded);
  return seeded;
}

export function resetSeedDatabase(): GovGraphDatabase {
  const seeded = generateSyntheticSeedDatabase();
  persistDatabase(seeded);
  return seeded;
}

export function appendAuditLog(
  db: GovGraphDatabase,
  entry: Omit<AuditLog, 'id' | 'timestamp'>
): AuditLog {
  const log: AuditLog = {
    id: `aud-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    timestamp: new Date().toISOString(),
    ...entry,
  };
  db.auditLogs.unshift(log);
  if (db.auditLogs.length > 2000) {
    db.auditLogs = db.auditLogs.slice(0, 2000);
  }
  return log;
}

export function createApplicationInStore(
  input: {
    applicantName: string;
    nationalId: string;
    dateOfBirth: string;
    primaryAddress: string;
    declaredAnnualIncome: number;
    declaredHouseholdSize: number;
    serviceType: ServiceType;
    district: string;
  },
  actor: UserRecord
): ApplicationRecord {
  const db = getDatabase();
  const nextNum = db.applications.length + 1;
  const id = `app-${String(nextNum).padStart(3, '0')}-${crypto.randomBytes(2).toString('hex')}`;
  const caseNumber = `GG-2026-${String(1000 + nextNum)}`;
  const now = new Date().toISOString();

  const nationalIdHash = crypto
    .createHash('sha256')
    .update(`govgraph-nid-v1:${normalizeNationalId(input.nationalId)}`)
    .digest('hex')
    .slice(0, 16);

  const app: ApplicationRecord = {
    id,
    caseNumber,
    applicantName: input.applicantName.trim(),
    normalizedName: normalizeName(input.applicantName),
    nationalIdMasked: maskNationalId(input.nationalId),
    nationalIdHash,
    dateOfBirth: input.dateOfBirth,
    primaryAddress: input.primaryAddress.trim(),
    declaredAnnualIncome: input.declaredAnnualIncome,
    declaredHouseholdSize: input.declaredHouseholdSize,
    serviceType: input.serviceType,
    district: input.district.trim(),
    status: 'pending_review',
    assignedOfficerId: actor.id,
    assignedOfficerName: actor.name,
    submittedAt: now,
    updatedAt: now,
  };

  db.applications.unshift(app);

  // Record the submitted application declaration as a citable application_form document
  // so subsequent uploaded evidence is immediately cross-verified against declared values.
  const issuedDate = now.slice(0, 10);
  const formDocId = `doc-${app.id}-application-form`;
  const formFileName = `${app.caseNumber}_Application_Form.txt`;
  const formContent = [
    `SERVICE APPLICATION FORM — ${SERVICE_LABELS[app.serviceType].toUpperCase()}`,
    `Case Reference: ${app.caseNumber}`,
    `Full Name: ${app.applicantName}`,
    `Date of Birth: ${app.dateOfBirth}`,
    `Residential Address: ${app.primaryAddress}`,
    `Declared Annual Income: ₹${app.declaredAnnualIncome.toLocaleString('en-IN')}`,
    `Declared Household Size: ${app.declaredHouseholdSize}`,
    `District: ${app.district}`,
    `Issued Date: ${issuedDate}`,
    `Issuing Authority: Civic Intake Portal (Applicant Self-Declaration)`,
  ].join('\n');

  const initialFormDoc: DocumentRecord = {
    id: formDocId,
    applicationId: app.id,
    fileName: formFileName,
    mimeType: 'text/plain',
    fileSize: Buffer.byteLength(formContent, 'utf8'),
    documentType: 'application_form',
    classificationConfidence: 1,
    processingStatus: 'verified',
    pageCount: 1,
    issuedDate,
    issuingAuthority: 'Civic Intake Portal (Applicant Self-Declaration)',
    rawText: formContent,
    pages: [{ pageNumber: 1, content: formContent }],
    facts: [
      {
        id: `fact-${formDocId}-full_name-0`,
        documentId: formDocId,
        applicationId: app.id,
        fieldName: 'full_name',
        rawValue: app.applicantName,
        normalizedValue: app.normalizedName,
        pageNumber: 1,
        confidence: 1,
        extractionMethod: 'deterministic_parser',
        boundingSnippet: `Full Name: ${app.applicantName}`,
        issuedDate,
      },
      {
        id: `fact-${formDocId}-date_of_birth-1`,
        documentId: formDocId,
        applicationId: app.id,
        fieldName: 'date_of_birth',
        rawValue: app.dateOfBirth,
        normalizedValue: app.dateOfBirth,
        pageNumber: 1,
        confidence: 1,
        extractionMethod: 'deterministic_parser',
        boundingSnippet: `Date of Birth: ${app.dateOfBirth}`,
        issuedDate,
      },
      {
        id: `fact-${formDocId}-address-2`,
        documentId: formDocId,
        applicationId: app.id,
        fieldName: 'address',
        rawValue: app.primaryAddress,
        normalizedValue: normalizeAddress(app.primaryAddress),
        pageNumber: 1,
        confidence: 1,
        extractionMethod: 'deterministic_parser',
        boundingSnippet: `Residential Address: ${app.primaryAddress}`,
        issuedDate,
      },
      {
        id: `fact-${formDocId}-annual_income-3`,
        documentId: formDocId,
        applicationId: app.id,
        fieldName: 'annual_income',
        rawValue: `₹${app.declaredAnnualIncome.toLocaleString('en-IN')}`,
        normalizedValue: String(app.declaredAnnualIncome),
        pageNumber: 1,
        confidence: 1,
        extractionMethod: 'deterministic_parser',
        boundingSnippet: `Declared Annual Income: ₹${app.declaredAnnualIncome.toLocaleString('en-IN')}`,
        issuedDate,
      },
      {
        id: `fact-${formDocId}-household_size-4`,
        documentId: formDocId,
        applicationId: app.id,
        fieldName: 'household_size',
        rawValue: `${app.declaredHouseholdSize} members`,
        normalizedValue: String(app.declaredHouseholdSize),
        pageNumber: 1,
        confidence: 1,
        extractionMethod: 'deterministic_parser',
        boundingSnippet: `Declared Household Size: ${app.declaredHouseholdSize}`,
        issuedDate,
      },
    ],
    familyMembers: [],
    uploadedBy: actor.name,
    uploadedAt: now,
    ocrEngine: 'Deterministic Structured Text Parser',
  };

  db.documents.unshift(initialFormDoc);

  // Run initial deterministic verification (flags missing statutory documents / possible duplicates)
  const findings = runDeterministicVerificationForCase(
    app,
    [initialFormDoc],
    db.applications,
    db.rules,
    db.settings,
    DEFAULT_REFERENCE_DATE,
    [],
    db.sourceAuthorityPolicies
  );
  db.discrepancies.unshift(...findings);

  appendAuditLog(db, {
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    action: 'APPLICATION_CREATED',
    entityType: 'application',
    entityId: app.id,
    applicationId: app.id,
    caseNumber: app.caseNumber,
    details: `Created verification case ${app.caseNumber} for ${app.applicantName} (${app.serviceType.replace(/_/g, ' ')}).`,
    metadata: { initialFindings: findings.length },
  });

  persistDatabase(db);
  return app;
}

export function addDocumentAndVerify(
  applicationId: string,
  fileMeta: { fileName: string; mimeType: string; fileSize: number },
  extracted: StructuredExtractionResult,
  actor: UserRecord
): { document: DocumentRecord; discrepancies: Discrepancy[] } {
  const db = getDatabase();
  const app = db.applications.find((a) => a.id === applicationId);
  if (!app) {
    throw new Error('Application not found');
  }

  const docId = `doc-${applicationId}-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  const now = new Date().toISOString();

  const doc: DocumentRecord = {
    id: docId,
    applicationId,
    fileName: fileMeta.fileName,
    mimeType: fileMeta.mimeType,
    fileSize: fileMeta.fileSize,
    documentType: extracted.documentType,
    classificationConfidence: extracted.classificationConfidence,
    processingStatus: 'verified',
    pageCount: extracted.pages.length,
    issuedDate: extracted.issuedDate,
    expiryDate: extracted.expiryDate,
    issuingAuthority: extracted.issuingAuthority,
    rawText: extracted.rawText,
    pages: extracted.pages,
    facts: extracted.facts.map((f, idx) => ({
      ...f,
      id: `fact-${docId}-${f.fieldName}-${idx}`,
      documentId: docId,
      applicationId,
    })),
    familyMembers: extracted.familyMembers,
    uploadedBy: actor.name,
    uploadedAt: now,
    ocrEngine: extracted.extractionEngine,
  };

  db.documents.unshift(doc);

  appendAuditLog(db, {
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    action: 'DOCUMENT_UPLOADED',
    entityType: 'document',
    entityId: doc.id,
    applicationId: app.id,
    caseNumber: app.caseNumber,
    details: `Uploaded and extracted ${doc.fileName} (${doc.documentType.replace(/_/g, ' ')}) with ${doc.facts.length} structured facts.`,
    metadata: {
      factsExtracted: doc.facts.length,
      pages: doc.pageCount,
    },
  });

  const updatedFindings = reverifyApplicationInDb(db, app, actor);
  persistDatabase(db);
  return { document: doc, discrepancies: updatedFindings };
}

export function reverifyApplication(applicationId: string, actor: UserRecord): Discrepancy[] {
  const db = getDatabase();
  const app = db.applications.find((a) => a.id === applicationId);
  if (!app) throw new Error('Application not found');
  const updated = reverifyApplicationInDb(db, app, actor);
  persistDatabase(db);
  return updated;
}

function reverifyApplicationInDb(
  db: GovGraphDatabase,
  app: ApplicationRecord,
  actor: UserRecord
): Discrepancy[] {
  const caseDocs = db.documents.filter((d) => d.applicationId === app.id);
  const existingForApp = db.discrepancies.filter((d) => d.applicationId === app.id);

  const recomputed = runDeterministicVerificationForCase(
    app,
    caseDocs,
    db.applications,
    db.rules,
    db.settings,
    DEFAULT_REFERENCE_DATE,
    existingForApp,
    db.sourceAuthorityPolicies
  );

  db.discrepancies = [
    ...recomputed,
    ...db.discrepancies.filter((d) => d.applicationId !== app.id),
  ];

  app.updatedAt = new Date().toISOString();

  const multiAppIntel = buildMultiApplicationIntelligence(
    db.applications,
    db.documents,
    db.multiAppFindings || [],
    DEFAULT_REFERENCE_DATE
  );
  db.multiAppFindings = multiAppIntel.findings;

  appendAuditLog(db, {
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    action: 'VERIFICATION_EXECUTED',
    entityType: 'application',
    entityId: app.id,
    applicationId: app.id,
    caseNumber: app.caseNumber,
    details: `Ran deterministic cross-document consistency rules across ${caseDocs.length} documents (${recomputed.length} active findings).`,
    metadata: { findingsCount: recomputed.length },
  });

  return recomputed;
}

export function reviewDiscrepancyInStore(
  discrepancyId: string,
  action: DiscrepancyStatus,
  notes: string,
  actor: UserRecord
): Discrepancy {
  const db = getDatabase();
  const disc = db.discrepancies.find((d) => d.id === discrepancyId);
  if (!disc) throw new Error('Discrepancy not found');

  const now = new Date().toISOString();
  disc.status = action;
  disc.resolvedBy = actor.id;
  disc.resolvedByName = actor.name;
  disc.resolvedAt = now;
  disc.resolutionNotes = notes.trim();

  const app = db.applications.find((a) => a.id === disc.applicationId);
  if (app) {
    app.updatedAt = now;
    if (action === 'clarification_requested') {
      app.status = 'clarification_requested';
    } else if (action === 'field_verification') {
      app.status = 'field_verification';
    } else if (action === 'resolved' || action === 'accepted_explanation') {
      const remainingOpen = db.discrepancies.filter(
        (d) =>
          d.applicationId === app.id &&
          d.status !== 'resolved' &&
          d.status !== 'accepted_explanation'
      );
      if (remainingOpen.length === 0) {
        app.status = 'in_review';
      }
    }
  }

  appendAuditLog(db, {
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    action: 'DISCREPANCY_REVIEWED',
    entityType: 'discrepancy',
    entityId: disc.id,
    applicationId: disc.applicationId,
    caseNumber: disc.caseNumber,
    details: `Marked finding ${disc.ruleCode} (${disc.type.replace(/_/g, ' ')}) as ${action.replace(/_/g, ' ')}: "${notes.trim()}"`,
    metadata: { action, severity: disc.severity },
  });

  persistDatabase(db);
  return disc;
}

export function updateApplicationStatusInStore(
  applicationId: string,
  status: ApplicationStatus,
  notes: string | undefined,
  actor: UserRecord
): ApplicationRecord {
  const db = getDatabase();
  const app = db.applications.find((a) => a.id === applicationId);
  if (!app) throw new Error('Application not found');

  const prevStatus = app.status;
  app.status = status;
  app.updatedAt = new Date().toISOString();

  appendAuditLog(db, {
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    action: 'APPLICATION_STATUS_UPDATED',
    entityType: 'application',
    entityId: app.id,
    applicationId: app.id,
    caseNumber: app.caseNumber,
    details: `Case ${app.caseNumber} transitioned from ${prevStatus.replace(/_/g, ' ')} to ${status.replace(/_/g, ' ')}${notes ? ` — ${notes}` : ''}.`,
    metadata: { previousStatus: prevStatus, newStatus: status },
  });

  persistDatabase(db);
  return app;
}

export function updateRuleInStore(
  ruleId: string,
  patch: Partial<
    Pick<VerificationRule, 'enabled' | 'severity' | 'threshold' | 'maxAgeDays' | 'name' | 'description'>
  >,
  actor: UserRecord
): VerificationRule {
  const db = getDatabase();
  const rule = db.rules.find((r) => r.id === ruleId);
  if (!rule) throw new Error('Rule not found');

  if (patch.enabled !== undefined) rule.enabled = patch.enabled;
  if (patch.severity !== undefined) rule.severity = patch.severity;
  if (patch.threshold !== undefined) rule.threshold = patch.threshold;
  if (patch.maxAgeDays !== undefined) rule.maxAgeDays = patch.maxAgeDays;
  if (patch.name !== undefined) rule.name = patch.name;
  if (patch.description !== undefined) rule.description = patch.description;
  rule.updatedAt = new Date().toISOString();
  rule.updatedBy = actor.name;

  // Re-evaluate all cases deterministically when rules change
  const updatedAll: Discrepancy[] = [];
  for (const app of db.applications) {
    const caseDocs = db.documents.filter((d) => d.applicationId === app.id);
    const prevDiscs = db.discrepancies.filter((d) => d.applicationId === app.id);
    const findings = runDeterministicVerificationForCase(
      app,
      caseDocs,
      db.applications,
      db.rules,
      db.settings,
      DEFAULT_REFERENCE_DATE,
      prevDiscs,
      db.sourceAuthorityPolicies
    );
    updatedAll.push(...findings);
  }
  db.discrepancies = updatedAll;

  appendAuditLog(db, {
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    action: 'RULE_UPDATED',
    entityType: 'rule',
    entityId: rule.id,
    details: `Updated rule ${rule.code} (${rule.name}) — enabled=${rule.enabled}, severity=${rule.severity}, threshold=${rule.threshold}.`,
  });

  persistDatabase(db);
  return rule;
}

export function createRuleInStore(
  input: Omit<VerificationRule, 'id' | 'enabled' | 'updatedAt' | 'updatedBy'>,
  actor: UserRecord
): VerificationRule {
  const db = getDatabase();
  const rule: VerificationRule = {
    ...input,
    id: `rule-custom-${Date.now().toString(36)}`,
    enabled: true,
    updatedAt: new Date().toISOString(),
    updatedBy: actor.name,
  };
  db.rules.push(rule);

  appendAuditLog(db, {
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    action: 'RULE_CREATED',
    entityType: 'rule',
    entityId: rule.id,
    details: `Created custom verification rule ${rule.code}: ${rule.name} (${rule.discrepancyType}).`,
  });

  persistDatabase(db);
  return rule;
}

export function updateSettingsInStore(
  patch: Partial<AppSettings>,
  actor: UserRecord
): AppSettings {
  const db = getDatabase();
  db.settings = { ...db.settings, ...patch };

  appendAuditLog(db, {
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    action: 'SETTINGS_UPDATED',
    entityType: 'system',
    entityId: 'app-settings',
    details: `Updated GovGraph verification configuration (${Object.keys(patch).join(', ')}).`,
  });

  persistDatabase(db);
  return db.settings;
}

export function updateUserRoleInStore(
  userId: string,
  role: Role,
  active: boolean | undefined,
  actor: UserRecord
): UserRecord {
  const db = getDatabase();
  const user = db.users.find((u) => u.id === userId);
  if (!user) throw new Error('User not found');

  user.role = role;
  if (active !== undefined) user.active = active;

  appendAuditLog(db, {
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    action: 'USER_ROLE_UPDATED',
    entityType: 'user',
    entityId: user.id,
    details: `Updated officer ${user.name} (${user.badgeId}) role to ${role}${active !== undefined ? `, active=${active}` : ''}.`,
  });

  persistDatabase(db);
  return user;
}

export function saveDiscrepancyAiSummary(
  discrepancyId: string,
  aiSummary: string
): Discrepancy | null {
  const db = getDatabase();
  const disc = db.discrepancies.find((d) => d.id === discrepancyId);
  if (!disc) return null;
  disc.aiSummary = aiSummary;
  persistDatabase(db);
  return disc;
}

export function getCaseGraphFromStore(applicationId: string): CaseGraph | null {
  const db = getDatabase();
  const app = db.applications.find((a) => a.id === applicationId);
  if (!app) return null;
  const docs = db.documents.filter((d) => d.applicationId === app.id);
  const discs = db.discrepancies.filter((d) => d.applicationId === app.id);
  return buildCaseGraph(app, docs, discs, db.applications, db.documents);
}

export function getEvaluationMetricsFromStore(): EvaluationMetrics {
  const db = getDatabase();
  return evaluateEngineMetrics(db.applications, db.discrepancies);
}

export function getMultiApplicationIntelligenceFromStore(options?: {
  purpose?: StatutoryPurpose;
  actor?: UserRecord;
  logView?: boolean;
  compareAppA?: string;
  compareAppB?: string;
}): {
  clusters: MultiAppCluster[];
  findings: MultiAppFinding[];
  metrics: MultiAppEvaluationMetrics;
  comparisonGraph: CaseGraph | null;
} {
  const db = getDatabase();
  const intel = buildMultiApplicationIntelligence(
    db.applications,
    db.documents,
    db.multiAppFindings || [],
    DEFAULT_REFERENCE_DATE
  );

  let dirty = false;
  if (!db.multiAppFindings || db.multiAppFindings.length !== intel.findings.length) {
    db.multiAppFindings = intel.findings;
    dirty = true;
  }

  let comparisonGraph: CaseGraph | null = null;
  if (options?.compareAppA && options?.compareAppB) {
    comparisonGraph = buildCrossApplicationComparisonGraph(
      options.compareAppA,
      options.compareAppB,
      db.applications,
      db.documents,
      intel.findings,
      db.discrepancies
    );
  }

  if (options?.logView && options.actor && options.purpose) {
    appendAuditLog(db, {
      actorId: options.actor.id,
      actorName: options.actor.name,
      actorRole: options.actor.role,
      action: 'MULTI_APP_COMPARISON_VIEWED',
      entityType: 'multi_app_finding',
      entityId:
        options.compareAppA && options.compareAppB
          ? `${options.compareAppA}-vs-${options.compareAppB}`
          : 'multi-app-registry',
      details: `Accessed Multi-Application Intelligence comparison under statutory purpose "${options.purpose.replace(/_/g, ' ')}"${
        options.compareAppA && options.compareAppB
          ? ` for cases ${options.compareAppA} ↔ ${options.compareAppB}`
          : ''
      }.`,
      metadata: {
        purpose: options.purpose,
        compareAppA: options.compareAppA || '',
        compareAppB: options.compareAppB || '',
      },
    });
    dirty = true;
  }

  if (dirty) {
    persistDatabase(db);
  }

  return {
    clusters: intel.clusters,
    findings: intel.findings,
    metrics: intel.metrics,
    comparisonGraph,
  };
}

export function reviewMultiAppFindingInStore(
  findingId: string,
  action: DiscrepancyStatus,
  notes: string,
  purpose: StatutoryPurpose,
  actor: UserRecord
): MultiAppFinding {
  const db = getDatabase();
  const intel = buildMultiApplicationIntelligence(
    db.applications,
    db.documents,
    db.multiAppFindings || [],
    DEFAULT_REFERENCE_DATE
  );
  db.multiAppFindings = intel.findings;

  const finding = db.multiAppFindings.find((f) => f.id === findingId);
  if (!finding) {
    throw new Error('Multi-application finding not found');
  }

  const now = new Date().toISOString();
  finding.status = action;
  finding.purposeLogged = purpose;
  finding.resolvedBy = actor.id;
  finding.resolvedByName = actor.name;
  finding.resolvedAt = now;
  finding.resolutionNotes = notes.trim();

  appendAuditLog(db, {
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    action: 'MULTI_APP_FINDING_REVIEWED',
    entityType: 'multi_app_finding',
    entityId: finding.id,
    applicationId: finding.applicationIds[0],
    caseNumber: finding.caseNumbers.join(' ↔ '),
    details: `Adjudicated Multi-Application finding ${finding.ruleCode} (${finding.caseNumbers.join(' ↔ ')}) as "${action.replace(/_/g, ' ')}" under purpose "${purpose.replace(/_/g, ' ')}": "${notes.trim()}"`,
    metadata: {
      action,
      purpose,
      associationBasis: finding.associationBasis,
      severity: finding.severity,
    },
  });

  persistDatabase(db);
  return finding;
}

export function getSourceAuthorityPoliciesFromStore(): ServiceSourceAuthorityPolicy[] {
  const db = getDatabase();
  if (!db.sourceAuthorityPolicies || db.sourceAuthorityPolicies.length === 0) {
    db.sourceAuthorityPolicies = createDefaultSourceAuthorityPolicies();
    persistDatabase(db);
  }
  return db.sourceAuthorityPolicies;
}

export function updateSourceAuthorityPolicyInStore(
  serviceType: ServiceType,
  entries: SourceAuthorityEntry[],
  actor: UserRecord
): ServiceSourceAuthorityPolicy[] {
  const db = getDatabase();
  if (!db.sourceAuthorityPolicies || db.sourceAuthorityPolicies.length === 0) {
    db.sourceAuthorityPolicies = createDefaultSourceAuthorityPolicies();
  }

  const now = new Date().toISOString();
  const normalizedEntries = [...entries].sort((a, b) => a.rank - b.rank);
  const existingIdx = db.sourceAuthorityPolicies.findIndex((p) => p.serviceType === serviceType);

  const updatedPolicy: ServiceSourceAuthorityPolicy = {
    serviceType,
    label: SERVICE_LABELS[serviceType],
    entries: normalizedEntries,
    updatedAt: now,
    updatedBy: actor.name,
  };

  if (existingIdx >= 0) {
    db.sourceAuthorityPolicies[existingIdx] = updatedPolicy;
  } else {
    db.sourceAuthorityPolicies.push(updatedPolicy);
  }

  // Re-evaluate all cases deterministically under the updated source-authority hierarchy
  const updatedAll: Discrepancy[] = [];
  for (const app of db.applications) {
    const caseDocs = db.documents.filter((d) => d.applicationId === app.id);
    const prevDiscs = db.discrepancies.filter((d) => d.applicationId === app.id);
    const findings = runDeterministicVerificationForCase(
      app,
      caseDocs,
      db.applications,
      db.rules,
      db.settings,
      DEFAULT_REFERENCE_DATE,
      prevDiscs,
      db.sourceAuthorityPolicies
    );
    updatedAll.push(...findings);
  }
  db.discrepancies = updatedAll;

  appendAuditLog(db, {
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    action: 'SOURCE_AUTHORITY_UPDATED',
    entityType: 'source_authority',
    entityId: `policy-${serviceType}`,
    details: `Updated source-authority hierarchy for ${serviceType.replace(/_/g, ' ')} (${normalizedEntries
      .slice(0, 3)
      .map((e) => `#${e.rank} ${e.documentType}:${e.tier}`)
      .join(', ')}) and re-evaluated all dossiers.`,
    metadata: { serviceType, entriesCount: normalizedEntries.length },
  });

  persistDatabase(db);
  return db.sourceAuthorityPolicies;
}

export function generateCaseVerificationReportFromStore(
  applicationId: string,
  actor: UserRecord
): StructuredVerificationReport | null {
  const db = getDatabase();
  const app = db.applications.find((a) => a.id === applicationId);
  if (!app) return null;

  const caseDocs = db.documents.filter((d) => d.applicationId === app.id);
  const caseDiscs = db.discrepancies.filter((d) => d.applicationId === app.id);
  const intel = buildMultiApplicationIntelligence(
    db.applications,
    db.documents,
    db.multiAppFindings || [],
    DEFAULT_REFERENCE_DATE
  );
  const relatedMultiApp = intel.findings.filter((f) => f.applicationIds.includes(app.id));

  const report = generateStructuredVerificationReport({
    application: app,
    caseDocuments: caseDocs,
    discrepancies: caseDiscs,
    multiAppFindings: relatedMultiApp,
    allApplications: db.applications,
    policies: getSourceAuthorityPoliciesFromStore(),
    auditLogs: db.auditLogs,
    actor,
    referenceDate: DEFAULT_REFERENCE_DATE,
  });

  appendAuditLog(db, {
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    action: 'VERIFICATION_REPORT_GENERATED',
    entityType: 'verification_report',
    entityId: report.reportId,
    applicationId: app.id,
    caseNumber: app.caseNumber,
    details: `Generated structured explainable verification report ${report.reportId} for ${app.caseNumber} (${caseDiscs.length} dossier findings, ${relatedMultiApp.length} cross-application findings).`,
    metadata: {
      reportId: report.reportId,
      discrepanciesCount: caseDiscs.length,
      multiAppFindingsCount: relatedMultiApp.length,
    },
  });

  persistDatabase(db);
  return report;
}
