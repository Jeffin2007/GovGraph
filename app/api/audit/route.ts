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
  const action = searchParams.get('action') ?? 'all';
  const entityType = searchParams.get('entityType') ?? 'all';
  const q = (searchParams.get('q') ?? '').trim().toLowerCase();
  const limit = Math.min(Number(searchParams.get('limit') ?? '200'), 500);

  const filtered = db.auditLogs
    .filter((entry) => {
      if (action !== 'all' && entry.action !== action) return false;
      if (entityType !== 'all' && entry.entityType !== entityType) return false;
      if (q) {
        const hay = `${entry.actorName} ${entry.action} ${entry.details} ${entry.caseNumber ?? ''} ${entry.entityId}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .slice(0, limit);

  return NextResponse.json({
    logs: filtered,
    totalCount: db.auditLogs.length,
  });
}
