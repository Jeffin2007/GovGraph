import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { getDatabase, getEvaluationMetricsFromStore } from '@/lib/store';
import { DiscrepancyType, ServiceType, Severity } from '@/lib/types';

export async function GET(req: NextRequest) {
  const user = authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const db = getDatabase();
  const totalApplications = db.applications.length;
  const totalDocuments = db.documents.length;
  const totalFactsExtracted = db.documents.reduce((sum, d) => sum + d.facts.length, 0);
  const totalDiscrepancies = db.discrepancies.length;
  const openDiscrepancies = db.discrepancies.filter(
    (d) => d.status === 'open' || d.status === 'clarification_requested' || d.status === 'field_verification'
  ).length;
  const pendingReviews = db.applications.filter(
    (a) =>
      a.status === 'pending_review' ||
      a.status === 'in_review' ||
      a.status === 'clarification_requested' ||
      a.status === 'field_verification'
  ).length;
  const verifiedApplications = db.applications.filter((a) => a.status === 'verified').length;

  const bySeverity: Record<Severity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
  };
  const byType: Record<DiscrepancyType, number> = {
    name_variation: 0,
    dob_conflict: 0,
    address_inconsistency: 0,
    income_mismatch: 0,
    family_composition_difference: 0,
    relationship_inconsistency: 0,
    outdated_record: 0,
    temporal_change: 0,
    missing_required_info: 0,
    possible_duplicate: 0,
  };

  for (const d of db.discrepancies) {
    bySeverity[d.severity] = (bySeverity[d.severity] ?? 0) + 1;
    byType[d.type] = (byType[d.type] ?? 0) + 1;
  }

  const byService: Record<ServiceType, { total: number; flagged: number }> = {
    ration_card: { total: 0, flagged: 0 },
    housing_assistance: { total: 0, flagged: 0 },
    social_pension: { total: 0, flagged: 0 },
    income_certificate: { total: 0, flagged: 0 },
    disability_benefit: { total: 0, flagged: 0 },
  };

  const flaggedAppIds = new Set(
    db.discrepancies.filter((d) => d.status === 'open' && d.type !== 'temporal_change').map((d) => d.applicationId)
  );
  for (const app of db.applications) {
    byService[app.serviceType].total++;
    if (flaggedAppIds.has(app.id)) {
      byService[app.serviceType].flagged++;
    }
  }

  const evaluation = getEvaluationMetricsFromStore();

  return NextResponse.json({
    kpis: {
      totalApplications,
      totalDocuments,
      totalFactsExtracted,
      totalDiscrepancies,
      openDiscrepancies,
      pendingReviews,
      verifiedApplications,
      activeRulesCount: db.rules.filter((r) => r.enabled).length,
    },
    bySeverity,
    byType,
    byService,
    evaluation,
    recentActivity: db.auditLogs.slice(0, 12),
    priorityCases: db.applications
      .map((app) => {
        const appDiscs = db.discrepancies.filter((d) => d.applicationId === app.id);
        const openCount = appDiscs.filter((d) => d.status === 'open').length;
        const hasCritical = appDiscs.some((d) => d.severity === 'critical' && d.status === 'open');
        return {
          ...app,
          documentCount: db.documents.filter((d) => d.applicationId === app.id).length,
          openDiscrepancyCount: openCount,
          hasCritical,
        };
      })
      .sort((a, b) => Number(b.hasCritical) - Number(a.hasCritical) || b.openDiscrepancyCount - a.openDiscrepancyCount)
      .slice(0, 8),
  });
}
