import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticateRequest, hasRole, toPublicUser } from '@/lib/auth';
import {
  getDatabase,
  getEvaluationMetricsFromStore,
  resetSeedDatabase,
  updateSettingsInStore,
  updateUserRoleInStore,
} from '@/lib/store';

const settingsPatchSchema = z.object({
  settings: z
    .object({
      agencyName: z.string().trim().min(3).max(120).optional(),
      jurisdiction: z.string().trim().min(2).max(120).optional(),
      ocrEngine: z
        .enum(['Structured Text + PDF Parser', 'Deterministic Field Extractor', 'Hybrid Vision + Deterministic'])
        .optional(),
      nameSimilarityThreshold: z.number().min(0.5).max(1).optional(),
      addressSimilarityThreshold: z.number().min(0.4).max(1).optional(),
      incomeVarianceTolerancePct: z.number().min(1).max(50).optional(),
      recordStalenessDays: z.number().int().min(30).max(1825).optional(),
      enableLlmExplanations: z.boolean().optional(),
      requireDualSignoffCritical: z.boolean().optional(),
      retentionDays: z.number().int().min(365).max(3650).optional(),
    })
    .optional(),
  userRoleUpdate: z
    .object({
      userId: z.string().min(1),
      role: z.enum(['admin', 'senior_officer', 'officer', 'auditor']),
      active: z.boolean().optional(),
    })
    .optional(),
});

export async function GET(req: NextRequest) {
  const user = authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const db = getDatabase();
  const evaluation = getEvaluationMetricsFromStore();

  return NextResponse.json({
    settings: db.settings,
    users: db.users.map(toPublicUser),
    currentUser: toPublicUser(user),
    evaluation,
    datasetStats: {
      seededAt: db.seededAt,
      applicationsCount: db.applications.length,
      documentsCount: db.documents.length,
      discrepanciesCount: db.discrepancies.length,
      rulesCount: db.rules.length,
    },
  });
}

export async function PATCH(req: NextRequest) {
  const user = authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!hasRole(user, ['admin', 'senior_officer'])) {
    return NextResponse.json(
      { error: 'Forbidden: Only Senior Officers or Administrators can modify configuration' },
      { status: 403 }
    );
  }

  try {
    const body = await req.json();
    const parsed = settingsPatchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid settings update', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    let updatedSettings = getDatabase().settings;
    if (parsed.data.settings) {
      updatedSettings = updateSettingsInStore(parsed.data.settings, user);
    }
    if (parsed.data.userRoleUpdate) {
      if (!hasRole(user, ['admin'])) {
        return NextResponse.json(
          { error: 'Forbidden: Only Administrators can change officer roles' },
          { status: 403 }
        );
      }
      updateUserRoleInStore(
        parsed.data.userRoleUpdate.userId,
        parsed.data.userRoleUpdate.role,
        parsed.data.userRoleUpdate.active,
        user
      );
    }

    const db = getDatabase();
    return NextResponse.json({
      settings: updatedSettings,
      users: db.users.map(toPublicUser),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to update settings';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const user = authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!hasRole(user, ['admin', 'senior_officer'])) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = (await req.json().catch(() => ({}))) as { action?: string };
  if (body.action === 'reset_seed') {
    const db = resetSeedDatabase();
    return NextResponse.json({
      message: 'Case workspace reset to GG-2026-1035 baseline',
      applicationsCount: db.applications.length,
      evaluation: getEvaluationMetricsFromStore(),
    });
  }

  return NextResponse.json({ evaluation: getEvaluationMetricsFromStore() });
}
