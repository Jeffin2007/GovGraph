import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { getMultiApplicationIntelligenceFromStore } from '@/lib/store';
import { StatutoryPurpose } from '@/lib/types';

const VALID_PURPOSES = new Set<StatutoryPurpose>([
  'cross_scheme_eligibility_reconciliation',
  'duplicate_subsidy_screening',
  'household_dependency_verification',
  'periodic_statutory_audit',
]);

export async function GET(req: NextRequest) {
  const user = authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const rawPurpose = (searchParams.get('purpose') ??
    'cross_scheme_eligibility_reconciliation') as StatutoryPurpose;
  const purpose: StatutoryPurpose = VALID_PURPOSES.has(rawPurpose)
    ? rawPurpose
    : 'cross_scheme_eligibility_reconciliation';

  const compareAppA = searchParams.get('compareAppA') ?? undefined;
  const compareAppB = searchParams.get('compareAppB') ?? undefined;
  const logView =
    searchParams.get('logView') === 'true' || Boolean(compareAppA && compareAppB);

  const result = getMultiApplicationIntelligenceFromStore({
    purpose,
    actor: user,
    logView,
    compareAppA,
    compareAppB,
  });

  return NextResponse.json({
    ...result,
    purposeLogged: purpose,
  });
}
