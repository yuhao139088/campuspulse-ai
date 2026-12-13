import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";

// Preview with CSS order only. React keeps the same canvases and the saved order until release.
export function useChartDrag(layout: string, commit: (from: string, to: string) => void, label: (position: number) => string) {
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), [layout]);

  return (event: ReactPointerEvent<HTMLElement>, id: string) => {
    if (!event.isPrimary || event.button !== 0 || cancel.current) return;
    const handle: HTMLElement = event.currentTarget;
    const source = handle.closest<HTMLElement>("[data-chart-id]");
    if (!source?.parentElement) return;
    const card = source, grid = source.parentElement;
    const cards = Array.from(grid.querySelectorAll<HTMLElement>(":scope > [data-chart-id]"));
    if (cards.length < 2) return;
    const from = cards.indexOf(card);
    const { pointerId, clientX: startX, clientY: startY } = event;
    const initial = grid.getBoundingClientRect();
    const slots = cards.map(item => {
      const box = item.getBoundingClientRect();
      return { x: box.left - initial.left, y: box.top - initial.top, width: box.width, height: box.height };
    });
    const grabX = startX - initial.left - slots[from].x;
    const grabY = startY - initial.top - slots[from].y;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const animations = new Map<HTMLElement, Animation>();
    const animate = document.documentElement.dataset.motion !== "reduced" && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    let x = startX, y = startY, target = -1, frame = 0, active = false;

    function preview(to: number) {
      if (target === to) return;
      target = to;
      const before = cards.map(item => item.getBoundingClientRect());
      const ordered = cards.slice();
      ordered.splice(from, 1);
      ordered.splice(to < 0 ? from : to, 0, card);
      ordered.forEach((item, index) => {
        item.style.order = String(index);
        item.style.setProperty("--preview-number", JSON.stringify(String(index + 1)));
      });
      animations.forEach(animation => animation.cancel());
      animations.clear();
      if (animate) cards.forEach((item, index) => {
        if (item === card) return;
        const after = item.getBoundingClientRect();
        const dx = before[index].left - after.left, dy = before[index].top - after.top;
        if (dx || dy) animations.set(item, item.animate([
          { transform: "translate(" + dx + "px," + dy + "px)" }, { transform: "none" },
        ], { duration: 185, easing: "ease-out" }));
      });
      const style = grid.style;
      style.setProperty("--drop-x", card.offsetLeft + "px");
      style.setProperty("--drop-y", card.offsetTop + "px");
      style.setProperty("--drop-w", card.offsetWidth + "px");
      style.setProperty("--drop-h", card.offsetHeight + "px");
      if (to < 0) delete grid.dataset.dropLabel;
      else grid.dataset.dropLabel = label(to + 1);
    }

    function draw() {
      const bounds = grid.getBoundingClientRect();
      const px = x - bounds.left, py = y - bounds.top;
      // Hit-test the original slots, never the displaced card under the pointer.
      const to = slots.findIndex(slot => px >= slot.x - 8 && px <= slot.x + slot.width + 8
        && py >= slot.y - 8 && py <= slot.y + slot.height + 8);
      preview(to);
      const dx = px - grabX - card.offsetLeft, dy = py - grabY - card.offsetTop;
      card.style.transform = "translate3d(" + dx + "px," + dy + "px,0) scale(.96)";
    }

    function scroll() {
      frame = 0;
      const delta = y < 54 ? -12 : y > window.innerHeight - 54 ? 12 : 0;
      if (!delta) return;
      const previous = window.scrollY;
      window.scrollBy({ top: delta, behavior: "instant" });
      if (previous !== window.scrollY) frame = requestAnimationFrame(scroll);
    }

    function finish(save = false) {
      controller.abort();
      cancel.current = null;
      cancelAnimationFrame(frame);
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      animations.forEach(animation => animation.cancel());
      cards.forEach(item => {
        item.style.removeProperty("order");
        item.style.removeProperty("--preview-number");
      });
      card.style.removeProperty("transform");
      card.style.removeProperty("transform-origin");
      delete card.dataset.dragging;
      delete grid.dataset.dropLabel;
      delete grid.dataset.reordering;
      for (const key of ["x", "y", "w", "h"]) grid.style.removeProperty("--drop-" + key);
      const destination = cards[target]?.dataset.chartId;
      if (save && destination && destination !== id) commit(id, destination);
    }

    handle.setPointerCapture(pointerId);
    cancel.current = () => finish();
    handle.addEventListener("pointermove", e => {
      if (e.pointerId !== pointerId) return;
      x = e.clientX;
      y = e.clientY;
      if (!active) {
        if (Math.hypot(x - startX, y - startY) < 4) return;
        active = true;
        grid.dataset.reordering = "true";
        card.dataset.dragging = "true";
        card.style.transformOrigin = grabX + "px " + grabY + "px";
      }
      draw();
      if (!frame) frame = requestAnimationFrame(scroll);
    }, options);
    handle.addEventListener("pointerup", e => {
      if (e.pointerId !== pointerId) return;
      if (active) { x = e.clientX; y = e.clientY; draw(); }
      finish(active);
    }, options);
    for (const type of ["pointercancel", "lostpointercapture"] as const) {
      handle.addEventListener(type, e => { if (e.pointerId === pointerId) finish(); }, options);
    }
    window.addEventListener("scroll", () => { if (active) draw(); }, options);
    window.addEventListener("resize", cancel.current, options);
    window.addEventListener("blur", cancel.current, options);
    window.addEventListener("keydown", e => { if (e.key === "Escape") finish(); }, options);
  };
}
