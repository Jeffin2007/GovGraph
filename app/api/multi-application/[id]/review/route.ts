import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest, hasRole } from '@/lib/auth';
import { reviewMultiAppFindingInStore } from '@/lib/store';
import { resolveDiscrepancySchema, StatutoryPurpose } from '@/lib/types';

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
      { error: 'Forbidden: Auditors cannot adjudicate multi-application findings' },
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

    const purpose: StatutoryPurpose =
      parsed.data.purpose ?? 'cross_scheme_eligibility_reconciliation';

    const updated = reviewMultiAppFindingInStore(
      id,
      parsed.data.action,
      parsed.data.notes,
      purpose,
      user
    );
    return NextResponse.json({ finding: updated });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Failed to record multi-application adjudication';
    return NextResponse.json(
      { error: message },
      { status: message.includes('not found') ? 404 : 500 }
    );
  }
}
