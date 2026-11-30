import Link from 'next/link';
import { wibDate } from '@/lib/attendance';
import type { AuditEventPayload } from '@/lib/audit-events-server';

const WIB = 'Asia/Jakarta';

function timeLabel(iso: string): string {
  return new Date(iso).toLocaleString('id-ID', {
    timeZone: WIB,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function auditHref(events: AuditEventPayload[], transactionLabel: string): string {
  const ordered = [...events].sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  const params = new URLSearchParams();

  if (first && last) {
    params.set('from', wibDate(new Date(first.occurred_at)));
    params.set('to', wibDate(new Date(last.occurred_at)));
  }
  if (transactionLabel !== 'Draft') params.set('q', transactionLabel);
  return `/setup/audit?${params.toString()}`;
}

export function TransactionAuditTimeline({
  events,
  transactionLabel,
}: {
  events: AuditEventPayload[];
  transactionLabel: string;
}) {
  const ordered = [...events].sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));

  return (
    <details className="group rounded-xl border border-clay-soft bg-paper-soft shadow-[var(--shadow-paper)]">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 marker:hidden [&::-webkit-details-marker]:hidden">
        <span className="font-display text-base italic text-coal">Riwayat perubahan</span>
        <span className="flex items-center gap-2 text-xs text-clay">
          {events.length} kejadian
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-3.5 w-3.5 transition-transform group-open:rotate-180"
            aria-hidden
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </summary>

      <div className="border-t border-clay-soft/60 px-4 py-4">
        {ordered.length === 0 ? (
          <p className="text-sm text-clay">Belum ada perubahan tercatat.</p>
        ) : (
          <ol className="space-y-3">
            {ordered.map((event) => (
              <li key={event.id} className="grid grid-cols-[72px_1fr] gap-3">
                <time className="pt-0.5 text-[11px] font-medium text-clay">
                  {timeLabel(event.occurred_at)}
                </time>
                <div className="min-w-0">
                  <p className="text-sm leading-snug text-coal">{event.summary}</p>
                  <p className="mt-0.5 text-[11px] text-clay">{event.actor_name}</p>
                </div>
              </li>
            ))}
          </ol>
        )}

        <Link
          href={auditHref(events, transactionLabel)}
          className="mt-4 inline-flex text-xs font-semibold text-brick hover:text-brick-dark"
        >
          Lihat audit lengkap →
        </Link>
      </div>
    </details>
  );
}
