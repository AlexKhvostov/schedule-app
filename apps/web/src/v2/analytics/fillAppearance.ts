import type { CSSProperties } from "react";
import { fillRatio, type FillCount } from "../../schedule/fillReport";
import styles from "./fillAnalytics.module.css";

export function fillStyle(count: FillCount): CSSProperties {
  const ratio = fillRatio(count);
  return { "--fill-strength": `${ratio === null || ratio === 0 ? 0 : 18 + ratio * 82}%` } as CSSProperties;
}
export function fillClass(count: FillCount): string {
  return !count.seats ? styles.closed : count.taken === count.seats ? styles.full : "";
}
