export type MonthlyDay = {
  date: string;
  total: number;
  count: number;
};

export type MonthlyTopItem = {
  menu_name: string;
  qty: number;
  revenue: number;
};

export type MonthlyAllItem = {
  menu_id: string | null;
  menu_name: string;
  category: string | null;
  qty: number;
  revenue: number;
  unit_price_avg: number;
  is_active: boolean;
};

export type MonthlyCategory = {
  category: string;
  qty: number;
  revenue: number;
};

export type MonthlyRpc = {
  total: number;
  count: number;
  by_day: MonthlyDay[];
  top_items: MonthlyTopItem[];
  all_items: MonthlyAllItem[];
  by_category: MonthlyCategory[];
};

export type MonthlyPrevious = {
  total: number;
  count: number;
  qty: number;
};

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

/**
 * RPC bisa berasal dari DB yang belum menjalankan migrasi 0051 (tidak ada
 * `all_items`/`by_category`). Normalisasi di batas ini supaya halaman tidak
 * crash sebelum migrasi diterapkan.
 */
export function normalizeMonthlyRpc(value: unknown): MonthlyRpc {
  const raw = value && typeof value === 'object' ? (value as Partial<MonthlyRpc>) : {};
  return {
    total: Number(raw.total ?? 0),
    count: Number(raw.count ?? 0),
    by_day: asArray<MonthlyDay>(raw.by_day),
    top_items: asArray<MonthlyTopItem>(raw.top_items),
    all_items: asArray<MonthlyAllItem>(raw.all_items),
    by_category: asArray<MonthlyCategory>(raw.by_category),
  };
}

export function sumItemQty(items: MonthlyAllItem[]): number {
  return items.reduce((sum, item) => sum + item.qty, 0);
}
