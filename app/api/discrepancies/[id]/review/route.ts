import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest, hasRole } from '@/lib/auth';
import { reviewDiscrepancyInStore } from '@/lib/store';
import { resolveDiscrepancySchema } from '@/lib/types';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!hasRole(user, ['admin', 'senior_officer', 'officer'])) {
    return NextResponse.json(
      { error: 'Forbidden: Auditors cannot adjudicate discrepancies' },
      { status: 403 }
    );
  }

  const { id } = await context.params;
  try {
    const body = await req.json();
    const parsed = resolveDiscrepancySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid review action', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const updated = reviewDiscrepancyInStore(
      id,
      parsed.data.action,
      parsed.data.notes,
      user
    );
    return NextResponse.json({ discrepancy: updated });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to record officer action';
    return NextResponse.json(
      { error: message },
      { status: message.includes('not found') ? 404 : 500 }
    );
  }
}
