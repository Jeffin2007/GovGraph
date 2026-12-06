import { ApplicationStatus, DiscrepancyStatus, Severity } from '@/lib/types';

export function SeverityText({ severity }: { severity: Severity | 'none' }) {
  const styles: Record<Severity | 'none', { label: string; className: string }> = {
    critical: {
      label: 'CRITICAL',
      className: 'font-mono text-[11px] tracking-wider text-[#9E2A2B] font-semibold',
    },
    high: {
      label: 'HIGH',
      className: 'font-mono text-[11px] tracking-wider text-[#B44314] font-semibold',
    },
    medium: {
      label: 'MEDIUM',
      className: 'font-mono text-[11px] tracking-wider text-[#9C5708] font-medium',
    },
    low: {
      label: 'LOW',
      className: 'font-mono text-[11px] tracking-wider text-[#1B5E42] font-medium',
    },
    none: {
      label: 'CLEAR',
      className: 'font-mono text-[11px] tracking-wider text-[#7A766E]',
    },
  };
  const item = styles[severity] ?? styles.none;
  return <span className={`whitespace-nowrap ${item.className}`}>{item.label}</span>;
}

export function ApplicationStatusText({ status }: { status: ApplicationStatus }) {
  const map: Record<ApplicationStatus, { label: string; className: string }> = {
    pending_review: {
      label: 'PENDING REVIEW',
      className: 'font-mono text-[11px] tracking-wider text-[#9C5708] font-medium',
    },
    in_review: {
      label: 'IN REVIEW',
      className: 'font-mono text-[11px] tracking-wider text-[#153B2F] font-medium',
    },
    clarification_requested: {
      label: 'CLARIFICATION',
      className: 'font-mono text-[11px] tracking-wider text-[#B44314] font-medium',
    },
    field_verification: {
      label: 'FIELD VERIFICATION',
      className: 'font-mono text-[11px] tracking-wider text-[#8F3913] font-medium',
    },
    verified: {
      label: 'VERIFIED',
      className: 'font-mono text-[11px] tracking-wider text-[#1B5E42] font-semibold',
    },
    rejected: {
      label: 'REJECTED',
      className: 'font-mono text-[11px] tracking-wider text-[#9E2A2B] font-semibold',
    },
  };
  const item = map[status];
  return <span className={`whitespace-nowrap ${item.className}`}>{item.label}</span>;
}

export function DiscrepancyStatusText({ status }: { status: DiscrepancyStatus }) {
  const map: Record<DiscrepancyStatus, { label: string; className: string }> = {
    open: {
      label: 'OPEN',
      className: 'font-mono text-[11px] tracking-wider text-[#9E2A2B] font-semibold',
    },
    accepted_explanation: {
      label: 'ACCEPTED',
      className: 'font-mono text-[11px] tracking-wider text-[#1B5E42] font-medium',
    },
    clarification_requested: {
      label: 'CLARIFICATION',
      className: 'font-mono text-[11px] tracking-wider text-[#9C5708] font-medium',
    },
    field_verification: {
      label: 'FIELD VERIFICATION',
      className: 'font-mono text-[11px] tracking-wider text-[#B44314] font-medium',
    },
    resolved: {
      label: 'RESOLVED',
      className: 'font-mono text-[11px] tracking-wider text-[#1B5E42] font-semibold',
    },
  };
  const item = map[status];
  return <span className={`whitespace-nowrap ${item.className}`}>{item.label}</span>;
}
