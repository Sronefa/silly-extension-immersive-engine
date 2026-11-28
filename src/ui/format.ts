/** Placeholder clock text until the Phase 1 calendar exists: "Day 1 · 08:05". */
export function formatClock(seconds: number): string {
  const day = Math.floor(seconds / 86400) + 1;
  const rest = seconds % 86400;
  const h = Math.floor(rest / 3600);
  const m = Math.floor((rest % 3600) / 60);
  return `Day ${day} · ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
