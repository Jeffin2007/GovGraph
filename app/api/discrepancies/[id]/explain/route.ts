import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { getDatabase, saveDiscrepancyAiSummary } from '@/lib/store';
import { generateDiscrepancyBrief } from '@/lib/gemini-extractor';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await context.params;
  const db = getDatabase();
  const disc = db.discrepancies.find((d) => d.id === id);
  if (!disc) {
    return NextResponse.json({ error: 'Discrepancy not found' }, { status: 404 });
  }

  try {
    const brief = await generateDiscrepancyBrief(disc);
    const updated = saveDiscrepancyAiSummary(disc.id, brief);
    return NextResponse.json({ discrepancy: updated, brief });
  } catch (error) {
    console.error('Discrepancy explanation generation failed:', error);
    return NextResponse.json(
      { error: 'Unable to generate explanation brief right now' },
      { status: 500 }
    );
  }
}
