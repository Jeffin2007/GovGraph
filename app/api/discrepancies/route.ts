import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { getDatabase } from '@/lib/store';

export async function GET(req: NextRequest) {
  const user = authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const db = getDatabase();
  const { searchParams } = new URL(req.url);
  const type = searchParams.get('type') ?? 'all';
  const severity = searchParams.get('severity') ?? 'all';
  const status = searchParams.get('status') ?? 'all';
  const applicationId = searchParams.get('applicationId') ?? 'all';
  const q = (searchParams.get('q') ?? '').trim().toLowerCase();

  const severityOrder: Record<string, number> = {
    critical: 0,
    high: 1,
    medium: 2,
    low: 3,
  };

  const filtered = db.discrepancies
    .filter((d) => {
      if (type !== 'all' && d.type !== type) return false;
      if (severity !== 'all' && d.severity !== severity) return false;
      if (status !== 'all' && d.status !== status) return false;
      if (applicationId !== 'all' && d.applicationId !== applicationId) return false;
      if (q) {
        const hay = `${d.caseNumber} ${d.applicantName} ${d.ruleCode} ${d.ruleName} ${d.explanation} ${d.type}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => (severityOrder[a.severity] ?? 9) - (severityOrder[b.severity] ?? 9));

  return NextResponse.json({
    discrepancies: filtered,
    totalCount: db.discrepancies.length,
    filteredCount: filtered.length,
  });
}
