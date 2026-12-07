export const BAND_META: Record<
  string,
  { label: string; range: string; colorClass: string; badgeClass: string }
> = {
  A: {
    label: 'A档 (优秀)',
    range: '21–25分',
    colorClass: 'bg-emerald-500',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
  },
  B: {
    label: 'B档 (良好)',
    range: '17–20.5分',
    colorClass: 'bg-blue-500',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800',
  },
  C: {
    label: 'C档 (中等)',
    range: '13–16.5分',
    colorClass: 'bg-amber-500',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
  },
  D: {
    label: 'D档 (较差)',
    range: '8–12.5分',
    colorClass: 'bg-orange-500',
    badgeClass: 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800',
  },
  E: {
    label: 'E档 (待加强)',
    range: '0–7.5分',
    colorClass: 'bg-rose-500',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
  },
};

export function computeBandLocal(score: number): 'A' | 'B' | 'C' | 'D' | 'E' {
  if (score >= 21) return 'A';
  if (score >= 17) return 'B';
  if (score >= 13) return 'C';
  if (score >= 8) return 'D';
  return 'E';
}
