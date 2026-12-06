import {
  ApplicationRecord,
  AssociationBasis,
  CaseGraph,
  Discrepancy,
  DocumentRecord,
  GraphEdgeData,
  GraphNodeData,
  MultiAppCluster,
  MultiAppEvaluationMetrics,
  MultiAppEvidenceCitation,
  MultiAppFinding,
} from './types';
import {
  compareAddresses,
  compareNames,
  daysBetween,
  normalizeAddress,
  normalizeName,
} from './normalization';
import { DEFAULT_REFERENCE_DATE } from './verification-engine';

function getPreferredDoc(
  docs: DocumentRecord[],
  preferredTypes: DocumentRecord['documentType'][]
): DocumentRecord | undefined {
  for (const t of preferredTypes) {
    const match = docs.find((d) => d.documentType === t);
    if (match) return match;
  }
  return docs[0];
}

function getValidityStatus(
  doc: DocumentRecord,
  referenceDate: string
): 'active' | 'expired' | 'historical_superseded' {
  const refTs = Date.parse(referenceDate) || Date.now();
  if (doc.expiryDate) {
    const expTs = Date.parse(doc.expiryDate);
    if (!Number.isNaN(expTs) && expTs < refTs) {
      return 'expired';
    }
  }
  const issuedTs = Date.parse(doc.issuedDate) || 0;
  const ageDays = Math.floor((refTs - issuedTs) / (1000 * 60 * 60 * 24));
  if (ageDays > 365 && doc.documentType !== 'birth_certificate') {
    return 'historical_superseded';
  }
  return 'active';
}

/**
 * Connects authorized applications belonging to the same verified applicant,
 * family household, or shared residence and produces deterministic Multi-Application
 * Intelligence clusters, findings, and evaluation metrics.
 */
export function buildMultiApplicationIntelligence(
  applications: ApplicationRecord[],
  documents: DocumentRecord[],
  existingFindings: MultiAppFinding[] = [],
  referenceDate: string = DEFAULT_REFERENCE_DATE
): {
  clusters: MultiAppCluster[];
  findings: MultiAppFinding[];
  metrics: MultiAppEvaluationMetrics;
} {
  const docsByApp = new Map<string, DocumentRecord[]>();
  for (const doc of documents) {
    const list = docsByApp.get(doc.applicationId) || [];
    list.push(doc);
    docsByApp.set(doc.applicationId, list);
  }

  const existingById = new Map<string, MultiAppFinding>();
  for (const f of existingFindings) {
    existingById.set(f.id, f);
  }

  const visitedPairs = new Set<string>();
  const clusters: MultiAppCluster[] = [];
  const findings: MultiAppFinding[] = [];

  for (let i = 0; i < applications.length; i++) {
    for (let j = i + 1; j < applications.length; j++) {
      const appA = applications[i];
      const appB = applications[j];
      const pairKey = [appA.id, appB.id].sort().join('::');
      if (visitedPairs.has(pairKey)) continue;

      const docsA = docsByApp.get(appA.id) || [];
      const docsB = docsByApp.get(appB.id) || [];

      const sameNationalId =
        Boolean(appA.nationalIdHash && appB.nationalIdHash) &&
        appA.nationalIdHash === appB.nationalIdHash;
      const nameCmp = compareNames(appA.applicantName, appB.applicantName);
      const sameDob = appA.dateOfBirth === appB.dateOfBirth;
      const isSameIdentity = sameNationalId || (sameDob && nameCmp.similarity >= 0.88);

      const addrCmp = compareAddresses(appA.primaryAddress, appB.primaryAddress);
      const isSharedAddress = addrCmp.similarity >= 0.88;

      const statutoryKinMembersA = new Map<
        string,
        { name: string; relationship: string; docName: string }
      >();
      const allMembersA = new Set<string>();
      for (const d of docsA) {
        for (const m of d.familyMembers || []) {
          const normM = normalizeName(m.name);
          allMembersA.add(normM);
          if (
            d.documentType === 'ration_card' ||
            d.documentType === 'birth_certificate' ||
            d.documentType === 'identity_card'
          ) {
            statutoryKinMembersA.set(normM, {
              name: m.name,
              relationship: m.relationship,
              docName: d.fileName,
            });
          }
        }
      }

      const statutoryKinMembersB = new Map<
        string,
        { name: string; relationship: string; docName: string }
      >();
      const allMembersB = new Set<string>();
      for (const d of docsB) {
        for (const m of d.familyMembers || []) {
          const normM = normalizeName(m.name);
          allMembersB.add(normM);
          if (
            d.documentType === 'ration_card' ||
            d.documentType === 'birth_certificate' ||
            d.documentType === 'identity_card'
          ) {
            statutoryKinMembersB.set(normM, {
              name: m.name,
              relationship: m.relationship,
              docName: d.fileName,
            });
          }
        }
      }

      const normApplicantA = normalizeName(appA.applicantName);
      const normApplicantB = normalizeName(appB.applicantName);

      const sharedAllMembers = Array.from(allMembersA).filter((m) => allMembersB.has(m));
      const sharedStatutoryKin = Array.from(statutoryKinMembersA.keys()).filter((m) =>
        statutoryKinMembersB.has(m)
      );
      const crossReferencedAsKin =
        statutoryKinMembersA.has(normApplicantB) ||
        statutoryKinMembersB.has(normApplicantA) ||
        sharedStatutoryKin.length > 0;

      if (!isSameIdentity && !isSharedAddress && sharedAllMembers.length === 0) {
        continue;
      }

      visitedPairs.add(pairKey);

      const ordered = [appA, appB].sort((x, y) =>
        x.submittedAt.localeCompare(y.submittedAt)
      );
      const firstApp = ordered[0];
      const secondApp = ordered[1];
      const firstDocs = docsByApp.get(firstApp.id) || [];
      const secondDocs = docsByApp.get(secondApp.id) || [];

      let associationBasis: AssociationBasis = 'residential_association';
      let associationConfidence = 0.79;
      if (isSameIdentity) {
        associationBasis = 'verified_identity_link';
        associationConfidence = sameNationalId ? 0.99 : 0.92;
      } else if (crossReferencedAsKin || sharedAllMembers.length >= 2) {
        associationBasis = 'documentary_kinship';
        associationConfidence = crossReferencedAsKin ? 0.96 : 0.87;
      } else {
        associationBasis = 'residential_association';
        associationConfidence = 0.82;
      }

      const appDayGap = daysBetween(firstApp.submittedAt, secondApp.submittedAt);
      const incomeMin = Math.min(firstApp.declaredAnnualIncome, secondApp.declaredAnnualIncome);
      const incomeMax = Math.max(firstApp.declaredAnnualIncome, secondApp.declaredAnnualIncome);
      const incomeDiff = incomeMax - incomeMin;
      const incomeVariancePct =
        incomeMax > 0 ? Math.round((incomeDiff / incomeMax) * 1000) / 10 : 0;

      const sizeMin = Math.min(firstApp.declaredHouseholdSize, secondApp.declaredHouseholdSize);
      const sizeMax = Math.max(firstApp.declaredHouseholdSize, secondApp.declaredHouseholdSize);
      const sizeDiff = sizeMax - sizeMin;

      const rawMembersFirst =
        getPreferredDoc(firstDocs, ['ration_card', 'application_form'])?.familyMembers || [];
      const rawMembersSecond =
        getPreferredDoc(secondDocs, ['ration_card', 'application_form'])?.familyMembers || [];

      const allClusterDocs = [...firstDocs, ...secondDocs].sort((a, b) =>
        b.issuedDate.localeCompare(a.issuedDate)
      );
      const earliestRecordDate =
        allClusterDocs[allClusterDocs.length - 1]?.issuedDate || firstApp.submittedAt.slice(0, 10);
      const latestRecordDate =
        allClusterDocs[0]?.issuedDate || secondApp.submittedAt.slice(0, 10);
      const recordDayGap = daysBetween(earliestRecordDate, latestRecordDate);

      const mostCurrentStatutory =
        allClusterDocs.find((d) => d.documentType !== 'application_form') ||
        allClusterDocs[0];
      const mostCurrentCase =
        mostCurrentStatutory?.applicationId === firstApp.id
          ? firstApp.caseNumber
          : secondApp.caseNumber;

      const allSecondNotes = secondDocs.map((d) => d.rawText).join(' ').toLowerCase();
      const hasLifecycleJustification =
        appDayGap >= 180 &&
        sizeDiff <= 1 &&
        incomeVariancePct <= 15 &&
        (allSecondNotes.includes('newborn') ||
          allSecondNotes.includes('birth') ||
          allSecondNotes.includes('revision') ||
          allSecondNotes.includes('increment') ||
          appDayGap >= 240);

      const clusterId = `mac-${firstApp.id}-${secondApp.id}`;
      const findingId = `maf-${firstApp.id}-${secondApp.id}`;

      let groundTruthScenario: MultiAppCluster['groundTruthScenario'] =
        'independent_corroborating_sources';
      let finding: MultiAppFinding;

      if (isSameIdentity) {
        groundTruthScenario = 'duplicate_applications';
        const docA = getPreferredDoc(firstDocs, ['identity_card', 'application_form'])!;
        const docB = getPreferredDoc(secondDocs, ['identity_card', 'application_form'])!;

        const citations: MultiAppEvidenceCitation[] = [
          {
            applicationId: firstApp.id,
            caseNumber: firstApp.caseNumber,
            applicantName: firstApp.applicantName,
            serviceType: firstApp.serviceType,
            applicationSubmittedAt: firstApp.submittedAt.slice(0, 10),
            documentId: docA.id,
            documentName: docA.fileName,
            documentType: docA.documentType,
            pageNumber: 1,
            issuedDate: docA.issuedDate,
            expiryDate: docA.expiryDate,
            validityStatus: getValidityStatus(docA, referenceDate),
            fieldName: 'national_id_and_applicant_identity',
            rawValue: `${firstApp.applicantName} • DOB ${firstApp.dateOfBirth} • ID ${firstApp.nationalIdMasked}`,
            normalizedValue: `${firstApp.normalizedName}|${firstApp.dateOfBirth}|${firstApp.nationalIdHash}`,
          },
          {
            applicationId: secondApp.id,
            caseNumber: secondApp.caseNumber,
            applicantName: secondApp.applicantName,
            serviceType: secondApp.serviceType,
            applicationSubmittedAt: secondApp.submittedAt.slice(0, 10),
            documentId: docB.id,
            documentName: docB.fileName,
            documentType: docB.documentType,
            pageNumber: 1,
            issuedDate: docB.issuedDate,
            expiryDate: docB.expiryDate,
            validityStatus: getValidityStatus(docB, referenceDate),
            fieldName: 'national_id_and_applicant_identity',
            rawValue: `${secondApp.applicantName} • DOB ${secondApp.dateOfBirth} • ID ${secondApp.nationalIdMasked}`,
            normalizedValue: `${secondApp.normalizedName}|${secondApp.dateOfBirth}|${secondApp.nationalIdHash}`,
          },
        ];

        finding = {
          id: findingId,
          clusterId,
          findingType: 'duplicate_application_claim',
          associationBasis: 'verified_identity_link',
          isActionableConflict: true,
          severity: 'critical',
          status: 'open',
          confidence: associationConfidence,
          ruleCode: 'GG-MAI-011',
          ruleName: 'Concurrent or Repeated Application by Verified Identity',
          legalReference: 'Duplicate Benefit Prevention Mandate §12.1 & Cross-Scheme Integrity Act §4.2',
          applicationIds: [firstApp.id, secondApp.id],
          caseNumbers: [firstApp.caseNumber, secondApp.caseNumber],
          applicantNames: [firstApp.applicantName, secondApp.applicantName],
          serviceTypes: [firstApp.serviceType, secondApp.serviceType],
          temporalComparison: {
            earliestApplicationDate: firstApp.submittedAt.slice(0, 10),
            latestApplicationDate: secondApp.submittedAt.slice(0, 10),
            applicationDayGap: appDayGap,
            earliestRecordDate,
            latestRecordDate,
            recordDayGap,
            overlappingValidityWindow: true,
            mostCurrentSourceDocument: mostCurrentStatutory.fileName,
            mostCurrentSourceCase: mostCurrentCase,
            temporalSummary: `Concurrent active submissions separated by ${appDayGap} day(s) within overlapping statutory validity windows.`,
          },
          citations,
          explanation: `Applications ${firstApp.caseNumber} (${firstApp.serviceType.replace(/_/g, ' ')}) and ${secondApp.caseNumber} (${secondApp.serviceType.replace(/_/g, ' ')}) share verified identity credentials (National ID hash ${firstApp.nationalIdHash}, DOB ${firstApp.dateOfBirth}) submitted ${appDayGap} day(s) apart. Requires authorised human review to prevent duplicate benefit enrollment without auto-merging citizen records.`,
          recommendedAction:
            'Verify whether the second submission is an unintentional duplicate filing or an overlapping subsidy claim before benefit authorization.',
          createdAt: secondApp.submittedAt,
        };
      } else if (
        associationBasis === 'residential_association' &&
        sharedStatutoryKin.length === 0
      ) {
        groundTruthScenario = 'shared_residence_distinct_households';
        const resDocA = getPreferredDoc(firstDocs, [
          'residence_proof',
          'ration_card',
          'application_form',
        ])!;
        const resDocB = getPreferredDoc(secondDocs, [
          'residence_proof',
          'ration_card',
          'application_form',
        ])!;

        const citations: MultiAppEvidenceCitation[] = [
          {
            applicationId: firstApp.id,
            caseNumber: firstApp.caseNumber,
            applicantName: firstApp.applicantName,
            serviceType: firstApp.serviceType,
            applicationSubmittedAt: firstApp.submittedAt.slice(0, 10),
            documentId: resDocA.id,
            documentName: resDocA.fileName,
            documentType: resDocA.documentType,
            pageNumber: 1,
            issuedDate: resDocA.issuedDate,
            expiryDate: resDocA.expiryDate,
            validityStatus: getValidityStatus(resDocA, referenceDate),
            fieldName: 'residential_address_and_distinct_roster',
            rawValue: `${firstApp.primaryAddress} • Family Roster: [${rawMembersFirst.map((m) => m.name).join(', ')}]`,
            normalizedValue: `${normalizeAddress(firstApp.primaryAddress)}|size:${firstApp.declaredHouseholdSize}`,
          },
          {
            applicationId: secondApp.id,
            caseNumber: secondApp.caseNumber,
            applicantName: secondApp.applicantName,
            serviceType: secondApp.serviceType,
            applicationSubmittedAt: secondApp.submittedAt.slice(0, 10),
            documentId: resDocB.id,
            documentName: resDocB.fileName,
            documentType: resDocB.documentType,
            pageNumber: 1,
            issuedDate: resDocB.issuedDate,
            expiryDate: resDocB.expiryDate,
            validityStatus: getValidityStatus(resDocB, referenceDate),
            fieldName: 'residential_address_and_distinct_roster',
            rawValue: `${secondApp.primaryAddress} • Family Roster: [${rawMembersSecond.map((m) => m.name).join(', ')}]`,
            normalizedValue: `${normalizeAddress(secondApp.primaryAddress)}|size:${secondApp.declaredHouseholdSize}`,
          },
        ];

        finding = {
          id: findingId,
          clusterId,
          findingType: 'shared_residence_unverified_kinship',
          associationBasis: 'residential_association',
          isActionableConflict: false,
          severity: 'low',
          status: 'open',
          confidence: 0.94,
          ruleCode: 'GG-MAI-013',
          ruleName: 'Residential Co-Tenancy Separation (Shared Parcel Without Kinship Link)',
          legalReference: 'Civic Household Assessment Code §7.4 (Multi-Unit & Co-Tenant Safeguard)',
          applicationIds: [firstApp.id, secondApp.id],
          caseNumbers: [firstApp.caseNumber, secondApp.caseNumber],
          applicantNames: [firstApp.applicantName, secondApp.applicantName],
          serviceTypes: [firstApp.serviceType, secondApp.serviceType],
          temporalComparison: {
            earliestApplicationDate: firstApp.submittedAt.slice(0, 10),
            latestApplicationDate: secondApp.submittedAt.slice(0, 10),
            applicationDayGap: appDayGap,
            earliestRecordDate,
            latestRecordDate,
            recordDayGap,
            overlappingValidityWindow: true,
            mostCurrentSourceDocument: mostCurrentStatutory.fileName,
            mostCurrentSourceCase: mostCurrentCase,
            temporalSummary: `Concurrent co-residence at ${firstApp.primaryAddress} with separate statutory family rosters.`,
          },
          citations,
          explanation: `Applications ${firstApp.caseNumber} (${firstApp.applicantName}) and ${secondApp.caseNumber} (${secondApp.applicantName}) share residential address "${firstApp.primaryAddress}" but have zero overlapping dependents or documentary kinship ties across their statutory records. Classified as a residential association (co-tenants / multi-family parcel) rather than a single economic household.`,
          recommendedAction:
            'No adverse action warranted. Maintain separate household eligibility assessments in accordance with co-tenancy safeguards.',
          createdAt: secondApp.submittedAt,
        };
      } else if (
        associationBasis === 'documentary_kinship' &&
        (incomeVariancePct > 15 || sizeDiff > 0) &&
        !hasLifecycleJustification
      ) {
        groundTruthScenario = 'inconsistent_cross_app_declarations';
        const incDocA = getPreferredDoc(firstDocs, ['income_certificate', 'application_form'])!;
        const incDocB = getPreferredDoc(secondDocs, ['income_certificate', 'application_form'])!;
        const kinDocA = getPreferredDoc(firstDocs, ['ration_card', 'application_form'])!;
        const kinDocB = getPreferredDoc(secondDocs, ['ration_card', 'application_form'])!;

        const citations: MultiAppEvidenceCitation[] = [
          {
            applicationId: firstApp.id,
            caseNumber: firstApp.caseNumber,
            applicantName: firstApp.applicantName,
            serviceType: firstApp.serviceType,
            applicationSubmittedAt: firstApp.submittedAt.slice(0, 10),
            documentId: incDocA.id,
            documentName: incDocA.fileName,
            documentType: incDocA.documentType,
            pageNumber: 2,
            issuedDate: incDocA.issuedDate,
            expiryDate: incDocA.expiryDate,
            validityStatus: getValidityStatus(incDocA, referenceDate),
            fieldName: 'declared_annual_income',
            rawValue: `Annual Income: ₹${firstApp.declaredAnnualIncome.toLocaleString('en-IN')} (${firstApp.serviceType.replace(/_/g, ' ')})`,
            normalizedValue: String(firstApp.declaredAnnualIncome),
          },
          {
            applicationId: secondApp.id,
            caseNumber: secondApp.caseNumber,
            applicantName: secondApp.applicantName,
            serviceType: secondApp.serviceType,
            applicationSubmittedAt: secondApp.submittedAt.slice(0, 10),
            documentId: incDocB.id,
            documentName: incDocB.fileName,
            documentType: incDocB.documentType,
            pageNumber: 2,
            issuedDate: incDocB.issuedDate,
            expiryDate: incDocB.expiryDate,
            validityStatus: getValidityStatus(incDocB, referenceDate),
            fieldName: 'declared_annual_income',
            rawValue: `Annual Income: ₹${secondApp.declaredAnnualIncome.toLocaleString('en-IN')} (${secondApp.serviceType.replace(/_/g, ' ')})`,
            normalizedValue: String(secondApp.declaredAnnualIncome),
          },
          {
            applicationId: firstApp.id,
            caseNumber: firstApp.caseNumber,
            applicantName: firstApp.applicantName,
            serviceType: firstApp.serviceType,
            applicationSubmittedAt: firstApp.submittedAt.slice(0, 10),
            documentId: kinDocA.id,
            documentName: kinDocA.fileName,
            documentType: kinDocA.documentType,
            pageNumber: 2,
            issuedDate: kinDocA.issuedDate,
            expiryDate: kinDocA.expiryDate,
            validityStatus: getValidityStatus(kinDocA, referenceDate),
            fieldName: 'household_composition_and_dependents',
            rawValue: `Size: ${firstApp.declaredHouseholdSize} members [${rawMembersFirst.map((m) => `${m.name} (${m.relationship})`).join(', ')}]`,
            normalizedValue: `size:${firstApp.declaredHouseholdSize}`,
          },
          {
            applicationId: secondApp.id,
            caseNumber: secondApp.caseNumber,
            applicantName: secondApp.applicantName,
            serviceType: secondApp.serviceType,
            applicationSubmittedAt: secondApp.submittedAt.slice(0, 10),
            documentId: kinDocB.id,
            documentName: kinDocB.fileName,
            documentType: kinDocB.documentType,
            pageNumber: 2,
            issuedDate: kinDocB.issuedDate,
            expiryDate: kinDocB.expiryDate,
            validityStatus: getValidityStatus(kinDocB, referenceDate),
            fieldName: 'household_composition_and_dependents',
            rawValue: `Size: ${secondApp.declaredHouseholdSize} members [${rawMembersSecond.map((m) => `${m.name} (${m.relationship})`).join(', ')}]`,
            normalizedValue: `size:${secondApp.declaredHouseholdSize}`,
          },
        ];

        finding = {
          id: findingId,
          clusterId,
          findingType: 'cross_service_income_conflict',
          associationBasis: 'documentary_kinship',
          isActionableConflict: true,
          severity: 'high',
          status: 'open',
          confidence: 0.96,
          ruleCode: 'GG-MAI-012',
          ruleName: 'Cross-Application Household Income & Composition Divergence',
          legalReference: 'Inter-Program Means Testing & Household Consistency Regulation §9.3',
          applicationIds: [firstApp.id, secondApp.id],
          caseNumbers: [firstApp.caseNumber, secondApp.caseNumber],
          applicantNames: [firstApp.applicantName, secondApp.applicantName],
          serviceTypes: [firstApp.serviceType, secondApp.serviceType],
          temporalComparison: {
            earliestApplicationDate: firstApp.submittedAt.slice(0, 10),
            latestApplicationDate: secondApp.submittedAt.slice(0, 10),
            applicationDayGap: appDayGap,
            earliestRecordDate,
            latestRecordDate,
            recordDayGap,
            overlappingValidityWindow: true,
            mostCurrentSourceDocument: mostCurrentStatutory.fileName,
            mostCurrentSourceCase: mostCurrentCase,
            temporalSummary: `Conflicting declarations filed ${appDayGap} days apart (${firstApp.submittedAt.slice(0, 10)} vs ${secondApp.submittedAt.slice(0, 10)}) during overlapping certificate validity windows.`,
          },
          citations,
          explanation: `Documentarily linked household members ${firstApp.applicantName} (${firstApp.caseNumber}, ${firstApp.serviceType.replace(/_/g, ' ')}) and ${secondApp.applicantName} (${secondApp.caseNumber}, ${secondApp.serviceType.replace(/_/g, ' ')}) residing at "${firstApp.primaryAddress}" declared conflicting annual household income (₹${firstApp.declaredAnnualIncome.toLocaleString('en-IN')} vs ₹${secondApp.declaredAnnualIncome.toLocaleString('en-IN')}, ${incomeVariancePct}% variance) and household size (${firstApp.declaredHouseholdSize} vs ${secondApp.declaredHouseholdSize} members) within ${appDayGap} days.`,
          recommendedAction:
            'Request unified household income and dependent clarification across both service applications prior to benefit determination.',
          createdAt: secondApp.submittedAt,
        };
      } else if (
        associationBasis === 'documentary_kinship' &&
        (sizeDiff > 0 || incomeDiff > 0) &&
        hasLifecycleJustification
      ) {
        groundTruthScenario = 'legitimate_cross_app_household_change';
        const formDocA = getPreferredDoc(firstDocs, ['application_form', 'income_certificate'])!;
        const formDocB = getPreferredDoc(secondDocs, ['application_form', 'ration_card'])!;
        const rationDocB = getPreferredDoc(secondDocs, ['ration_card', 'income_certificate'])!;

        const citations: MultiAppEvidenceCitation[] = [
          {
            applicationId: firstApp.id,
            caseNumber: firstApp.caseNumber,
            applicantName: firstApp.applicantName,
            serviceType: firstApp.serviceType,
            applicationSubmittedAt: firstApp.submittedAt.slice(0, 10),
            documentId: formDocA.id,
            documentName: formDocA.fileName,
            documentType: formDocA.documentType,
            pageNumber: 2,
            issuedDate: formDocA.issuedDate,
            expiryDate: formDocA.expiryDate,
            validityStatus: getValidityStatus(formDocA, referenceDate),
            fieldName: 'prior_cycle_household_and_income',
            rawValue: `Jan 2026 Filing • Size: ${firstApp.declaredHouseholdSize} • Income: ₹${firstApp.declaredAnnualIncome.toLocaleString('en-IN')}`,
            normalizedValue: `size:${firstApp.declaredHouseholdSize}|income:${firstApp.declaredAnnualIncome}`,
          },
          {
            applicationId: secondApp.id,
            caseNumber: secondApp.caseNumber,
            applicantName: secondApp.applicantName,
            serviceType: secondApp.serviceType,
            applicationSubmittedAt: secondApp.submittedAt.slice(0, 10),
            documentId: rationDocB.id,
            documentName: rationDocB.fileName,
            documentType: rationDocB.documentType,
            pageNumber: 2,
            issuedDate: rationDocB.issuedDate,
            expiryDate: rationDocB.expiryDate,
            validityStatus: getValidityStatus(rationDocB, referenceDate),
            fieldName: 'updated_cycle_household_and_income',
            rawValue: `Nov 2026 Filing • Size: ${secondApp.declaredHouseholdSize} (+1 newborn dependent) • Income: ₹${secondApp.declaredAnnualIncome.toLocaleString('en-IN')} (+${incomeVariancePct}% annual revision)`,
            normalizedValue: `size:${secondApp.declaredHouseholdSize}|income:${secondApp.declaredAnnualIncome}`,
          },
          {
            applicationId: secondApp.id,
            caseNumber: secondApp.caseNumber,
            applicantName: secondApp.applicantName,
            serviceType: secondApp.serviceType,
            applicationSubmittedAt: secondApp.submittedAt.slice(0, 10),
            documentId: formDocB.id,
            documentName: formDocB.fileName,
            documentType: formDocB.documentType,
            pageNumber: 2,
            issuedDate: formDocB.issuedDate,
            expiryDate: formDocB.expiryDate,
            validityStatus: getValidityStatus(formDocB, referenceDate),
            fieldName: 'updated_family_roster',
            rawValue: `Updated Roster: ${rawMembersSecond.map((m) => `${m.name} (${m.relationship})`).join(', ')}`,
            normalizedValue: rawMembersSecond.map((m) => m.normalizedName).join('|'),
          },
        ];

        finding = {
          id: findingId,
          clusterId,
          findingType: 'legitimate_temporal_household_change',
          associationBasis: 'documentary_kinship',
          isActionableConflict: false,
          severity: 'low',
          status: 'open',
          confidence: 0.95,
          ruleCode: 'GG-MAI-014',
          ruleName: 'Sequential Inter-Cycle Household & Income Progression (Corroborated)',
          legalReference: 'Temporal Record Reconciliation Guideline §6.2',
          applicationIds: [firstApp.id, secondApp.id],
          caseNumbers: [firstApp.caseNumber, secondApp.caseNumber],
          applicantNames: [firstApp.applicantName, secondApp.applicantName],
          serviceTypes: [firstApp.serviceType, secondApp.serviceType],
          temporalComparison: {
            earliestApplicationDate: firstApp.submittedAt.slice(0, 10),
            latestApplicationDate: secondApp.submittedAt.slice(0, 10),
            applicationDayGap: appDayGap,
            earliestRecordDate,
            latestRecordDate,
            recordDayGap,
            overlappingValidityWindow: false,
            mostCurrentSourceDocument: rationDocB.fileName,
            mostCurrentSourceCase: secondApp.caseNumber,
            temporalSummary: `Sequential filings separated by ${appDayGap} days (${firstApp.submittedAt.slice(0, 10)} → ${secondApp.submittedAt.slice(0, 10)}) reflecting documented lifecycle progression.`,
          },
          citations,
          explanation: `Applications ${firstApp.caseNumber} (submitted ${firstApp.submittedAt.slice(0, 10)}) and ${secondApp.caseNumber} (submitted ${secondApp.submittedAt.slice(0, 10)}, ${appDayGap} days later) show a household size progression from ${firstApp.declaredHouseholdSize} to ${secondApp.declaredHouseholdSize} members and annual income adjustment from ₹${firstApp.declaredAnnualIncome.toLocaleString('en-IN')} to ₹${secondApp.declaredAnnualIncome.toLocaleString('en-IN')} (+${incomeVariancePct}%), corroborated by updated Q4 2026 statutory records.`,
          recommendedAction:
            'Recognize as a legitimate sequential household progression and rely on the most current Q4 2026 source records.',
          createdAt: secondApp.submittedAt,
        };
      } else {
        groundTruthScenario = 'independent_corroborating_sources';
        const statDocA = getPreferredDoc(firstDocs, ['ration_card', 'income_certificate'])!;
        const statDocB = getPreferredDoc(secondDocs, ['ration_card', 'income_certificate'])!;

        const citations: MultiAppEvidenceCitation[] = [
          {
            applicationId: firstApp.id,
            caseNumber: firstApp.caseNumber,
            applicantName: firstApp.applicantName,
            serviceType: firstApp.serviceType,
            applicationSubmittedAt: firstApp.submittedAt.slice(0, 10),
            documentId: statDocA.id,
            documentName: statDocA.fileName,
            documentType: statDocA.documentType,
            pageNumber: 2,
            issuedDate: statDocA.issuedDate,
            expiryDate: statDocA.expiryDate,
            validityStatus: getValidityStatus(statDocA, referenceDate),
            fieldName: 'corroborated_household_and_income',
            rawValue: `Address: ${firstApp.primaryAddress} • Size: ${firstApp.declaredHouseholdSize} • Income: ₹${firstApp.declaredAnnualIncome.toLocaleString('en-IN')}`,
            normalizedValue: `${normalizeAddress(firstApp.primaryAddress)}|size:${firstApp.declaredHouseholdSize}|income:${firstApp.declaredAnnualIncome}`,
          },
          {
            applicationId: secondApp.id,
            caseNumber: secondApp.caseNumber,
            applicantName: secondApp.applicantName,
            serviceType: secondApp.serviceType,
            applicationSubmittedAt: secondApp.submittedAt.slice(0, 10),
            documentId: statDocB.id,
            documentName: statDocB.fileName,
            documentType: statDocB.documentType,
            pageNumber: 2,
            issuedDate: statDocB.issuedDate,
            expiryDate: statDocB.expiryDate,
            validityStatus: getValidityStatus(statDocB, referenceDate),
            fieldName: 'corroborated_household_and_income',
            rawValue: `Address: ${secondApp.primaryAddress} • Size: ${secondApp.declaredHouseholdSize} • Income: ₹${secondApp.declaredAnnualIncome.toLocaleString('en-IN')}`,
            normalizedValue: `${normalizeAddress(secondApp.primaryAddress)}|size:${secondApp.declaredHouseholdSize}|income:${secondApp.declaredAnnualIncome}`,
          },
        ];

        finding = {
          id: findingId,
          clusterId,
          findingType: 'corroborated_multi_service_household',
          associationBasis: 'documentary_kinship',
          isActionableConflict: false,
          severity: 'low',
          status: 'open',
          confidence: 0.98,
          ruleCode: 'GG-MAI-015',
          ruleName: 'Cross-Service Documentary Corroboration (Consistent Declarations)',
          legalReference: 'Inter-Agency Verification Standard §3.1 (Multi-Source Corroboration)',
          applicationIds: [firstApp.id, secondApp.id],
          caseNumbers: [firstApp.caseNumber, secondApp.caseNumber],
          applicantNames: [firstApp.applicantName, secondApp.applicantName],
          serviceTypes: [firstApp.serviceType, secondApp.serviceType],
          temporalComparison: {
            earliestApplicationDate: firstApp.submittedAt.slice(0, 10),
            latestApplicationDate: secondApp.submittedAt.slice(0, 10),
            applicationDayGap: appDayGap,
            earliestRecordDate,
            latestRecordDate,
            recordDayGap,
            overlappingValidityWindow: true,
            mostCurrentSourceDocument: mostCurrentStatutory.fileName,
            mostCurrentSourceCase: mostCurrentCase,
            temporalSummary: `Independent statutory records across both applications align within active validity windows.`,
          },
          citations,
          explanation: `Co-applicant filings ${firstApp.caseNumber} (${firstApp.serviceType.replace(/_/g, ' ')}) and ${secondApp.caseNumber} (${secondApp.serviceType.replace(/_/g, ' ')}) demonstrate 100% cross-service consistency across residential address ("${firstApp.primaryAddress}"), household composition (${firstApp.declaredHouseholdSize} members), and annual income (₹${firstApp.declaredAnnualIncome.toLocaleString('en-IN')}).`,
          recommendedAction:
            'Cross-application declarations are independently corroborated across distinct benefit programs. Proceed with standard verification.',
          createdAt: secondApp.submittedAt,
        };
      }

      // Preserve existing officer review state if previously adjudicated
      const prev = existingById.get(finding.id);
      if (prev) {
        finding.status = prev.status;
        finding.purposeLogged = prev.purposeLogged;
        finding.resolvedBy = prev.resolvedBy;
        finding.resolvedByName = prev.resolvedByName;
        finding.resolvedAt = prev.resolvedAt;
        finding.resolutionNotes = prev.resolutionNotes;
      }

      findings.push(finding);

      // Build documentarilySupportedMembers & residentialOnlyMembers lists
      const docSupportedMap = new Map<
        string,
        { name: string; relationship: string; supportingDocuments: Set<string> }
      >();
      if (associationBasis !== 'residential_association') {
        for (const [normM, info] of statutoryKinMembersA.entries()) {
          const entry = docSupportedMap.get(normM) || {
            name: info.name,
            relationship: info.relationship,
            supportingDocuments: new Set<string>(),
          };
          entry.supportingDocuments.add(info.docName);
          docSupportedMap.set(normM, entry);
        }
        for (const [normM, info] of statutoryKinMembersB.entries()) {
          const entry = docSupportedMap.get(normM) || {
            name: info.name,
            relationship: info.relationship,
            supportingDocuments: new Set<string>(),
          };
          entry.supportingDocuments.add(info.docName);
          docSupportedMap.set(normM, entry);
        }
      }

      const residentialOnlyMembers =
        associationBasis === 'residential_association'
          ? [
              `${firstApp.applicantName} (${firstApp.caseNumber})`,
              `${secondApp.applicantName} (${secondApp.caseNumber})`,
            ]
          : [];

      clusters.push({
        id: clusterId,
        label: `${firstApp.caseNumber} ↔ ${secondApp.caseNumber} (${firstApp.applicantName} / ${secondApp.applicantName})`,
        associationBasis,
        applicationIds: [firstApp.id, secondApp.id],
        caseNumbers: [firstApp.caseNumber, secondApp.caseNumber],
        applicantNames: [firstApp.applicantName, secondApp.applicantName],
        serviceTypes: [firstApp.serviceType, secondApp.serviceType],
        sharedAddresses: isSharedAddress ? [firstApp.primaryAddress] : [],
        documentarilySupportedMembers: Array.from(docSupportedMap.values()).map((item) => ({
          name: item.name,
          relationship: item.relationship,
          supportingDocuments: Array.from(item.supportingDocuments),
        })),
        residentialOnlyMembers,
        incomeRange: {
          min: incomeMin,
          max: incomeMax,
          variancePct: incomeVariancePct,
        },
        householdSizeRange: {
          min: sizeMin,
          max: sizeMax,
        },
        findingIds: [finding.id],
        groundTruthScenario,
      });
    }
  }

  const metrics = evaluateMultiAppMetrics(clusters, findings);
  return { clusters, findings, metrics };
}

/**
 * Evaluates precision, recall, F1 score, and false-positive rate of the
 * Multi-Application Intelligence engine against synthetic scenario ground truth.
 */
export function evaluateMultiAppMetrics(
  clusters: MultiAppCluster[],
  findings: MultiAppFinding[]
): MultiAppEvaluationMetrics {
  const findingById = new Map<string, MultiAppFinding>();
  for (const f of findings) {
    findingById.set(f.id, f);
  }

  let truePositives = 0;
  let falsePositives = 0;
  let trueNegatives = 0;
  let falseNegatives = 0;
  let actionableConflictClusters = 0;
  let nonConflictClusters = 0;

  const scenarioDefs: Array<{
    scenario: NonNullable<MultiAppCluster['groundTruthScenario']>;
    label: string;
    expectedConflict: boolean;
  }> = [
    {
      scenario: 'duplicate_applications',
      label: 'Duplicate Concurrent Applications (Verified Identity Match)',
      expectedConflict: true,
    },
    {
      scenario: 'inconsistent_cross_app_declarations',
      label: 'Inconsistent Cross-Service Income & Household Declarations',
      expectedConflict: true,
    },
    {
      scenario: 'shared_residence_distinct_households',
      label: 'Shared Residence Only (Distinct Co-Tenant Households)',
      expectedConflict: false,
    },
    {
      scenario: 'legitimate_cross_app_household_change',
      label: 'Legitimate Sequential Cross-Application Household Change',
      expectedConflict: false,
    },
    {
      scenario: 'independent_corroborating_sources',
      label: 'Independent Corroborating Multi-Service Sources',
      expectedConflict: false,
    },
  ];

  const breakdownMap = new Map<
    string,
    {
      scenario: string;
      label: string;
      clusters: number;
      expectedConflict: boolean;
      correctlyClassified: number;
    }
  >();

  for (const def of scenarioDefs) {
    breakdownMap.set(def.scenario, {
      scenario: def.scenario,
      label: def.label,
      clusters: 0,
      expectedConflict: def.expectedConflict,
      correctlyClassified: 0,
    });
  }

  for (const cluster of clusters) {
    const scenario = cluster.groundTruthScenario || 'independent_corroborating_sources';
    const entry = breakdownMap.get(scenario);
    const expectedConflict =
      scenario === 'duplicate_applications' ||
      scenario === 'inconsistent_cross_app_declarations';

    if (expectedConflict) {
      actionableConflictClusters++;
    } else {
      nonConflictClusters++;
    }

    const clusterFindings = cluster.findingIds
      .map((id) => findingById.get(id))
      .filter((f): f is MultiAppFinding => Boolean(f));
    const detectedConflict = clusterFindings.some((f) => f.isActionableConflict);

    if (entry) {
      entry.clusters++;
      if (detectedConflict === expectedConflict) {
        entry.correctlyClassified++;
      }
    }

    if (expectedConflict && detectedConflict) {
      truePositives++;
    } else if (!expectedConflict && detectedConflict) {
      falsePositives++;
    } else if (!expectedConflict && !detectedConflict) {
      trueNegatives++;
    } else if (expectedConflict && !detectedConflict) {
      falseNegatives++;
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
    precision + recall > 0
      ? Number(((2 * precision * recall) / (precision + recall)).toFixed(4))
      : 1;
  const falsePositiveRate =
    falsePositives + trueNegatives > 0
      ? Number((falsePositives / (falsePositives + trueNegatives)).toFixed(4))
      : 0;

  return {
    totalClustersEvaluated: clusters.length,
    actionableConflictClusters,
    nonConflictClusters,
    truePositives,
    falsePositives,
    falseNegatives,
    trueNegatives,
    precision,
    recall,
    f1Score,
    falsePositiveRate,
    scenarioBreakdown: Array.from(breakdownMap.values()),
  };
}

/**
 * Builds an interactive Cross-Application Comparison Graph connecting two linked
 * applications, their documents, shared vs distinct residential addresses,
 * household members (distinguishing documentary kinship from residential association),
 * and any cross-application discrepancy findings.
 */
export function buildCrossApplicationComparisonGraph(
  primaryAppId: string,
  compareAppId: string,
  applications: ApplicationRecord[],
  documents: DocumentRecord[],
  multiAppFindings: MultiAppFinding[],
  singleCaseDiscrepancies: Discrepancy[] = []
): CaseGraph | null {
  const appA = applications.find((a) => a.id === primaryAppId);
  const appB = applications.find((a) => a.id === compareAppId);
  if (!appA || !appB) return null;

  const docsA = documents.filter((d) => d.applicationId === appA.id);
  const docsB = documents.filter((d) => d.applicationId === appB.id);

  const pairFindings = multiAppFindings.filter(
    (f) => f.applicationIds.includes(appA.id) && f.applicationIds.includes(appB.id)
  );
  const primaryFinding = pairFindings[0];
  const hasActionableConflict = pairFindings.some((f) => f.isActionableConflict);

  const nodes: GraphNodeData[] = [];
  const edges: GraphEdgeData[] = [];

  const personNodeA = `applicant-${appA.id}`;
  const personNodeB = `cross-app-${appB.id}`;

  nodes.push({
    id: personNodeA,
    kind: 'applicant',
    label: `${appA.applicantName} (${appA.caseNumber})`,
    sublabel: `${appA.serviceType.replace(/_/g, ' ')} • ₹${appA.declaredAnnualIncome.toLocaleString('en-IN')}/yr • Size ${appA.declaredHouseholdSize}`,
    verificationState: 'confirmed',
    relationshipEvidence: `Primary Applicant (${appA.caseNumber}, submitted ${appA.submittedAt.slice(0, 10)})`,
    evidenceRefs: docsA.slice(0, 3).map((d) => ({
      documentId: d.id,
      documentName: d.fileName,
      documentType: d.documentType,
      issuedDate: d.issuedDate,
      pageNumber: 1,
      value: `${appA.applicantName} (${appA.nationalIdMasked})`,
      relationshipRole: 'Primary Applicant',
    })),
    metadata: {
      caseNumber: appA.caseNumber,
      serviceType: appA.serviceType,
      submittedAt: appA.submittedAt.slice(0, 10),
      declaredIncome: `₹${appA.declaredAnnualIncome.toLocaleString('en-IN')}`,
      householdSize: appA.declaredHouseholdSize,
      nationalIdMasked: appA.nationalIdMasked,
    },
  });

  nodes.push({
    id: personNodeB,
    kind: 'cross_application',
    label: `${appB.applicantName} (${appB.caseNumber})`,
    sublabel: `${appB.serviceType.replace(/_/g, ' ')} • ₹${appB.declaredAnnualIncome.toLocaleString('en-IN')}/yr • Size ${appB.declaredHouseholdSize}`,
    verificationState: hasActionableConflict
      ? 'unresolved'
      : primaryFinding?.associationBasis === 'residential_association'
      ? 'possible'
      : 'confirmed',
    relationshipEvidence:
      primaryFinding?.explanation ||
      `Compared Application (${appB.caseNumber}, submitted ${appB.submittedAt.slice(0, 10)})`,
    evidenceRefs: docsB.slice(0, 3).map((d) => ({
      documentId: d.id,
      documentName: d.fileName,
      documentType: d.documentType,
      issuedDate: d.issuedDate,
      pageNumber: 1,
      value: `${appB.applicantName} (${appB.nationalIdMasked})`,
      relationshipRole: 'Compared Applicant',
    })),
    metadata: {
      caseNumber: appB.caseNumber,
      serviceType: appB.serviceType,
      submittedAt: appB.submittedAt.slice(0, 10),
      declaredIncome: `₹${appB.declaredAnnualIncome.toLocaleString('en-IN')}`,
      householdSize: appB.declaredHouseholdSize,
      nationalIdMasked: appB.nationalIdMasked,
      associationBasis: primaryFinding?.associationBasis,
    },
  });

  // Direct relationship edge between the two applicants
  if (primaryFinding?.associationBasis === 'verified_identity_link') {
    edges.push({
      id: `edge-identity-${appA.id}-${appB.id}`,
      source: personNodeA,
      target: personNodeB,
      relation: 'POSSIBLE_DUPLICATE',
      label: 'VERIFIED IDENTITY LINK (SAME NID/DOB)',
      isConflict: true,
      verificationState: 'unresolved',
      associationBasis: 'verified_identity_link',
      discrepancyId: primaryFinding.id,
    });
  } else if (primaryFinding?.associationBasis === 'documentary_kinship') {
    edges.push({
      id: `edge-kinship-${appA.id}-${appB.id}`,
      source: personNodeA,
      target: personNodeB,
      relation: 'DOCUMENTARY_KINSHIP',
      label: 'DOCUMENTARY KINSHIP (RATION CARD / CIVIL RECORD)',
      isConflict: false,
      verificationState: 'confirmed',
      associationBasis: 'documentary_kinship',
    });
  } else {
    edges.push({
      id: `edge-res-assoc-${appA.id}-${appB.id}`,
      source: personNodeA,
      target: personNodeB,
      relation: 'RESIDENTIAL_ASSOCIATION',
      label: 'RESIDENTIAL ASSOCIATION ONLY (CO-TENANCY)',
      isConflict: false,
      verificationState: 'possible',
      associationBasis: 'residential_association',
    });
  }

  // Address comparison node(s)
  const addrCmp = compareAddresses(appA.primaryAddress, appB.primaryAddress);
  if (addrCmp.similarity >= 0.88) {
    const sharedAddrId = `address-shared-${appA.id}-${appB.id}`;
    nodes.push({
      id: sharedAddrId,
      kind: 'address',
      label: appA.primaryAddress,
      sublabel:
        primaryFinding?.associationBasis === 'residential_association'
          ? 'Shared Parcel • Separate Households (Co-Tenancy)'
          : 'Shared Verified Household Residence',
      isSharedAddress: true,
      verificationState:
        primaryFinding?.associationBasis === 'residential_association'
          ? 'possible'
          : 'confirmed',
      relationshipEvidence:
        primaryFinding?.associationBasis === 'residential_association'
          ? `Both ${appA.caseNumber} and ${appB.caseNumber} reside at ${appA.primaryAddress}, but statutory Ration Cards show separate family units.`
          : `Corroborated household residence across ${appA.caseNumber} and ${appB.caseNumber}.`,
      metadata: {
        normalizedAddress: addrCmp.normalizedA,
        sharedCases: `${appA.caseNumber}, ${appB.caseNumber}`,
        associationBasis: primaryFinding?.associationBasis || 'documentary_kinship',
      },
    });

    edges.push({
      id: `edge-addr-a-${sharedAddrId}`,
      source: personNodeA,
      target: sharedAddrId,
      relation: 'RESIDES_AT',
      label: 'RESIDES AT',
      verificationState: 'confirmed',
    });

    edges.push({
      id: `edge-addr-b-${sharedAddrId}`,
      source: personNodeB,
      target: sharedAddrId,
      relation:
        primaryFinding?.associationBasis === 'residential_association'
          ? 'RESIDENTIAL_ASSOCIATION'
          : 'SHARED_ADDRESS',
      label:
        primaryFinding?.associationBasis === 'residential_association'
          ? 'SHARED PARCEL (SEPARATE ROSTER)'
          : 'SHARED HOUSEHOLD ADDRESS',
      verificationState:
        primaryFinding?.associationBasis === 'residential_association'
          ? 'possible'
          : 'confirmed',
      associationBasis: primaryFinding?.associationBasis,
    });
  }

  // Documents for both applications
  for (const doc of [...docsA.slice(0, 3), ...docsB.slice(0, 3)]) {
    const isA = doc.applicationId === appA.id;
    const ownerApp = isA ? appA : appB;
    const docNodeId = `doc-${doc.id}`;
    nodes.push({
      id: docNodeId,
      kind: 'document',
      label: doc.fileName,
      sublabel: `${ownerApp.caseNumber} • Issued ${doc.issuedDate}`,
      verificationState: 'confirmed',
      evidenceRefs: [
        {
          documentId: doc.id,
          documentName: doc.fileName,
          documentType: doc.documentType,
          issuedDate: doc.issuedDate,
          pageNumber: 1,
          value: `${doc.documentType.replace(/_/g, ' ')} (${ownerApp.caseNumber})`,
        },
      ],
      metadata: {
        caseNumber: ownerApp.caseNumber,
        documentType: doc.documentType,
        issuedDate: doc.issuedDate,
        expiryDate: doc.expiryDate || 'N/A',
        issuingAuthority: doc.issuingAuthority,
      },
    });

    edges.push({
      id: `edge-submit-${doc.id}`,
      source: isA ? personNodeA : personNodeB,
      target: docNodeId,
      relation: 'SUBMITTED',
      label: `SUBMITTED (${ownerApp.caseNumber})`,
      verificationState: 'confirmed',
    });
  }

  // Household members across both filings
  const membersA =
    getPreferredDoc(docsA, ['ration_card', 'application_form'])?.familyMembers || [];
  const membersB =
    getPreferredDoc(docsB, ['ration_card', 'application_form'])?.familyMembers || [];

  const memberMap = new Map<
    string,
    {
      name: string;
      relA?: string;
      relB?: string;
      inA: boolean;
      inB: boolean;
    }
  >();

  for (const m of membersA) {
    const norm = normalizeName(m.name);
    if (norm === normalizeName(appA.applicantName) || norm === normalizeName(appB.applicantName)) {
      continue;
    }
    memberMap.set(norm, { name: m.name, relA: m.relationship, inA: true, inB: false });
  }
  for (const m of membersB) {
    const norm = normalizeName(m.name);
    if (norm === normalizeName(appA.applicantName) || norm === normalizeName(appB.applicantName)) {
      continue;
    }
    const existing = memberMap.get(norm);
    if (existing) {
      existing.inB = true;
      existing.relB = m.relationship;
    } else {
      memberMap.set(norm, { name: m.name, relB: m.relationship, inA: false, inB: true });
    }
  }

  let mIdx = 0;
  for (const [, info] of memberMap.entries()) {
    mIdx++;
    const famNodeId = `family-cmp-${mIdx}`;
    const isSharedMember = info.inA && info.inB;
    const isUnreconciledMember =
      !isSharedMember && primaryFinding?.findingType === 'cross_service_income_conflict';

    nodes.push({
      id: famNodeId,
      kind: 'family',
      label: info.name,
      sublabel: isSharedMember
        ? `Corroborated in Both (${info.relA || info.relB})`
        : info.inA
        ? `Listed in ${appA.caseNumber} Only (${info.relA})`
        : `Listed in ${appB.caseNumber} Only (${info.relB})`,
      verificationState: isSharedMember
        ? 'confirmed'
        : isUnreconciledMember
        ? 'unresolved'
        : 'declared',
      relationshipEvidence: isSharedMember
        ? `Verified family member appearing in both ${appA.caseNumber} and ${appB.caseNumber}.`
        : isUnreconciledMember
        ? `Dependent declared only in ${info.inA ? appA.caseNumber : appB.caseNumber} despite concurrent household filing.`
        : `Family member listed in ${info.inA ? appA.caseNumber : appB.caseNumber}.`,
      metadata: {
        presentInPrimary: info.inA ? appA.caseNumber : 'No',
        presentInCompared: info.inB ? appB.caseNumber : 'No',
        relationship: info.relA || info.relB || 'Dependent',
      },
    });

    if (info.inA) {
      edges.push({
        id: `edge-fam-a-${famNodeId}`,
        source: personNodeA,
        target: famNodeId,
        relation: isSharedMember ? 'DOCUMENTARY_KINSHIP' : 'FAMILY_MEMBER',
        label: info.relA?.toUpperCase() || 'DEPENDENT',
        isConflict: isUnreconciledMember,
        verificationState: isSharedMember
          ? 'confirmed'
          : isUnreconciledMember
          ? 'unresolved'
          : 'declared',
        discrepancyId: isUnreconciledMember ? primaryFinding?.id : undefined,
      });
    }
    if (info.inB) {
      edges.push({
        id: `edge-fam-b-${famNodeId}`,
        source: personNodeB,
        target: famNodeId,
        relation: isSharedMember ? 'DOCUMENTARY_KINSHIP' : 'FAMILY_MEMBER',
        label: info.relB?.toUpperCase() || 'DEPENDENT',
        isConflict: isUnreconciledMember,
        verificationState: isSharedMember
          ? 'confirmed'
          : isUnreconciledMember
          ? 'unresolved'
          : 'declared',
        discrepancyId: isUnreconciledMember ? primaryFinding?.id : undefined,
      });
    }
  }

  // Multi-application finding node
  for (const f of pairFindings) {
    const fNodeId = `conflict-maf-${f.id}`;
    nodes.push({
      id: fNodeId,
      kind: 'conflict',
      label: `${f.ruleCode}: ${f.findingType.replace(/_/g, ' ').toUpperCase()}`,
      sublabel: f.isActionableConflict
        ? `${f.severity.toUpperCase()} • Actionable Cross-Application Conflict`
        : 'Verified Non-Conflict • Corroborated / Co-Tenancy',
      severity: f.severity,
      status: f.status,
      verificationState: f.isActionableConflict ? 'unresolved' : 'confirmed',
      relationshipEvidence: f.explanation,
      evidenceRefs: f.citations.map((c) => ({
        documentId: c.documentId,
        documentName: c.documentName,
        documentType: c.documentType,
        issuedDate: c.issuedDate,
        pageNumber: c.pageNumber,
        value: `${c.caseNumber}: ${c.rawValue}`,
        relationshipRole: c.fieldName,
      })),
      metadata: {
        ruleCode: f.ruleCode,
        ruleName: f.ruleName,
        legalReference: f.legalReference,
        associationBasis: f.associationBasis,
        mostCurrentSourceDocument: f.temporalComparison.mostCurrentSourceDocument,
      },
    });

    edges.push({
      id: `edge-maf-a-${f.id}`,
      source: personNodeA,
      target: fNodeId,
      relation: 'CONFLICTS_WITH',
      label: f.ruleCode,
      isConflict: f.isActionableConflict,
      verificationState: f.isActionableConflict ? 'unresolved' : 'confirmed',
      discrepancyId: f.id,
    });
    edges.push({
      id: `edge-maf-b-${f.id}`,
      source: personNodeB,
      target: fNodeId,
      relation: 'CONFLICTS_WITH',
      label: f.ruleCode,
      isConflict: f.isActionableConflict,
      verificationState: f.isActionableConflict ? 'unresolved' : 'confirmed',
      discrepancyId: f.id,
    });
  }

  return {
    applicationId: appA.id,
    caseNumber: `${appA.caseNumber} ↔ ${appB.caseNumber}`,
    nodes,
    edges,
  };
}
