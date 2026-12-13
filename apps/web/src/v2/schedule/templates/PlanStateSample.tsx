import { limitTone } from "../../../schedule/capacity";
import { paletteContrast } from "../../../schedule/limitPalette";
import type { PreviewKind } from "./presentation";

export function applyPlanInk(node: HTMLElement | null) {
  if (!node) return;
  const rgb = getComputedStyle(node).backgroundColor.match(/[\d.]+/g);
  if (!rgb) return;
  const paint = `#${rgb.slice(0, 3).map(c => Math.round(+c).toString(16).padStart(2, "0")).join("")}`;
  node.style.setProperty("--template-ink", paletteContrast("#000000", paint) > paletteContrast("#ffffff", paint) ? "#000000" : "#ffffff");
}

export function PlanStateSample({ kind, limit = "50", variant = "nitro", tables = 2, legend = false }: {
  kind: PreviewKind | "planned"; limit?: string; variant?: string; tables?: number; legend?: boolean;
}) {
  return <span className="template-state-sample" data-state={kind} aria-hidden="true" ref={applyPlanInk}
    style={{ backgroundColor: (legend && kind === "add") || kind === "skipped" ? "transparent" : kind === "occupied" ? "var(--plan-occupied-fill)" : kind === "existing" ? "var(--plan-recorded)" : limitTone(limit) }}>
    {!legend && <><span>{variant === "nitro" ? "N" : "E"}{limit}</span><small>{tables}</small></>}
  </span>;
}
