import type { CSSProperties } from "react";
import { fillRatio, type FillCount } from "../../schedule/fillReport";
import styles from "./fillAnalytics.module.css";

export function fillStyle(count: FillCount): CSSProperties {
  const ratio = fillRatio(count);
  return {
    "--fill-percent": `${(ratio ?? 0) * 100}%`,
    // Keep empty slots uncoloured, but make even low occupancy visibly green.
    "--heat-percent": `${ratio ? 40 + ratio * 60 : 0}%`,
    "--fill-color": ratio === null ? "var(--border)" : ratio === 1 ? "var(--fill-complete)"
      : ratio <= .5
        ? `color-mix(in srgb, var(--fill-low), var(--fill-mid) ${ratio * 200}%)`
        : `color-mix(in srgb, var(--fill-mid), var(--fill-high) ${(ratio - .5) * 200}%)`,
  } as CSSProperties;
}

/** Compact labels must not imply full occupancy after rounding (e.g. 99.9%). */
export function fillCellLabel(count: FillCount): string {
  const ratio = fillRatio(count);
  return ratio === null ? "—" : ratio === 1 ? "✓" : String(Math.min(99, Math.round(ratio * 100)));
}
export function fillClass(count: FillCount): string {
  return !count.seats ? styles.closed : count.taken === count.seats ? styles.full : "";
}
