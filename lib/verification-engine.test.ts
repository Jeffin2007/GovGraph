import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareAddresses,
  compareNames,
  evaluateEntityMatch,
  normalizeAddress,
  normalizeDate,
  normalizeIncome,
  normalizeName,
  tokenSortRatio,
} from './normalization';
import { generateSyntheticSeedDatabase } from './seed-dataset';
import {
  buildCaseGraph,
  evaluateEngineMetrics,
} from './verification-engine';
import { deterministicExtractFromText } from './gemini-extractor';

test('normalizes names, dates, addresses, and incomes deterministically', () => {
  assert.equal(normalizeName('Shri. Aarav   Kulkarni'), 'aarav kulkarni');
  assert.equal(normalizeDate('14/08/1984'), '1984-08-14');
  assert.equal(normalizeDate('14 Aug 1984'), '1984-08-14');
  assert.equal(normalizeDate('1984-08-14'), '1984-08-14');
  assert.equal(normalizeIncome('$3,500 per month'), 42000);
  assert.equal(normalizeIncome('2.5 Lakhs'), 250000);
  assert.equal(normalizeAddress('H.No. 42, Maple Rd, Apt 3B'), 'house 42 maple road apartment 3b');
});

test('name comparison distinguishes middle-initial expansion from genuine divergence', () => {
  const initialCmp = compareNames('Aarav Kulkarni', 'Aarav K. Kulkarni');
  assert.equal(initialCmp.isInitialOnlyDifference, true);

  const divergentCmp = compareNames('Aarav Kulkarni', 'Aarav Kumontgomery');
  assert.equal(divergentCmp.isInitialOnlyDifference, false);
  assert.ok(divergentCmp.similarity < 0.85);
  assert.ok(tokenSortRatio('Kulkarni Aarav', 'Aarav Kulkarni') === 1);
});

test('address comparison handles abbreviations and detects ward mismatch', () => {
  const same = compareAddresses('42 Maple Rd, Northbridge, 560101', '42 Maple Road, Northbridge, 560101');
  assert.equal(same.similarity, 1);
  assert.equal(same.samePostalCode, true);

  const diff = compareAddresses(
    '42 Maple Road, Northbridge, 560101',
    '912 West Industrial Parkway, Southport, 560899'
  );
  assert.ok(diff.similarity < 0.5);
  assert.equal(diff.samePostalCode, false);
});

test('entity resolution flags duplicate candidates without auto-merging', () => {
  const match = evaluateEntityMatch(
    {
      name: 'Nadia Bhatia',
      dob: '1982-05-14',
      nationalIdHash: 'abc1234567890def',
      address: '42 Maple Road, Northbridge, 560101',
    },
    {
      name: 'Nadia K. Bhatia',
      dob: '1982-05-14',
      nationalIdHash: 'abc1234567890def',
      address: '42 Maple Rd, Northbridge, 560101',
    }
  );
  assert.equal(match.disposition, 'possible_duplicate_review_required');
  assert.equal(match.sameNationalId, true);
  assert.ok(match.score >= 0.95);
});

test('synthetic seed dataset contains >= 50 citizens, covers all 10 discrepancy types, and achieves high precision/recall', () => {
  const db = generateSyntheticSeedDatabase();
  assert.ok(db.applications.length >= 50, `Expected >= 50 citizens, got ${db.applications.length}`);
  assert.ok(db.documents.length >= 200, `Expected >= 200 documents, got ${db.documents.length}`);

  const detectedTypes = new Set(db.discrepancies.map((d) => d.type));
  const requiredTypes = [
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
  ] as const;

  for (const t of requiredTypes) {
    assert.ok(detectedTypes.has(t), `Missing discrepancy type in seeded dataset: ${t}`);
  }

  const metrics = evaluateEngineMetrics(db.applications, db.discrepancies);
  assert.equal(metrics.totalCasesEvaluated, db.applications.length);
  assert.ok(metrics.precision >= 0.95, `Precision too low: ${metrics.precision}`);
  assert.ok(metrics.recall >= 0.95, `Recall too low: ${metrics.recall}`);
  assert.ok(metrics.falsePositiveRate <= 0.05, `FPR too high: ${metrics.falsePositiveRate}`);
});

test('builds complete verification graph connecting applicant, documents, facts, family, addresses, and conflicts', () => {
  const db = generateSyntheticSeedDatabase();
  const appWithConflict = db.applications.find((a) =>
    db.discrepancies.some((d) => d.applicationId === a.id && d.type === 'income_mismatch')
  )!;
  const docs = db.documents.filter((d) => d.applicationId === appWithConflict.id);
  const discs = db.discrepancies.filter((d) => d.applicationId === appWithConflict.id);

  const graph = buildCaseGraph(appWithConflict, docs, discs, db.applications);
  assert.ok(graph.nodes.some((n) => n.kind === 'applicant'));
  assert.ok(graph.nodes.some((n) => n.kind === 'document'));
  assert.ok(graph.nodes.some((n) => n.kind === 'fact'));
  assert.ok(graph.nodes.some((n) => n.kind === 'address'));
  assert.ok(graph.nodes.some((n) => n.kind === 'conflict'));
  assert.ok(graph.edges.some((e) => e.isConflict === true));
});

test('deterministic structured parser extracts fields and family members from raw document text', () => {
  const sample = `
    OFFICIAL SYNTHETIC RECORD — MUNICIPAL REVENUE OFFICE
    Issued Date: 2026-10-12
    Full Name: Priya Deshmukh
    Date of Birth: 14/06/1988
    Residential Address: 48 Cedar Ave, Northbridge Ward, 560104
    --- PAGE 2 ---
    Verified Annual Income: $42,500
    Recorded Household Size: 4 members
    Registered Family Members: Vikram Deshmukh (Spouse), Riya Deshmukh (Dependent Child)
  `;
  const result = deterministicExtractFromText('Income_Certificate_2026.txt', sample);
  assert.equal(result.documentType, 'income_certificate');
  assert.equal(result.pages.length, 2);
  assert.equal(result.facts.find((f) => f.fieldName === 'date_of_birth')?.normalizedValue, '1988-06-14');
  assert.equal(result.facts.find((f) => f.fieldName === 'annual_income')?.normalizedValue, '42500');
  assert.equal(result.familyMembers.length, 2);
});

test('household consistency graph distinguishes verification states, shared addresses, cross-application links, and temporal history', () => {
  const db = generateSyntheticSeedDatabase();

  // 1. Relationship inconsistency case -> affected family node has 'unresolved' verificationState and evidenceRefs
  const relConflictApp = db.applications.find((a) =>
    db.discrepancies.some((d) => d.applicationId === a.id && d.type === 'relationship_inconsistency')
  )!;
  const relGraph = buildCaseGraph(
    relConflictApp,
    db.documents.filter((d) => d.applicationId === relConflictApp.id),
    db.discrepancies.filter((d) => d.applicationId === relConflictApp.id),
    db.applications,
    db.documents
  );
  const unresolvedMember = relGraph.nodes.find(
    (n) => n.kind === 'family' && n.verificationState === 'unresolved'
  );
  const confirmedMember = relGraph.nodes.find(
    (n) => n.kind === 'family' && n.verificationState === 'confirmed'
  );
  assert.ok(unresolvedMember, 'Expected unresolved family member on relationship inconsistency case');
  assert.ok(confirmedMember, 'Expected confirmed family member on unaffected child');
  assert.ok((unresolvedMember!.evidenceRefs?.length ?? 0) >= 2);
  assert.ok(
    relGraph.householdTimeline?.some((ev) => ev.classification === 'inconsistency'),
    'Expected inconsistency entry in temporal household timeline'
  );

  // 2. Co-resident household pair (app-035 and app-036) -> shared address & cross-application links without false fraud
  const coResidentApp = db.applications.find((a) => a.id === 'app-035')!;
  const coGraph = buildCaseGraph(
    coResidentApp,
    db.documents.filter((d) => d.applicationId === coResidentApp.id),
    db.discrepancies.filter((d) => d.applicationId === coResidentApp.id),
    db.applications,
    db.documents
  );
  const sharedAddrNode = coGraph.nodes.find((n) => n.kind === 'address' && n.isSharedAddress);
  assert.ok(sharedAddrNode, 'Expected shared address indicator on co-resident household');
  assert.ok((coGraph.crossApplications?.length ?? 0) >= 1, 'Expected cross-application household link');

  // 3. Legitimate newborn addition case -> declared new member + legitimate_change in temporal history
  const newbornApp = db.applications.find(
    (a) =>
      a.groundTruth?.category === 'legitimate_change' &&
      a.groundTruth.notes.toLowerCase().includes('newborn')
  )!;
  const newbornGraph = buildCaseGraph(
    newbornApp,
    db.documents.filter((d) => d.applicationId === newbornApp.id),
    db.discrepancies.filter((d) => d.applicationId === newbornApp.id),
    db.applications,
    db.documents
  );
  const declaredNewborn = newbornGraph.nodes.find(
    (n) => n.kind === 'family' && n.verificationState === 'declared'
  );
  assert.ok(declaredNewborn, 'Expected single-doc newborn member to have declared state');
  assert.ok(
    newbornGraph.householdTimeline?.some((ev) => ev.classification === 'legitimate_change'),
    'Expected legitimate_change entry in temporal household timeline'
  );
});

test('Multi-Application Intelligence distinguishes residential co-tenancy from documentary kinship, evaluates temporal validity, and achieves >=95% precision/recall', async () => {
  const {
    buildCrossApplicationComparisonGraph,
    buildMultiApplicationIntelligence,
  } = await import('./multi-application-intelligence');

  const db = generateSyntheticSeedDatabase();
  const intel = buildMultiApplicationIntelligence(db.applications, db.documents);

  assert.ok(intel.clusters.length >= 6, `Expected >= 6 multi-app clusters, got ${intel.clusters.length}`);
  assert.equal(intel.metrics.precision, 1);
  assert.equal(intel.metrics.recall, 1);
  assert.equal(intel.metrics.falsePositiveRate, 0);

  // 1. Independent corroborating sources (app-035 & app-036)
  const corroborated = intel.findings.find(
    (f) => f.applicationIds.includes('app-035') && f.applicationIds.includes('app-036')
  );
  assert.ok(corroborated, 'Expected corroborated finding for app-035 <-> app-036');
  assert.equal(corroborated!.associationBasis, 'documentary_kinship');
  assert.equal(corroborated!.isActionableConflict, false);

  // 2. Shared residence only — distinct households (app-037 & app-038)
  const sharedRes = intel.findings.find(
    (f) => f.applicationIds.includes('app-037') && f.applicationIds.includes('app-038')
  );
  assert.ok(sharedRes, 'Expected residential association finding for app-037 <-> app-038');
  assert.equal(sharedRes!.associationBasis, 'residential_association');
  assert.equal(sharedRes!.isActionableConflict, false);

  // 3. Inconsistent cross-application declarations (app-039 & app-040)
  const inconsistent = intel.findings.find(
    (f) => f.applicationIds.includes('app-039') && f.applicationIds.includes('app-040')
  );
  assert.ok(inconsistent, 'Expected cross-service income/household conflict for app-039 <-> app-040');
  assert.equal(inconsistent!.associationBasis, 'documentary_kinship');
  assert.equal(inconsistent!.isActionableConflict, true);
  assert.ok(inconsistent!.citations.length >= 4);

  // 4. Legitimate sequential household progression (app-041 & app-042)
  const temporal = intel.findings.find(
    (f) => f.applicationIds.includes('app-041') && f.applicationIds.includes('app-042')
  );
  assert.ok(temporal, 'Expected legitimate temporal household progression for app-041 <-> app-042');
  assert.equal(temporal!.associationBasis, 'documentary_kinship');
  assert.equal(temporal!.isActionableConflict, false);
  assert.ok(temporal!.temporalComparison.applicationDayGap >= 250);

  // 5. Cross-application comparison graph
  const cmpGraph = buildCrossApplicationComparisonGraph(
    'app-039',
    'app-040',
    db.applications,
    db.documents,
    intel.findings,
    db.discrepancies
  );
  assert.ok(cmpGraph, 'Expected cross-application comparison graph');
  assert.ok(cmpGraph!.nodes.some((n) => n.kind === 'applicant'));
  assert.ok(cmpGraph!.nodes.some((n) => n.kind === 'cross_application'));
  assert.ok(cmpGraph!.edges.some((e) => e.relation === 'DOCUMENTARY_KINSHIP'));
});

test('Source Authority Engine & Temporal Source Reasoning never assume newest document is authoritative and escalate conflicting active authoritative sources', async () => {
  const {
    assessTemporalSourceAuthority,
    createDefaultSourceAuthorityPolicies,
    generateStructuredVerificationReport,
  } = await import('./source-authority');

  const db = generateSyntheticSeedDatabase();
  const policies = db.sourceAuthorityPolicies ?? createDefaultSourceAuthorityPolicies();
  assert.equal(policies.length, 5, 'Expected configurable source-authority policies for all 5 services');

  // 1. Adversarial recency trap (app-058): newer self-declared application_form ($19,000, 2026-11-20) vs older active authoritative income_certificate ($36,000, 2026-09-18)
  const recencyApp = db.applications.find((a) => a.id === 'app-058')!;
  const recencyDocs = db.documents.filter((d) => d.applicationId === recencyApp.id);
  const recencyDisc = db.discrepancies.find(
    (d) => d.applicationId === recencyApp.id && d.type === 'income_mismatch'
  );
  assert.ok(recencyDisc, 'Expected income_mismatch finding on app-058');
  assert.equal(
    recencyDisc!.newestIsNotAuthoritative,
    true,
    'Newer self-declared application form must be flagged as newestIsNotAuthoritative=true'
  );
  const recencyEntries = recencyDocs.flatMap((doc) =>
    doc.facts
      .filter((f) => f.fieldName === 'annual_income')
      .map((f) => ({
        doc,
        rawValue: f.rawValue,
        normalizedValue: f.normalizedValue,
        pageNumber: f.pageNumber,
      }))
  );
  const recencyAssessment = assessTemporalSourceAuthority(
    'annual_income',
    recencyEntries,
    recencyApp.serviceType,
    policies
  );
  assert.equal(recencyAssessment.selectedAuthorityTier, 'authoritative');
  assert.equal(recencyAssessment.newestIsNotAuthoritative, true);
  assert.ok(recencyAssessment.selectedDocumentName?.includes('Income_Certificate'));

  // 2. Conflicting active authoritative sources (app-057): active income_certificate ($24,000) vs active tax_return ($44,500)
  const conflictApp = db.applications.find((a) => a.id === 'app-057')!;
  const conflictDocs = db.documents.filter((d) => d.applicationId === conflictApp.id);
  const conflictDisc = db.discrepancies.find(
    (d) => d.applicationId === conflictApp.id && d.type === 'income_mismatch'
  );
  assert.ok(conflictDisc, 'Expected income_mismatch finding on app-057');
  assert.equal(
    conflictDisc!.hasConflictingAuthoritativeSources,
    true,
    'Two active authoritative sources reporting divergent incomes must set hasConflictingAuthoritativeSources=true'
  );
  const conflictEntries = conflictDocs.flatMap((doc) =>
    doc.facts
      .filter((f) => f.fieldName === 'annual_income')
      .map((f) => ({
        doc,
        rawValue: f.rawValue,
        normalizedValue: f.normalizedValue,
        pageNumber: f.pageNumber,
      }))
  );
  const conflictAssessment = assessTemporalSourceAuthority(
    'annual_income',
    conflictEntries,
    conflictApp.serviceType,
    policies
  );
  assert.equal(conflictAssessment.hasConflictingAuthoritativeSources, true);
  assert.equal(
    conflictAssessment.selectedDocumentId,
    null,
    'Engine must NOT auto-select one winner when two active authoritative records directly conflict'
  );

  // 3. Structured Explainable Verification Report
  const report = generateStructuredVerificationReport({
    application: conflictApp,
    caseDocuments: conflictDocs,
    discrepancies: db.discrepancies.filter((d) => d.applicationId === conflictApp.id),
    multiAppFindings: [],
    allApplications: db.applications,
    policies,
    auditLogs: db.auditLogs,
    actor: db.users[1],
  });
  assert.equal(report.application.caseNumber, conflictApp.caseNumber);
  assert.ok(report.documentInventory.length >= 4);
  assert.ok(report.temporalSourceAssessments.some((t) => t.hasConflictingAuthoritativeSources));
  assert.ok(report.humanOversightNotice.toLowerCase().includes('never'));
  assert.ok(report.recommendedOfficerActions.length >= 1);
});

test('Adversarial OCR artifact & homonym identity resolution safeguards prevent false positives and auto-merges', () => {
  const db = generateSyntheticSeedDatabase();

  // 1. OCR glyph artifact case (app-055): Residence Proof has 'R15h1 De5a1' vs 'Rishi Desai' -> zero false positives
  const ocrApp = db.applications.find((a) => a.id === 'app-055')!;
  const ocrDiscs = db.discrepancies.filter((d) => d.applicationId === ocrApp.id);
  assert.equal(
    ocrDiscs.length,
    0,
    `Expected 0 false-positive findings on OCR artifact case app-055, got ${ocrDiscs.map((d) => d.type).join(', ')}`
  );

  // 2. Homonym identity safeguard (app-056 shares full name 'Aarav Kulkarni' with app-001, distinct DOB & NID)
  const app001 = db.applications.find((a) => a.id === 'app-001')!;
  const homonymApp = db.applications.find((a) => a.id === 'app-056')!;
  const match = evaluateEntityMatch(
    {
      name: app001.applicantName,
      dob: app001.dateOfBirth,
      nationalIdHash: app001.nationalIdHash,
      address: app001.primaryAddress,
    },
    {
      name: homonymApp.applicantName,
      dob: homonymApp.dateOfBirth,
      nationalIdHash: homonymApp.nationalIdHash,
      address: homonymApp.primaryAddress,
    }
  );
  assert.equal(match.disposition, 'insufficient_evidence_do_not_merge');
  const homonymDiscs = db.discrepancies.filter((d) => d.applicationId === homonymApp.id);
  assert.equal(
    homonymDiscs.length,
    0,
    `Expected 0 false-positive duplicate findings on homonym app-056, got ${homonymDiscs.map((d) => d.type).join(', ')}`
  );

  // 3. Verification Quality metrics across all categories and adversarial scenarios
  const metrics = evaluateEngineMetrics(db.applications, db.discrepancies);
  assert.equal(metrics.totalCasesEvaluated, 60);
  assert.ok(metrics.precision >= 0.95, `Expected precision >= 0.95, got ${metrics.precision}`);
  assert.ok(metrics.recall >= 0.95, `Expected recall >= 0.95, got ${metrics.recall}`);
  assert.ok(metrics.f1Score >= 0.95, `Expected F1 >= 0.95, got ${metrics.f1Score}`);
  assert.ok(metrics.falsePositiveRate <= 0.05, `Expected FPR <= 0.05, got ${metrics.falsePositiveRate}`);
  assert.ok(metrics.byScenario && metrics.byScenario.length >= 6, 'Expected scenario-level quality breakdown');
  const ocrScenario = metrics.byScenario!.find((s) => s.scenarioTag === 'ocr_artifact');
  const homonymScenario = metrics.byScenario!.find(
    (s) => s.scenarioTag === 'similar_identity_distinct_person'
  );
  const authConflictScenario = metrics.byScenario!.find(
    (s) => s.scenarioTag === 'conflicting_authoritative_sources'
  );
  assert.equal(ocrScenario?.falsePositiveRate, 0);
  assert.equal(homonymScenario?.falsePositiveRate, 0);
  assert.equal(authConflictScenario?.recall, 1);
});



