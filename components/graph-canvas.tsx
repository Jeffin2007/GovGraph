'use client';

import React, { useMemo } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  Node,
  Edge,
  MarkerType,
  Handle,
  Position,
  NodeProps,
} from '@xyflow/react';
import { CaseGraph, GraphEdgeData, GraphNodeData, VerificationState } from '@/lib/types';

type CustomNodeType = Node<{
  nodeData: GraphNodeData;
  selectedId: string | null;
  householdView: boolean;
  isHighlighted: boolean;
  isDimmed: boolean;
}>;

const KIND_STYLES: Record<
  GraphNodeData['kind'],
  { bg: string; border: string; headerBg: string; tag: string }
> = {
  applicant: {
    bg: '#FCFBF8',
    border: '#153B2F',
    headerBg: '#153B2F',
    tag: 'APPLICANT',
  },
  document: {
    bg: '#FCFBF8',
    border: '#3D3B37',
    headerBg: '#3D3B37',
    tag: 'DOCUMENT',
  },
  fact: {
    bg: '#F5F3EE',
    border: '#8E887E',
    headerBg: '#52504B',
    tag: 'EXTRACTED FACT',
  },
  address: {
    bg: '#E5EFEA',
    border: '#1B5E42',
    headerBg: '#1B5E42',
    tag: 'ADDRESS',
  },
  family: {
    bg: '#F5F3EE',
    border: '#1D5C4B',
    headerBg: '#1D5C4B',
    tag: 'HOUSEHOLD MEMBER',
  },
  conflict: {
    bg: '#F9EAE8',
    border: '#9E2A2B',
    headerBg: '#9E2A2B',
    tag: 'VERIFICATION FINDING',
  },
  duplicate_candidate: {
    bg: '#F7EFE2',
    border: '#9C5708',
    headerBg: '#9C5708',
    tag: 'CROSS-CASE CANDIDATE',
  },
  cross_application: {
    bg: '#EDEAE2',
    border: '#153B2F',
    headerBg: '#153B2F',
    tag: 'ASSOCIATED APPLICATION',
  },
};

const VERIFICATION_STATE_STYLES: Record<
  VerificationState,
  { bg: string; border: string; headerBg: string; label: string }
> = {
  confirmed: {
    bg: '#E5EFEA',
    border: '#1B5E42',
    headerBg: '#1B5E42',
    label: 'CONFIRMED',
  },
  declared: {
    bg: '#F5F3EE',
    border: '#1D5C4B',
    headerBg: '#1D5C4B',
    label: 'DECLARED',
  },
  possible: {
    bg: '#F7EFE2',
    border: '#9C5708',
    headerBg: '#9C5708',
    label: 'POSSIBLE',
  },
  unresolved: {
    bg: '#F9EAE8',
    border: '#9E2A2B',
    headerBg: '#822021',
    label: 'UNRESOLVED',
  },
};

function getNodeVisualStyle(
  nodeData: GraphNodeData,
  householdView: boolean
): { bg: string; border: string; headerBg: string; tag: string; indicator?: string } {
  const base = KIND_STYLES[nodeData.kind];
  const state = nodeData.verificationState;

  if (
    nodeData.kind === 'family' ||
    nodeData.kind === 'address' ||
    nodeData.kind === 'cross_application' ||
    nodeData.kind === 'duplicate_candidate'
  ) {
    if (state) {
      const stateStyle = VERIFICATION_STATE_STYLES[state];
      const kindNoun =
        nodeData.kind === 'family'
          ? 'RELATIONSHIP'
          : nodeData.kind === 'address'
          ? nodeData.isSharedAddress
            ? 'SHARED ADDRESS'
            : 'ADDRESS'
          : 'CROSS-CASE LINK';

      if (householdView || state === 'unresolved' || nodeData.isSharedAddress) {
        return {
          bg: stateStyle.bg,
          border: stateStyle.border,
          headerBg: stateStyle.headerBg,
          tag: `${stateStyle.label} ${kindNoun}`,
          indicator:
            nodeData.kind === 'address' && nodeData.isSharedAddress
              ? 'SHARED'
              : stateStyle.label,
        };
      }

      return {
        ...base,
        indicator: stateStyle.label,
      };
    }
  }

  if (nodeData.kind === 'conflict' && state === 'possible') {
    return {
      bg: '#F7EFE2',
      border: '#9C5708',
      headerBg: '#9C5708',
      tag: 'TEMPORAL TRANSITION',
    };
  }

  return base;
}

function EvidenceNode({ data }: NodeProps<CustomNodeType>) {
  const { nodeData, selectedId, householdView, isHighlighted, isDimmed } = data;
  const style = getNodeVisualStyle(nodeData, householdView);
  const isSelected = selectedId === nodeData.id;

  const docCount = nodeData.evidenceRefs?.length ?? 0;
  const crossAppCount = nodeData.associatedApplications?.length ?? 0;

  return (
    <div
      style={{
        backgroundColor: style.bg,
        borderColor: style.border,
        opacity: isDimmed ? 0.24 : 1,
        boxShadow: isSelected
          ? `0 0 0 2.5px ${style.border}, 0 4px 10px rgba(15,23,42,0.12)`
          : isHighlighted
          ? `0 0 0 1.5px ${style.border}`
          : '0 1px 2px rgba(15,23,42,0.06)',
      }}
      className="w-60 rounded-[2px] border overflow-hidden text-left transition-opacity duration-150"
    >
      <Handle type="target" position={Position.Left} className="!bg-[#7A766E] !w-2 !h-2" />
      <div
        style={{ backgroundColor: style.headerBg }}
        className="px-2.5 py-1 text-[10px] font-mono font-semibold text-[#FCFBF8] tracking-wide flex items-center justify-between gap-1"
      >
        <span className="truncate">{style.tag}</span>
        {nodeData.severity ? (
          <span className="shrink-0">{nodeData.severity.toUpperCase()}</span>
        ) : style.indicator ? (
          <span className="shrink-0 opacity-90">{style.indicator}</span>
        ) : null}
      </div>
      <div className="px-2.5 py-2 space-y-1">
        <div className="text-xs font-semibold text-[#161615] leading-snug line-clamp-2">
          {nodeData.label}
        </div>
        <div className="text-[11px] text-[#52504B] truncate">{nodeData.sublabel}</div>
        {householdView && (docCount > 0 || crossAppCount > 0) && (
          <div className="pt-1 border-t border-[#D6D1C5] flex items-center justify-between text-[10px] font-mono text-[#52504B]">
            <span>{docCount > 0 ? `${docCount} doc ref(s)` : 'Registry link'}</span>
            {crossAppCount > 0 && (
              <span className="text-[#9C5708] font-semibold">
                {crossAppCount} linked case(s)
              </span>
            )}
          </div>
        )}
      </div>
      <Handle type="source" position={Position.Right} className="!bg-[#7A766E] !w-2 !h-2" />
    </div>
  );
}

const nodeTypes = { evidence: EvidenceNode };

/**
 * Computes the focused evidence subgraph (nodes and edges) when an officer
 * selects a discrepancy/conflict node or a specific household member/address node.
 */
function computeFocusedEvidencePath(
  graph: CaseGraph,
  selectedNodeId: string | null,
  householdView: boolean
): { focusedNodes: Set<string>; focusedEdges: Set<string> } | null {
  if (!selectedNodeId) return null;
  const selectedNode = graph.nodes.find((n) => n.id === selectedNodeId);
  if (!selectedNode) return null;

  const applicantNode = graph.nodes.find((n) => n.kind === 'applicant');
  const focusedNodes = new Set<string>([selectedNode.id]);
  const focusedEdges = new Set<string>();

  if (applicantNode) {
    focusedNodes.add(applicantNode.id);
  }

  // Case 1: A Discrepancy / Conflict node is selected -> highlight only relevant nodes and edges
  if (selectedNode.kind === 'conflict') {
    const refDocIds = new Set(
      (selectedNode.evidenceRefs ?? []).map((r) => `doc:${r.documentId}`)
    );

    // Direct targets of the conflict node (fact, family member, address, or duplicate candidate)
    for (const edge of graph.edges) {
      if (edge.source === selectedNode.id || edge.target === selectedNode.id) {
        focusedEdges.add(edge.id);
        focusedNodes.add(edge.source);
        focusedNodes.add(edge.target);
      }
    }

    // Supporting documents for those conflicting targets
    for (const docNodeId of refDocIds) {
      focusedNodes.add(docNodeId);
    }

    for (const edge of graph.edges) {
      const connectsFocusedTargetAndDoc =
        (focusedNodes.has(edge.source) && focusedNodes.has(edge.target)) &&
        (edge.relation === 'CONTAINS_FACT' ||
          edge.relation === 'SUPPORTED_BY' ||
          edge.relation === 'SUBMITTED' ||
          edge.relation === 'FAMILY_MEMBER' ||
          edge.relation === 'RESIDES_AT' ||
          edge.relation === 'SHARED_ADDRESS' ||
          edge.relation === 'CROSS_APP_HOUSEHOLD');

      if (connectsFocusedTargetAndDoc) {
        focusedEdges.add(edge.id);
      }
    }

    return { focusedNodes, focusedEdges };
  }

  // Case 2: A Household Member, Address, or Cross-Application node is selected
  if (
    selectedNode.kind === 'family' ||
    selectedNode.kind === 'address' ||
    selectedNode.kind === 'cross_application' ||
    selectedNode.kind === 'duplicate_candidate'
  ) {
    for (const edge of graph.edges) {
      if (edge.source === selectedNode.id || edge.target === selectedNode.id) {
        focusedEdges.add(edge.id);
        focusedNodes.add(edge.source);
        focusedNodes.add(edge.target);
      }
    }
    // Also connect applicant -> supporting docs for this member/address
    for (const edge of graph.edges) {
      if (
        edge.relation === 'SUBMITTED' &&
        focusedNodes.has(edge.source) &&
        focusedNodes.has(edge.target)
      ) {
        focusedEdges.add(edge.id);
      }
    }
    return { focusedNodes, focusedEdges };
  }

  // Case 3: In Household Consistency View, de-emphasize non-household facts when applicant or doc is clicked
  if (householdView) {
    for (const node of graph.nodes) {
      if (
        node.kind === 'applicant' ||
        node.kind === 'family' ||
        node.kind === 'address' ||
        node.kind === 'document' ||
        node.kind === 'cross_application' ||
        node.kind === 'duplicate_candidate' ||
        (node.kind === 'fact' && node.metadata.fieldName === 'household_size') ||
        (node.kind === 'conflict' &&
          (node.metadata.type === 'relationship_inconsistency' ||
            node.metadata.type === 'family_composition_difference' ||
            node.metadata.type === 'address_inconsistency' ||
            node.metadata.type === 'temporal_change' ||
            node.metadata.type === 'possible_duplicate'))
      ) {
        focusedNodes.add(node.id);
      }
    }
    for (const edge of graph.edges) {
      if (focusedNodes.has(edge.source) && focusedNodes.has(edge.target)) {
        focusedEdges.add(edge.id);
      }
    }
    return { focusedNodes, focusedEdges };
  }

  return null;
}

function getEdgeStrokeStyle(
  edge: GraphEdgeData,
  householdView: boolean,
  isFocused: boolean
): { stroke: string; strokeWidth: number; dash?: string; labelFill: string } {
  const state = edge.verificationState;

  if (edge.isConflict || state === 'unresolved') {
    return {
      stroke: '#9E2A2B',
      strokeWidth: isFocused ? 2.4 : 1.9,
      dash: edge.relation === 'POSSIBLE_DUPLICATE' ? '5 4' : undefined,
      labelFill: '#822021',
    };
  }

  if (
    edge.relation === 'SHARED_ADDRESS' ||
    edge.relation === 'CROSS_APP_HOUSEHOLD' ||
    state === 'possible'
  ) {
    return {
      stroke: '#9C5708',
      strokeWidth: isFocused || householdView ? 2.1 : 1.5,
      dash: '5 3',
      labelFill: '#78350F',
    };
  }

  if (
    householdView &&
    (edge.relation === 'FAMILY_MEMBER' ||
      edge.relation === 'RESIDES_AT' ||
      edge.relation === 'SUPPORTED_BY')
  ) {
    if (state === 'confirmed') {
      return {
        stroke: '#1B5E42',
        strokeWidth: isFocused ? 2.2 : 1.75,
        labelFill: '#153B2F',
      };
    }
    return {
      stroke: '#1D5C4B',
      strokeWidth: isFocused ? 2.0 : 1.5,
      labelFill: '#153B2F',
    };
  }

  return {
    stroke: isFocused ? '#153B2F' : '#8E887E',
    strokeWidth: isFocused ? 1.85 : 1.25,
    labelFill: '#52504B',
  };
}

export function GraphCanvas({
  graph,
  visibleKinds,
  selectedNodeId,
  householdView,
  verificationFilter = 'all',
  onSelectNode,
}: {
  graph: CaseGraph;
  visibleKinds: Set<GraphNodeData['kind']>;
  selectedNodeId: string | null;
  householdView: boolean;
  verificationFilter?: 'all' | VerificationState;
  onSelectNode: (node: GraphNodeData) => void;
}) {
  const { nodes, edges } = useMemo(() => {
    const filteredNodes = graph.nodes.filter((n) => {
      if (!visibleKinds.has(n.kind)) return false;
      if (verificationFilter !== 'all') {
        if (
          n.kind === 'family' ||
          n.kind === 'address' ||
          n.kind === 'cross_application' ||
          n.kind === 'duplicate_candidate' ||
          n.kind === 'conflict'
        ) {
          return n.verificationState === verificationFilter;
        }
      }
      return true;
    });

    const allowedIds = new Set(filteredNodes.map((n) => n.id));
    const focusPath = computeFocusedEvidencePath(graph, selectedNodeId, householdView);

    const conflictConnectedIds = new Set<string>();
    for (const e of graph.edges) {
      if (e.isConflict) {
        conflictConnectedIds.add(e.source);
        conflictConnectedIds.add(e.target);
      }
    }

    const applicantAndFamily = filteredNodes.filter(
      (n) => n.kind === 'applicant' || n.kind === 'family'
    );
    const docs = filteredNodes.filter((n) => n.kind === 'document');
    const addresses = filteredNodes.filter((n) => n.kind === 'address');
    const facts = filteredNodes
      .filter((n) => n.kind === 'fact')
      .sort(
        (a, b) =>
          Number(conflictConnectedIds.has(b.id)) - Number(conflictConnectedIds.has(a.id))
      );
    const conflictsAndCross = filteredNodes.filter(
      (n) =>
        n.kind === 'conflict' ||
        n.kind === 'duplicate_candidate' ||
        n.kind === 'cross_application'
    );

    const primaryFacts = [...addresses, ...facts.slice(0, Math.ceil(facts.length / 2))];
    const secondaryFacts = facts.slice(Math.ceil(facts.length / 2));

    const columnBuckets: Array<{ x: number; spacingY: number; items: GraphNodeData[] }> = [
      { x: 30, spacingY: 118, items: applicantAndFamily },
      { x: 320, spacingY: 114, items: docs },
      { x: 610, spacingY: 102, items: primaryFacts },
      ...(secondaryFacts.length > 0
        ? [{ x: 900, spacingY: 102, items: secondaryFacts }]
        : []),
      {
        x: secondaryFacts.length > 0 ? 1190 : 900,
        spacingY: 122,
        items: conflictsAndCross,
      },
    ];

    const maxColumnHeight = Math.max(
      ...columnBuckets.map((b) => Math.max(b.items.length - 1, 0) * b.spacingY),
      320
    );

    const rfNodes: CustomNodeType[] = [];
    for (const bucket of columnBuckets) {
      const colHeight = Math.max(bucket.items.length - 1, 0) * bucket.spacingY;
      const startY = 30 + Math.max(0, Math.round((maxColumnHeight - colHeight) / 4));
      bucket.items.forEach((n, idx) => {
        const isHighlighted = focusPath ? focusPath.focusedNodes.has(n.id) : false;
        const isDimmed = focusPath ? !focusPath.focusedNodes.has(n.id) : false;

        rfNodes.push({
          id: n.id,
          type: 'evidence',
          position: { x: bucket.x, y: startY + idx * bucket.spacingY },
          data: {
            nodeData: n,
            selectedId: selectedNodeId,
            householdView,
            isHighlighted,
            isDimmed,
          },
        });
      });
    }

    const rfEdges: Edge[] = graph.edges
      .filter((e) => allowedIds.has(e.source) && allowedIds.has(e.target))
      .map((e) => {
        const isFocused = focusPath ? focusPath.focusedEdges.has(e.id) : false;
        const isDimmed = focusPath ? !focusPath.focusedEdges.has(e.id) : false;
        const edgeVisual = getEdgeStrokeStyle(e, householdView, isFocused);

        return {
          id: e.id,
          source: e.source,
          target: e.target,
          label: e.label,
          animated: Boolean(
            !isDimmed &&
              (e.isConflict ||
                (isFocused &&
                  (e.relation === 'CONFLICTS_WITH' ||
                    e.relation === 'SHARED_ADDRESS' ||
                    e.relation === 'CROSS_APP_HOUSEHOLD')))
          ),
          style: {
            stroke: edgeVisual.stroke,
            strokeWidth: edgeVisual.strokeWidth,
            strokeDasharray: edgeVisual.dash,
            opacity: isDimmed ? 0.18 : 1,
          },
          labelStyle: {
            fontSize: 10,
            fill: edgeVisual.labelFill,
            fontFamily: 'var(--font-ibm-plex-mono), monospace',
            opacity: isDimmed ? 0.2 : 1,
          },
          labelBgStyle: {
            fill: '#FCFBF8',
            fillOpacity: isDimmed ? 0.4 : 0.92,
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: edgeVisual.stroke,
            width: 14,
            height: 14,
          },
        };
      });

    return { nodes: rfNodes, edges: rfEdges };
  }, [graph, visibleKinds, selectedNodeId, householdView, verificationFilter]);

  return (
    <div
      data-testid="govgraph-reactflow-canvas"
      className="h-[580px] w-full bg-[#F5F3EE] border border-[#D6D1C5] rounded-[2px] overflow-hidden"
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.16 }}
        minZoom={0.3}
        maxZoom={1.6}
        onNodeClick={(_event, node) => {
          const found = graph.nodes.find((n) => n.id === node.id);
          if (found) onSelectNode(found);
        }}
      >
        <Background color="#D6D1C5" gap={20} size={1} />
        <Controls showInteractive={false} />
        <MiniMap
          nodeColor={(n) => {
            const nodeData = (n.data as CustomNodeType['data'])?.nodeData;
            if (!nodeData) return '#7A766E';
            return getNodeVisualStyle(nodeData, householdView).headerBg;
          }}
        />
      </ReactFlow>
    </div>
  );
}
