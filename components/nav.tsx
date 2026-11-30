import Image from 'next/image';
import Link from 'next/link';
import { SetupMenu } from './setup-menu';
import { MobileNav } from './mobile-nav';
import { visibleNavLinks, visibleSetupLinks } from '@/lib/nav-links';
import { actorInitials, actorRoleLabel } from '@/lib/actor-display';
import type { Actor } from '@/lib/permissions';

export function Nav({ actor }: { actor: Actor }) {
  const links = visibleNavLinks(actor);
  const setupLinks = visibleSetupLinks(actor);
  const primaryLinks = links.filter((l) => l.group !== 'Absensi');
  const attendanceLinks = links.filter((l) => l.group === 'Absensi');
  const roleLabel = actorRoleLabel(actor);
  const initials = actorInitials(actor.displayName);

  return (
    <header className="surface-night border-b-2 border-gold/30">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-3 py-3 sm:gap-4 sm:px-4">
        {/* Brand mark — logo always visible, wordmark text only on sm+ */}
        <Link
          href="/"
          className="group flex shrink-0 items-center gap-2.5 leading-none"
          aria-label="Pak Pon — beranda"
        >
          <span className="relative h-9 w-9 shrink-0 overflow-hidden rounded-full ring-2 ring-gold/40 transition-transform duration-[var(--duration-base)] group-hover:scale-105">
            <Image
              src="/pakpon-logo.jpg"
              alt=""
              fill
              sizes="36px"
              className="object-cover"
              priority
            />
          </span>
          <span className="hidden flex-col leading-tight sm:flex">
            <span className="font-display text-lg italic font-semibold text-gold">
              Pak Pon
            </span>
            <span className="font-body text-[10px] font-semibold uppercase tracking-[0.22em] text-ink-soft">
              Pecel Lele
            </span>
          </span>
        </Link>

        {/* Mobile/tablet: semua link masuk ke menu supaya tidak berdesakan. */}
        <div className="flex items-center gap-1.5 lg:hidden">
          <div
            className="flex min-w-0 items-center gap-1.5"
            title={`${actor.displayName} · ${roleLabel}`}
          >
            <span
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gold/15 font-display text-[10px] font-semibold text-gold ring-1 ring-gold/30"
              aria-hidden
            >
              {initials}
            </span>
            <span className="max-w-[96px] truncate text-[11px] font-semibold text-ink">
              {actor.displayName}
            </span>
          </div>
          <MobileNav links={links} setupLinks={setupLinks} actor={actor} />
        </div>

        <nav className="hidden items-center gap-0.5 text-xs lg:flex lg:text-sm">
          {primaryLinks.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className="rounded-md px-2 py-1.5 font-medium text-ink transition-colors duration-[var(--duration-fast)] hover:bg-night-soft hover:text-gold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-2 focus-visible:ring-offset-night sm:px-3"
            >
              {l.label}
            </Link>
          ))}

          <SetupMenu links={setupLinks} />

          {attendanceLinks.length > 0 && (
            <>
              <span className="mx-1 h-5 w-px bg-ink/15" aria-hidden />
              {attendanceLinks.map((l) => (
                <Link
                  key={l.href}
                  href={l.href}
                  className="rounded-md px-2 py-1.5 font-medium text-ink-soft transition-colors duration-[var(--duration-fast)] hover:bg-night-soft hover:text-gold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-2 focus-visible:ring-offset-night sm:px-3"
                >
                  {l.label}
                </Link>
              ))}
            </>
          )}

          {/* Siapa yang sedang login — selalu terlihat di kanan. */}
          <div className="ml-1 flex items-center gap-2 border-l border-white/15 pl-2 sm:pl-3">
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gold/15 font-display text-xs font-semibold text-gold ring-1 ring-gold/30"
              aria-hidden
            >
              {initials}
            </span>
            <span className="flex min-w-0 flex-col leading-tight">
              <span className="max-w-[120px] truncate text-[11px] font-semibold text-ink" title={actor.displayName}>
                {actor.displayName}
              </span>
              <span className="max-w-[120px] truncate text-[9px] font-semibold uppercase tracking-[0.14em] text-ink-soft" title={roleLabel}>
                {roleLabel}
              </span>
            </span>
            <form action="/api/auth/signout" method="post">
              <button
                type="submit"
                className="rounded-md px-2 py-1.5 text-xs font-medium text-ink-soft transition-colors duration-[var(--duration-fast)] hover:bg-night-soft hover:text-brick-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-2 focus-visible:ring-offset-night"
              >
                Keluar
              </button>
            </form>
          </div>
        </nav>
      </div>
    </header>
  );
}
