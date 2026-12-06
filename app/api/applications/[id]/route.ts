import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest, hasRole } from '@/lib/auth';
import {
  getDatabase,
  reverifyApplication,
  updateApplicationStatusInStore,
} from '@/lib/store';
import { updateApplicationStatusSchema } from '@/lib/types';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await context.params;
  const db = getDatabase();
  const application = db.applications.find((a) => a.id === id);
  if (!application) {
    return NextResponse.json({ error: 'Application not found' }, { status: 404 });
  }

  const documents = db.documents.filter((d) => d.applicationId === id);
  const discrepancies = db.discrepancies.filter((d) => d.applicationId === id);
  const auditLogs = db.auditLogs.filter((l) => l.applicationId === id).slice(0, 30);

  return NextResponse.json({
    application,
    documents,
    discrepancies,
    auditLogs,
  });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!hasRole(user, ['admin', 'senior_officer', 'officer'])) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { id } = await context.params;
  try {
    const body = await req.json();
    const parsed = updateApplicationStatusSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid status update', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const updated = updateApplicationStatusInStore(
      id,
      parsed.data.status,
      parsed.data.notes,
      user
    );
    return NextResponse.json({ application: updated });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to update application';
    return NextResponse.json(
      { error: message },
      { status: message.includes('not found') ? 404 : 500 }
    );
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!hasRole(user, ['admin', 'senior_officer', 'officer'])) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { id } = await context.params;
  try {
    const discrepancies = reverifyApplication(id, user);
    return NextResponse.json({ discrepancies, count: discrepancies.length });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Verification failed';
    return NextResponse.json(
      { error: message },
      { status: message.includes('not found') ? 404 : 500 }
    );
  }
}
