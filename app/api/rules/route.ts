import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest, hasRole } from '@/lib/auth';
import { createRuleInStore, getDatabase } from '@/lib/store';
import { createRuleSchema } from '@/lib/types';

export async function GET(req: NextRequest) {
  const user = authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const db = getDatabase();
  return NextResponse.json({ rules: db.rules });
}

export async function POST(req: NextRequest) {
  const user = authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!hasRole(user, ['admin', 'senior_officer'])) {
    return NextResponse.json(
      { error: 'Forbidden: Only Senior Officers or Administrators can add verification rules' },
      { status: 403 }
    );
  }

  try {
    const body = await req.json();
    const parsed = createRuleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid rule definition', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const rule = createRuleInStore(parsed.data, user);
    return NextResponse.json({ rule }, { status: 201 });
  } catch (error) {
    console.error('Create rule error:', error);
    return NextResponse.json({ error: 'Failed to create rule' }, { status: 500 });
  }
}
