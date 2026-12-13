import { useLayoutEffect, useRef, type ReactNode } from "react";

export type AnchoredTooltipProps = {
  id: string; anchor: HTMLElement; children: ReactNode; className: string;
  sideOf?: HTMLElement | null;
  point?: { x: number; y: number };
  onClose: () => void; onEnter: () => void; onLeave: () => void;
};

/** Shared top-layer tooltip: unaffected by floating-window z-index or grid clipping. */
export function AnchoredTooltip({ id, anchor, children, className, sideOf, point, onClose, onEnter, onLeave }: AnchoredTooltipProps) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const tip = ref.current;
    if (!tip) return;
    tip.showPopover();
    window.addEventListener("scroll", onClose, true);
    window.addEventListener("resize", onClose);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      tip.hidePopover();
      window.removeEventListener("scroll", onClose, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [anchor, onClose]);
  useLayoutEffect(() => {
    const tip = ref.current;
    if (!tip) return;
    const box = tip.getBoundingClientRect(), cell = anchor.getBoundingClientRect();
    const margin = 8, gap = 8;
    if (point) {
      const left = point.x + 12 + box.width <= window.innerWidth - margin ? point.x + 12 : point.x - box.width - 12;
      const top = point.y + 14 + box.height <= window.innerHeight - margin ? point.y + 14 : point.y - box.height - 14;
      tip.style.left = `${Math.max(margin, Math.min(left, window.innerWidth - box.width - margin))}px`;
      tip.style.top = `${Math.max(margin, Math.min(top, window.innerHeight - box.height - margin))}px`;
      return;
    }
    const boundary = sideOf?.getBoundingClientRect();
    const side = boundary && boundary.right + gap + box.width <= window.innerWidth - margin ? boundary.right + gap
      : boundary && boundary.left - gap - box.width >= margin ? boundary.left - gap - box.width : null;
    tip.style.left = `${side ?? Math.max(margin, Math.min(cell.left + cell.width / 2 - box.width / 2, window.innerWidth - box.width - margin))}px`;
    const top = side !== null ? cell.top : cell.top - box.height - gap >= margin ? cell.top - box.height - gap : cell.bottom + gap;
    tip.style.top = `${Math.max(margin, Math.min(top, window.innerHeight - box.height - margin))}px`;
  }, [anchor, sideOf, point]);
  return <div id={id} ref={ref} role="tooltip" popover="manual" className={className}
    onMouseEnter={onEnter} onMouseLeave={onLeave}>{children}</div>;
}
