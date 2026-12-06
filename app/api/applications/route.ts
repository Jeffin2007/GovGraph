import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest, hasRole } from '@/lib/auth';
import { createApplicationInStore, getDatabase } from '@/lib/store';
import { createApplicationSchema } from '@/lib/types';

export async function GET(req: NextRequest) {
  const user = authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const db = getDatabase();
  const { searchParams } = new URL(req.url);
  const q = (searchParams.get('q') ?? '').trim().toLowerCase();
  const status = searchParams.get('status') ?? 'all';
  const serviceType = searchParams.get('serviceType') ?? 'all';
  const risk = searchParams.get('risk') ?? 'all';

  const enriched = db.applications.map((app) => {
    const docs = db.documents.filter((d) => d.applicationId === app.id);
    const discs = db.discrepancies.filter((d) => d.applicationId === app.id);
    const openDiscrepancies = discs.filter(
      (d) => d.status !== 'resolved' && d.status !== 'accepted_explanation'
    );
    const highestSeverity = openDiscrepancies.some((d) => d.severity === 'critical')
      ? 'critical'
      : openDiscrepancies.some((d) => d.severity === 'high')
      ? 'high'
      : openDiscrepancies.some((d) => d.severity === 'medium')
      ? 'medium'
      : openDiscrepancies.length > 0
      ? 'low'
      : 'none';

    return {
      ...app,
      documentCount: docs.length,
      totalDiscrepancyCount: discs.length,
      openDiscrepancyCount: openDiscrepancies.length,
      highestSeverity,
    };
  });

  const filtered = enriched.filter((item) => {
    if (status !== 'all' && item.status !== status) return false;
    if (serviceType !== 'all' && item.serviceType !== serviceType) return false;
    if (risk === 'flagged' && item.openDiscrepancyCount === 0) return false;
    if (risk === 'critical' && item.highestSeverity !== 'critical') return false;
    if (risk === 'clean' && item.openDiscrepancyCount > 0) return false;
    if (q) {
      const hay = `${item.caseNumber} ${item.applicantName} ${item.district} ${item.nationalIdMasked} ${item.primaryAddress}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return NextResponse.json({
    applications: filtered,
    totalCount: db.applications.length,
    filteredCount: filtered.length,
  });
}

export async function POST(req: NextRequest) {
  const user = authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!hasRole(user, ['admin', 'senior_officer', 'officer'])) {
    return NextResponse.json(
      { error: 'Forbidden: Auditors have read-only access' },
      { status: 403 }
    );
  }

  try {
    const body = await req.json();
    const parsed = createApplicationSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const app = createApplicationInStore(parsed.data, user);
    return NextResponse.json({ application: app }, { status: 201 });
  } catch (error) {
    console.error('Create application error:', error);
    return NextResponse.json({ error: 'Failed to create application' }, { status: 500 });
  }
}
