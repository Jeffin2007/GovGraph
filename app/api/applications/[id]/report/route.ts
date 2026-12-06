import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { generateCaseVerificationReportFromStore } from '@/lib/store';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await context.params;
  if (!id || id.length > 100) {
    return NextResponse.json({ error: 'Invalid application identifier' }, { status: 400 });
  }

  const report = generateCaseVerificationReportFromStore(id, user);
  if (!report) {
    return NextResponse.json({ error: 'Application dossier not found' }, { status: 404 });
  }

  return NextResponse.json({ report });
}
