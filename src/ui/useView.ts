import { type RefObject, useEffect, useState } from "react";

export type View = { x: number; y: number; w: number };

/** 画布的缩放：滚轮以鼠标为中心缩放，没动过时自动显示全部 */
export function useView(svg: RefObject<SVGSVGElement | null>, fit: (ratio: number, width: number) => View) {
  const [[ratio, width], setSize] = useState([0.7, 1000]);
  const [view, setView] = useState<View>();
  const v = view ?? fit(ratio, width);
  useEffect(() => {
    const el = svg.current!;
    const size = new ResizeObserver(() => setSize([el.clientHeight / Math.max(1, el.clientWidth), el.clientWidth]));
    size.observe(el);
    return () => size.disconnect();
  }, []);
  useEffect(() => {
    const el = svg.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const box = el.getBoundingClientRect();
      const [fx, fy] = [(e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height];
      const w = Math.min(1000, Math.max(10, v.w * Math.exp(e.deltaY * 0.0015)));
      setView({ w, x: v.x + fx * (v.w - w), y: v.y + fy * (v.w - w) * ratio });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  });
  return { v, ratio, width, setView };
}
