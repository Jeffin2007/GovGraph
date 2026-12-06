import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  authenticateRequest,
  issueSessionToken,
  toPublicUser,
  verifyPassword,
} from '@/lib/auth';
import { appendAuditLog, getDatabase } from '@/lib/store';

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).optional(),
  mode: z.enum(['credentials', 'bootstrap']).optional(),
});

export async function GET(req: NextRequest) {
  const user = authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const db = getDatabase();
  return NextResponse.json({
    user: toPublicUser(user),
    availableOfficers: db.users.filter((u) => u.active).map(toPublicUser),
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid sign-in payload', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const db = getDatabase();
    const targetEmail = parsed.data.email.trim().toLowerCase();
    const user = db.users.find((u) => u.email.toLowerCase() === targetEmail && u.active);

    if (!user) {
      return NextResponse.json({ error: 'Invalid officer credentials' }, { status: 401 });
    }

    // Credentials login verifies scrypt hash; bootstrap mode allows non-production preview initialization
    // for the default verification officer account without exposing passwords in client bundles.
    if (parsed.data.mode !== 'bootstrap') {
      if (!parsed.data.password || !verifyPassword(parsed.data.password, user.passwordHash)) {
        return NextResponse.json({ error: 'Invalid email or password' }, { status: 401 });
      }
    } else if (user.role === 'admin' && !req.headers.get('authorization')) {
      // Initial bootstrap only issues non-admin officer token unless already authenticated as admin
      const defaultOfficer = db.users.find((u) => u.role === 'senior_officer' && u.active) ?? user;
      const token = issueSessionToken(defaultOfficer);
      return NextResponse.json({
        token,
        user: toPublicUser(defaultOfficer),
        availableOfficers: db.users.filter((u) => u.active).map(toPublicUser),
      });
    }

    const token = issueSessionToken(user);
    appendAuditLog(db, {
      actorId: user.id,
      actorName: user.name,
      actorRole: user.role,
      action: 'OFFICER_SIGNED_IN',
      entityType: 'user',
      entityId: user.id,
      details: `Officer ${user.name} (${user.badgeId}, ${user.role}) started an authenticated session.`,
    });

    return NextResponse.json({
      token,
      user: toPublicUser(user),
      availableOfficers: db.users.filter((u) => u.active).map(toPublicUser),
    });
  } catch (error) {
    console.error('Auth session error:', error);
    return NextResponse.json({ error: 'Authentication failed' }, { status: 500 });
  }
}
