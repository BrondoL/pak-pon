import type { Actor } from './permissions';

export function actorRoleLabel(actor: Pick<Actor, 'isSuperadmin' | 'roleName'>): string {
  if (actor.isSuperadmin) return 'Superadmin';
  return actor.roleName ?? 'Tanpa role';
}

export function actorInitials(displayName: string): string {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0][0] ?? '';
  const last = parts.length > 1 ? parts[parts.length - 1][0] ?? '' : '';
  return `${first}${last}`.toUpperCase() || '?';
}
