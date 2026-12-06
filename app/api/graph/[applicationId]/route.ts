import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { getCaseGraphFromStore, getDatabase } from '@/lib/store';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ applicationId: string }> }
) {
  const user = authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { applicationId } = await context.params;
  const graph = getCaseGraphFromStore(applicationId);
  if (!graph) {
    return NextResponse.json({ error: 'Case graph not found' }, { status: 404 });
  }

  const db = getDatabase();
  const application = db.applications.find((a) => a.id === applicationId);
  const discrepancies = db.discrepancies.filter((d) => d.applicationId === applicationId);

  const householdNodes = graph.nodes.filter(
    (n) =>
      n.kind === 'family' ||
      n.kind === 'address' ||
      n.kind === 'cross_application' ||
      n.kind === 'duplicate_candidate'
  );

  return NextResponse.json({
    graph,
    application,
    discrepancies,
    summary: {
      nodeCount: graph.nodes.length,
      edgeCount: graph.edges.length,
      conflictCount: graph.nodes.filter((n) => n.kind === 'conflict').length,
      documentCount: graph.nodes.filter((n) => n.kind === 'document').length,
      confirmedCount: householdNodes.filter((n) => n.verificationState === 'confirmed').length,
      declaredCount: householdNodes.filter((n) => n.verificationState === 'declared').length,
      possibleCount: householdNodes.filter((n) => n.verificationState === 'possible').length,
      unresolvedCount: householdNodes.filter((n) => n.verificationState === 'unresolved').length,
      sharedAddressCount: graph.nodes.filter((n) => n.kind === 'address' && n.isSharedAddress).length,
      crossApplicationCount: (graph.crossApplications ?? []).length,
    },
  });
}
