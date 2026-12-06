'use client';

import React, { useMemo } from 'react';
import {
  ConflictingValueRef,
  MultiAppEvidenceCitation,
  SOURCE_AUTHORITY_TIER_LABELS,
  SourceAuthorityTier,
} from '@/lib/types';

export interface TimelineRecordItem {
  documentId: string;
  documentName: string;
  documentType: string;
  pageNumber: number;
  issuedDate: string;
  expiryDate?: string;
  issuingAuthority?: string;
  caseNumber?: string;
  serviceType?: string;
  rawValue: string;
  normalizedValue: string;
  fieldName?: string;
  validityStatus?: 'active' | 'expired' | 'historical_superseded';
  authorityTier?: SourceAuthorityTier;
  authorityRank?: number;
  isAmendment?: boolean;
}

interface DiscrepancyTimelineProps {
  records?: ConflictingValueRef[];
  multiAppCitations?: MultiAppEvidenceCitation[];
  referenceDate?: string;
  title?: string;
  temporalAuthorityNote?: string;
  newestIsNotAuthoritative?: boolean;
  hasConflictingAuthoritativeSources?: boolean;
  temporalComparison?: {
    earliestApplicationDate: string;
    latestApplicationDate: string;
    applicationDayGap: number;
    earliestRecordDate: string;
    latestRecordDate: string;
    recordDayGap: number;
    overlappingValidityWindow: boolean;
    mostCurrentSourceDocument: string;
    mostCurrentSourceCase: string;
    temporalSummary: string;
  };
}

const TIER_WEIGHT: Record<SourceAuthorityTier, number> = {
  authoritative: 4,
  corroborating: 3,
  declared: 2,
  unverified: 1,
};

function inferFallbackTier(docType: string): SourceAuthorityTier {
  if (
    docType === 'identity_card' ||
    docType === 'birth_certificate' ||
    docType === 'income_certificate' ||
    docType === 'tax_return' ||
    docType === 'ration_card'
  ) {
    return 'authoritative';
  }
  if (docType === 'residence_proof') return 'corroborating';
  if (docType === 'application_form') return 'declared';
  return 'unverified';
}

function tierTextClass(tier: SourceAuthorityTier): string {
  switch (tier) {
    case 'authoritative':
      return 'text-[#153B2F] font-semibold';
    case 'corroborating':
      return 'text-[#1B5E42] font-medium';
    case 'declared':
      return 'text-[#9C5708] font-medium';
    case 'unverified':
      return 'text-[#9E2A2B] font-medium';
  }
}

export function DiscrepancyTimeline({
  records,
  multiAppCitations,
  referenceDate = '2026-11-23',
  title = 'Source Record Timeline',
  temporalAuthorityNote,
  newestIsNotAuthoritative,
  hasConflictingAuthoritativeSources,
  temporalComparison,
}: DiscrepancyTimelineProps) {
  const normalizedItems = useMemo<TimelineRecordItem[]>(() => {
    const items: TimelineRecordItem[] = [];
    if (records && records.length > 0) {
      for (const r of records) {
        items.push({
          documentId: r.documentId,
          documentName: r.documentName,
          documentType: r.documentType,
          pageNumber: r.pageNumber,
          issuedDate: r.issuedDate,
          expiryDate: r.expiryDate,
          issuingAuthority: r.issuingAuthority,
          caseNumber: r.caseNumber,
          serviceType: r.serviceType,
          rawValue: r.rawValue,
          normalizedValue: r.normalizedValue,
          fieldName: r.fieldName,
          authorityTier: r.authorityTier ?? inferFallbackTier(r.documentType),
          authorityRank: r.authorityRank,
          isAmendment: r.isAmendment,
        });
      }
    } else if (multiAppCitations && multiAppCitations.length > 0) {
      for (const c of multiAppCitations) {
        items.push({
          documentId: c.documentId,
          documentName: c.documentName,
          documentType: c.documentType,
          pageNumber: c.pageNumber,
          issuedDate: c.issuedDate,
          expiryDate: c.expiryDate,
          caseNumber: c.caseNumber,
          serviceType: c.serviceType,
          rawValue: c.rawValue,
          normalizedValue: c.normalizedValue,
          fieldName: c.fieldName,
          validityStatus: c.validityStatus,
          authorityTier: inferFallbackTier(c.documentType),
        });
      }
    }

    return items.sort((a, b) => {
      const timeA = Date.parse(a.issuedDate) || 0;
      const timeB = Date.parse(b.issuedDate) || 0;
      return timeB - timeA;
    });
  }, [records, multiAppCitations]);

  const refTimestamp = useMemo(
    () => Date.parse(referenceDate) || Date.parse('2026-11-23'),
    [referenceDate]
  );

  const primarySourceIndex = useMemo(() => {
    if (normalizedItems.length === 0) return -1;
    if (hasConflictingAuthoritativeSources) return -1;

    const isExpired = (item: TimelineRecordItem) => {
      if (item.validityStatus === 'expired') return true;
      const issuedTs = Date.parse(item.issuedDate) || 0;
      const ageDays = Math.floor((refTimestamp - issuedTs) / (1000 * 60 * 60 * 24));
      if (item.expiryDate) {
        const expTs = Date.parse(item.expiryDate) || 0;
        if (expTs < refTimestamp) return true;
      }
      return (
        ageDays > 365 &&
        item.documentType !== 'birth_certificate' &&
        item.documentType !== 'identity_card' &&
        item.documentType !== 'ration_card'
      );
    };

    let bestIdx = -1;
    let bestScore = -Infinity;

    normalizedItems.forEach((item, idx) => {
      const expired = isExpired(item);
      const tier = item.authorityTier ?? inferFallbackTier(item.documentType);
      const tierScore = TIER_WEIGHT[tier] * 1000;
      const validityScore = expired ? -2500 : 1000;
      const rankScore = item.authorityRank ? (10 - Math.min(item.authorityRank, 10)) * 40 : 0;
      const amendmentScore = item.isAmendment ? 120 : 0;
      const recencyBonus = Math.min(
        80,
        Math.max(
          0,
          80 -
            Math.floor(
              (refTimestamp - (Date.parse(item.issuedDate) || 0)) / (1000 * 60 * 60 * 24 * 30)
            )
        )
      );
      const score = validityScore + tierScore + rankScore + amendmentScore + recencyBonus;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    });

    const chosen = normalizedItems[bestIdx];
    if (chosen && chosen.authorityTier === 'unverified') return -1;
    return bestIdx;
  }, [normalizedItems, refTimestamp, hasConflictingAuthoritativeSources]);

  if (normalizedItems.length === 0) {
    return null;
  }

  return (
    <div className="bg-[#FCFBF8] border border-[#D6D1C5] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-3 border-b border-[#E5E0D5]">
        <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-[#153B2F]">
          {title}
        </span>
        <div className="flex items-center gap-2 text-[10px] font-mono text-[#7A766E]">
          <span>REF {referenceDate}</span>
          <span>·</span>
          <span>
            {normalizedItems.length} RECORD{normalizedItems.length === 1 ? '' : 'S'}
          </span>
        </div>
      </div>

      {hasConflictingAuthoritativeSources && (
        <div className="mb-3 border border-[#9E2A2B]/40 bg-[#F9EAE8]/70 px-3 py-2 text-[11px] text-[#7F1D1D]">
          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider block">
            Conflicting Authoritative Sources — Escalate for Officer Review
          </span>
          <p className="mt-0.5 leading-relaxed">
            {temporalAuthorityNote ??
              'Active authoritative records report conflicting values. Newer issue date does not override a concurrent authoritative certificate.'}
          </p>
        </div>
      )}

      {!hasConflictingAuthoritativeSources && newestIsNotAuthoritative && (
        <div className="mb-3 border border-[#9C5708]/35 bg-[#F7EFE2]/75 px-3 py-2 text-[11px] text-[#78350F]">
          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider block">
            Newest Filing Is Not Authoritative
          </span>
          <p className="mt-0.5 leading-relaxed">
            {temporalAuthorityNote ??
              'The newest record is self-declared or lower-tier and does not supersede an active authoritative certificate.'}
          </p>
        </div>
      )}

      {!hasConflictingAuthoritativeSources && !newestIsNotAuthoritative && temporalAuthorityNote && (
        <div className="mb-3 border border-[#D6D1C5] bg-[#F5F3EE] px-3 py-2 text-[11px] text-[#3B3935]">
          <p className="leading-relaxed">{temporalAuthorityNote}</p>
        </div>
      )}

      {temporalComparison && (
        <div className="mb-3.5 border border-[#D6D1C5] bg-[#F5F3EE] grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#D6D1C5] text-[11px]">
          <div className="p-2.5">
            <span className="font-mono text-[9px] uppercase tracking-wider text-[#7A766E] block">
              Filing Span
            </span>
            <span className="font-mono font-semibold text-[#161615]">
              {temporalComparison.applicationDayGap}d ({temporalComparison.earliestApplicationDate} →{' '}
              {temporalComparison.latestApplicationDate})
            </span>
          </div>
          <div className="p-2.5">
            <span className="font-mono text-[9px] uppercase tracking-wider text-[#7A766E] block">
              Validity Window
            </span>
            <span className="font-mono font-semibold text-[#161615]">
              {temporalComparison.overlappingValidityWindow
                ? 'Overlapping Active'
                : 'Sequential Cycles'}
            </span>
          </div>
          <div className="p-2.5">
            <span className="font-mono text-[9px] uppercase tracking-wider text-[#7A766E] block">
              Leading Source
            </span>
            <span className="font-mono font-semibold text-[#1B5E42] truncate block">
              {temporalComparison.mostCurrentSourceDocument} ({temporalComparison.mostCurrentSourceCase})
            </span>
          </div>
        </div>
      )}

      <div className="relative pl-5 space-y-2.5 before:content-[''] before:absolute before:left-[8px] before:top-2 before:bottom-2 before:w-[1px] before:bg-[#C2BCB0]">
        {normalizedItems.map((item, idx) => {
          const issuedTs = Date.parse(item.issuedDate) || 0;
          const ageDays = Math.max(
            0,
            Math.floor((refTimestamp - issuedTs) / (1000 * 60 * 60 * 24))
          );
          const expiredByDate = item.expiryDate
            ? (Date.parse(item.expiryDate) || 0) < refTimestamp
            : false;
          const isExpired =
            item.validityStatus === 'expired' ||
            expiredByDate ||
            (ageDays > 365 &&
              item.documentType !== 'birth_certificate' &&
              item.documentType !== 'identity_card' &&
              item.documentType !== 'ration_card');
          const isPrimarySource = idx === primarySourceIndex;
          const tier = item.authorityTier ?? inferFallbackTier(item.documentType);

          return (
            <div
              key={`${item.documentId}-${item.pageNumber}-${idx}`}
              className={`relative border p-2.5 ${
                hasConflictingAuthoritativeSources && tier === 'authoritative' && !isExpired
                  ? 'bg-[#F9EAE8]/40 border-[#9E2A2B]/60'
                  : isPrimarySource
                  ? 'bg-[#E5EFEA]/60 border-[#1B5E42]'
                  : isExpired
                  ? 'bg-[#F9EAE8]/50 border-[#9E2A2B]/50'
                  : 'bg-[#F5F3EE]/80 border-[#D6D1C5]'
              }`}
            >
              <span
                className={`absolute -left-[16px] top-3.5 w-2.5 h-2.5 border ${
                  hasConflictingAuthoritativeSources && tier === 'authoritative' && !isExpired
                    ? 'bg-[#9E2A2B] border-[#9E2A2B]'
                    : isPrimarySource
                    ? 'bg-[#1B5E42] border-[#153B2F]'
                    : isExpired
                    ? 'bg-[#9E2A2B] border-[#9E2A2B]'
                    : 'bg-[#7A766E] border-[#FCFBF8]'
                }`}
              />

              <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1.5">
                <div className="flex items-baseline gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-[#161615]">
                    {item.documentName}
                  </span>
                  <span className="text-[11px] font-mono text-[#7A766E]">
                    p.{item.pageNumber}
                  </span>
                  <span className="text-[#C2BCB0]">·</span>
                  <span className={`text-[10px] font-mono uppercase tracking-wider ${tierTextClass(tier)}`}>
                    {SOURCE_AUTHORITY_TIER_LABELS[tier]}
                    {item.authorityRank ? ` #${item.authorityRank}` : ''}
                  </span>
                  {item.isAmendment && (
                    <>
                      <span className="text-[#C2BCB0]">·</span>
                      <span className="text-[10px] font-mono uppercase text-[#153B2F] font-semibold">
                        Amended
                      </span>
                    </>
                  )}
                  {item.caseNumber && (
                    <>
                      <span className="text-[#C2BCB0]">·</span>
                      <span className="text-[11px] font-mono text-[#153B2F] font-semibold">
                        {item.caseNumber}
                      </span>
                    </>
                  )}
                </div>

                <div className="font-mono text-[10px] uppercase tracking-wider">
                  {hasConflictingAuthoritativeSources && tier === 'authoritative' && !isExpired ? (
                    <span className="text-[#9E2A2B] font-semibold">Conflicting Authoritative</span>
                  ) : isPrimarySource ? (
                    <span className="text-[#1B5E42] font-semibold">Authoritative Source</span>
                  ) : isExpired ? (
                    <span className="text-[#9E2A2B] font-semibold">Expired ({ageDays}d)</span>
                  ) : tier === 'declared' ? (
                    <span className="text-[#9C5708] font-medium">Self-Declared ({ageDays}d ago)</span>
                  ) : (
                    <span className="text-[#7A766E]">
                      {idx === 0 ? 'Newest Filing' : 'Prior Record'} ({ageDays}d ago)
                    </span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center text-xs mt-1">
                <div className="sm:col-span-5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono text-[#52504B]">
                  <span>Issued {item.issuedDate}</span>
                  {item.expiryDate && <span>Valid to {item.expiryDate}</span>}
                  {item.issuingAuthority && (
                    <span className="text-[#7A766E] truncate max-w-full">
                      {item.issuingAuthority}
                    </span>
                  )}
                </div>

                <div className="sm:col-span-7 bg-[#FCFBF8] px-2.5 py-1.5 border border-[#D6D1C5]">
                  {item.fieldName && (
                    <span className="font-mono text-[9px] uppercase tracking-wider text-[#7A766E] block">
                      {item.fieldName.replace(/_/g, ' ')}
                    </span>
                  )}
                  <span className="font-mono text-xs font-semibold text-[#161615] break-all">
                    {item.rawValue}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
