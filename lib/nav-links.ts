import { can, canAny, type Actor, type PermissionKey } from './permissions';

export type NavGroup = 'Operasional' | 'Transaksi' | 'Absensi';

export type NavLink = {
  href: string;
  label: string;
  /** Array = cukup punya salah satu. */
  permission: PermissionKey | PermissionKey[];
  group: NavGroup;
};

/**
 * Urutan sengaja: alur jualan dulu (scan → POS → monitor → history → laporan →
 * menu), absensi di paling kanan karena itu fitur pendukung, bukan alur utama.
 */
export const NAV_LINKS: NavLink[] = [
  { href: '/scan',         label: 'Scan',           group: 'Operasional', permission: 'scan.use' },
  { href: '/pos',          label: 'POS',            group: 'Operasional', permission: 'pos.use' },
  { href: '/monitor',      label: 'Monitor',        group: 'Operasional', permission: 'monitor.use' },
  { href: '/transactions', label: 'History',        group: 'Transaksi',   permission: 'transactions.view' },
  { href: '/reports',      label: 'Laporan',        group: 'Transaksi',   permission: ['reports.daily.view', 'reports.monthly.view'] },
  { href: '/menu',         label: 'Menu',           group: 'Transaksi',   permission: 'menu.view' },
  { href: '/absen',        label: 'Absen',          group: 'Absensi',     permission: 'attendance.use' },
  { href: '/absen/admin',  label: 'Kelola Absensi', group: 'Absensi',     permission: 'attendance.manage' },
];

/** Diekspor karena home-tiles memakai aturan yang sama. */
export function allowed(actor: Actor | null, permission: PermissionKey | PermissionKey[]): boolean {
  return Array.isArray(permission) ? canAny(actor, permission) : can(actor, permission);
}

export function visibleNavLinks(actor: Actor | null): NavLink[] {
  if (!actor) return [];
  return NAV_LINKS.filter((l) => allowed(actor, l.permission));
}

export type SetupGroup = 'Absensi' | 'Transaksi' | 'Sistem' | 'Akses';

export type SetupLink = {
  href: string;
  label: string;
  /** 'superadmin' = eksklusif superadmin, bukan izin yang bisa dicentang. */
  permission: PermissionKey | 'superadmin';
  group: SetupGroup;
};

export const SETUP_LINKS: SetupLink[] = [
  { href: '/setup/attendance',       label: 'Pengaturan Absensi', group: 'Absensi',   permission: 'attendance.manage' },
  { href: '/setup/audit',            label: 'Audit Log',          group: 'Transaksi', permission: 'audit.view' },
  { href: '/setup/printer/settings', label: 'Setting Printer',    group: 'Sistem',    permission: 'setup.printer' },
  { href: '/setup/ai-usage',         label: 'AI Usage',           group: 'Sistem',    permission: 'setup.ai_usage' },
  { href: '/setup/users',            label: 'Akun & Pengguna',    group: 'Akses',     permission: 'superadmin' },
  { href: '/setup/roles',            label: 'Role & Izin',        group: 'Akses',     permission: 'superadmin' },
];

export function visibleSetupLinks(actor: Actor | null): SetupLink[] {
  if (!actor) return [];
  return SETUP_LINKS.filter((l) =>
    l.permission === 'superadmin' ? actor.isSuperadmin : can(actor, l.permission),
  );
}

/** Kelompokkan link dengan urutan kemunculan pertama, supaya urutan menu stabil. */
export function groupBy<T extends { group: string }>(links: T[]): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const link of links) {
    const bucket = groups.get(link.group);
    if (bucket) bucket.push(link);
    else groups.set(link.group, [link]);
  }
  return [...groups.entries()];
}
