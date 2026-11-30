'use client';

import Link from 'next/link';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { groupBy, type NavLink, type SetupLink } from '@/lib/nav-links';
import { actorInitials, actorRoleLabel } from '@/lib/actor-display';
import type { Actor } from '@/lib/permissions';

export function MobileNav({
  links,
  setupLinks,
  actor,
}: {
  links: NavLink[];
  setupLinks: SetupLink[];
  actor: Actor;
}) {
  const navGroups = groupBy(links);
  const setupGroups = groupBy(setupLinks);
  const roleLabel = actorRoleLabel(actor);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Menu"
        title="Menu"
        className="inline-flex h-9 w-9 items-center justify-center rounded-md text-ink transition-colors duration-[var(--duration-fast)] hover:bg-night-soft hover:text-gold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-2 focus-visible:ring-offset-night"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-6 w-6"
          aria-hidden
        >
          <line x1="4" y1="7" x2="20" y2="7" />
          <line x1="4" y1="12" x2="20" y2="12" />
          <line x1="4" y1="17" x2="20" y2="17" />
        </svg>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[75vh] w-64 overflow-y-auto">
        <div className="flex items-center gap-2.5 px-2 py-2">
          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gold/15 font-display text-xs font-semibold text-gold ring-1 ring-gold/30"
            aria-hidden
          >
            {actorInitials(actor.displayName)}
          </span>
          <span className="flex min-w-0 flex-col leading-tight">
            <span className="truncate text-xs font-semibold text-coal">{actor.displayName}</span>
            <span className="truncate text-[10px] font-medium uppercase tracking-[0.14em] text-clay">
              {roleLabel}
            </span>
          </span>
        </div>
        <DropdownMenuSeparator />

        {navGroups.map(([group, groupLinks]) => (
          <DropdownMenuGroup key={group}>
            <DropdownMenuLabel>{group}</DropdownMenuLabel>
            {groupLinks.map((l) => (
              <DropdownMenuItem key={l.href} render={<Link href={l.href} />}>
                {l.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        ))}

        {setupLinks.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <div className="px-2 py-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-clay">
              Pengaturan
            </div>
            {setupGroups.map(([group, groupLinks]) => (
              <DropdownMenuGroup key={`setup-${group}`}>
                <DropdownMenuLabel className="text-[10px] font-semibold uppercase tracking-[0.16em] text-clay">
                  {group}
                </DropdownMenuLabel>
                {groupLinks.map((l) => (
                  <DropdownMenuItem key={l.href} render={<Link href={l.href} />}>
                    {l.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            ))}
          </>
        )}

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
