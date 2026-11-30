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

export function sumItemQty(items: MonthlyAllItem[]): number {
  return items.reduce((sum, item) => sum + item.qty, 0);
}
