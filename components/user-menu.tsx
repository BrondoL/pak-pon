'use client';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export function UserMenu({
  displayName,
  roleLabel,
  initials,
}: {
  displayName: string;
  roleLabel: string;
  initials: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Akun ${displayName}`}
        title={`${displayName} · ${roleLabel}`}
        className="ml-1 flex items-center gap-2 rounded-md border-l border-white/15 py-1 pl-2 pr-1 text-left transition-colors duration-[var(--duration-fast)] hover:bg-night-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-2 focus-visible:ring-offset-night sm:pl-3"
      >
        <span
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gold/15 font-display text-xs font-semibold text-gold ring-1 ring-gold/30"
          aria-hidden
        >
          {initials}
        </span>
        <span className="flex min-w-0 flex-col leading-tight">
          <span className="max-w-[120px] truncate text-[11px] font-semibold text-ink">
            {displayName}
          </span>
          <span className="max-w-[120px] truncate text-[9px] font-semibold uppercase tracking-[0.14em] text-ink-soft">
            {roleLabel}
          </span>
        </span>
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-3.5 w-3.5 shrink-0 text-ink-soft"
          aria-hidden
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <div className="flex items-center gap-2.5 px-2 py-2">
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gold/15 font-display text-sm font-semibold text-gold ring-1 ring-gold/30"
            aria-hidden
          >
            {initials}
          </span>
          <span className="flex min-w-0 flex-col leading-tight">
            <span className="truncate text-xs font-semibold text-coal">{displayName}</span>
            <span className="truncate text-[10px] font-medium uppercase tracking-[0.14em] text-clay">
              {roleLabel}
            </span>
          </span>
        </div>
        <DropdownMenuSeparator />
        <form action="/api/auth/signout" method="post">
          <DropdownMenuItem
            render={<button type="submit" className="w-full" />}
            className="text-brick-soft"
          >
            Keluar
          </DropdownMenuItem>
        </form>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
