import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest, hasRole } from '@/lib/auth';
import { updateRuleInStore } from '@/lib/store';
import { updateRuleSchema } from '@/lib/types';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!hasRole(user, ['admin', 'senior_officer'])) {
    return NextResponse.json(
      { error: 'Forbidden: Only Senior Officers or Administrators can modify verification rules' },
      { status: 403 }
    );
  }

  const { id } = await context.params;
  try {
    const body = await req.json();
    const parsed = updateRuleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid rule update', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const rule = updateRuleInStore(id, parsed.data, user);
    return NextResponse.json({ rule });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to update rule';
    return NextResponse.json(
      { error: message },
      { status: message.includes('not found') ? 404 : 500 }
    );
  }
}
