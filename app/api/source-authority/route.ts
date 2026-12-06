import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticateRequest, hasRole } from '@/lib/auth';
import {
  getSourceAuthorityPoliciesFromStore,
  updateSourceAuthorityPolicyInStore,
} from '@/lib/store';

const SourceAuthorityEntrySchema = z.object({
  documentType: z.enum([
    'identity_card',
    'income_certificate',
    'residence_proof',
    'ration_card',
    'application_form',
    'birth_certificate',
    'tax_return',
    'utility_bill',
  ]),
  tier: z.enum(['authoritative', 'corroborating', 'declared', 'unverified']),
  rank: z.number().int().min(1).max(20),
  validityDays: z.number().int().min(0).max(36500),
  amendable: z.boolean(),
  authorityBasis: z.string().min(3).max(240),
});

const PatchPolicySchema = z.object({
  serviceType: z.enum([
    'ration_card',
    'housing_assistance',
    'social_pension',
    'income_certificate',
    'disability_benefit',
  ]),
  entries: z.array(SourceAuthorityEntrySchema).min(1).max(12),
});

export async function GET(req: NextRequest) {
  const user = authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const policies = getSourceAuthorityPoliciesFromStore();
  return NextResponse.json({ policies });
}

export async function PATCH(req: NextRequest) {
  const user = authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!hasRole(user, ['admin', 'senior_officer'])) {
    return NextResponse.json(
      { error: 'Forbidden: Only Senior Officers or Administrators can modify source-authority hierarchies' },
      { status: 403 }
    );
  }

  try {
    const body = await req.json();
    const parsed = PatchPolicySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid source-authority hierarchy payload', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const policies = updateSourceAuthorityPolicyInStore(
      parsed.data.serviceType,
      parsed.data.entries,
      user
    );

    return NextResponse.json({ policies });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to update source authority policy' },
      { status: 500 }
    );
  }
}
