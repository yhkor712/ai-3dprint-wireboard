import { type PointerEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { check } from "../core/check.ts";
import { inkOn, labelsOf, sideBySide, tagsOf, titleOf, wide } from "../core/drawing.ts";
import { exitMiddle, type Hole, ownerOf, snap } from "../core/edit.ts";
import { type Layout, layoutOf, type Pin, type RoutedWire } from "../core/layout.ts";
import { drawnLinks, missingLinks } from "../core/nets.ts";
import type { Rect } from "../core/plane.ts";
import type { Problem } from "../core/solve.ts";
import type { Project, Vec } from "../core/types.ts";
import type { Picked } from "./Cards.tsx";
import type { Picture } from "./model.ts";
import { useView, type View } from "./useView.ts";

type Thing = { kind: "module" | "exit" | Hole; id: string };
type Props = {
  project: Project;
  /** 填资料时可以拖动和接线；看结果时只能看 */
  editing: boolean;
  /** 看结果时只看哪一层，0 是全部 */
  layer: number;
  picked?: Picked;
  pictures: Record<string, Picture>;
  problems: Problem[];
  /** 贴在出问题的地方旁边 */
  tip?: { at?: Vec; content: ReactNode };
  onPick: (q?: Picked) => void;
  onDrag: (q: Thing, to: Vec) => void;
  onDragEnd: () => void;
  onConnect: (a: string, b: string) => void;
  onDrop: (name: string, files: File[], at: Vec) => void;
};
type Drag =
  | { type: "pan"; x: number; y: number; view: View; moved: boolean }
  | { type: "thing"; thing: Thing; offset: Vec; start: Vec; moved: boolean }
  | { type: "pin"; ref: string; start: Vec; moved: boolean };

const GRID = 0.5;
const TIP = 250;
const SIDE = 310;

/** 第 2 层以后在线中间加白色记号，每层不一样 */
const DASH = [undefined, "1.7 1.5", "0 1.5", "3.4 1.1 0 1.1"];
export const dash = (layer: number) => (layer < 2 ? undefined : DASH[1 + ((layer - 2) % 3)]);

/** 走好的线：每根都有白边，交叉时看得出谁在上面；线上写着从哪到哪 */
function Wires({ l, layer, over, netOf, avoid }: { l: Layout; layer: number; over?: string; netOf: (w: RoutedWire) => string; avoid: Rect[] }) {
  // 只看一层时照实际位置画；全部一起看时，上下叠住的画成并排
  const lines = useMemo(() => (layer ? l.wires.filter((w) => w.route.layer === layer).map((wire) => ({ wire, points: wire.points })) : sideBySide(l)), [l, layer]);
  const tags = useMemo(() => tagsOf(l, lines, avoid), [l, lines, avoid]);
  const path = (points: Vec[]) => points.map((q) => q.join(",")).join(" ");
  // 指着的那一组画在最上面，不会被别条压住
  const order = [...lines].sort((a, b) => Number(netOf(a.wire) === over) - Number(netOf(b.wire) === over) || b.wire.route.layer - a.wire.route.layer);
  const here = new Set(lines.map((q) => netOf(q.wire)));
  return <>
    {layer > 0 && l.wires.filter((w) => w.route.layer !== layer).map((w) => {
      // 这一层的线到另一层接着走的，用同样的颜色画细线
      const goes = here.has(netOf(w)) && (!over || over === netOf(w));
      return <polyline key={w.route.id} className={`wire ${goes ? "goes" : "faint"}`} points={path(w.points)} stroke={goes ? w.route.color : undefined} />;
    })}
    {order.map(({ wire: w, points }) => {
      const dim = over && over !== netOf(w);
      const mid = !layer && dash(w.route.layer);
      return (
        <g key={w.route.id} data-net={netOf(w)} className={dim ? "dim" : ""}>
          {!dim && <polyline className="wire edge" points={path(points)} strokeWidth={w.od + 0.7} />}
          <polyline className="wire" points={path(points)} stroke={w.route.color} strokeWidth={w.od} />
          {mid && <polyline className="wire mid" points={path(points)} strokeDasharray={mid} />}
          {tags.filter((t) => t.route === w.route.id).map((t, i) => <g key={i}>
            {mid && <line x1={t.from[0]} y1={t.from[1]} x2={t.to[0]} y2={t.to[1]} stroke={w.route.color} strokeWidth={w.od * 0.9} />}
            <text className="tag" fontSize={t.size} textAnchor="middle" style={{ fill: inkOn(w.route.color) }} transform={`translate(${t.at[0]} ${t.at[1]}) scale(1 -1) rotate(${-t.turn})`} dy=".35em">{t.text}</text>
          </g>)}
        </g>
      );
    })}
  </>;
}

/** 接线画成弯一点的，不从别的脚位上面经过，也不和别条线叠在一起，免得看成接错 */
function curves<T extends { a: Pin; b: Pin }>(links: T[], pins: Pin[]): (T & { d: string })[] {
  const drawn: Vec[] = [];
  return links.map((k) => {
    const [a, b] = [k.a.at, k.b.at];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const normal: Vec = [(b[1] - a[1]) / long, (a[0] - b[0]) / long];
    const others = pins.filter((q) => q.ref !== k.a.ref && q.ref !== k.b.ref);
    let best = { cost: Infinity, c: a, points: [] as Vec[] };
    for (const bow of [0, 2, -2, 4, -4, 6, -6, 9, -9, 12, -12]) {
      const c: Vec = [(a[0] + b[0]) / 2 + normal[0] * bow, (a[1] + b[1]) / 2 + normal[1] * bow];
      const steps = Math.max(4, Math.ceil(long));
      const points = Array.from({ length: steps - 1 }, (_, i): Vec => {
        const t = (i + 1) / steps;
        return [0, 1].map((n) => (1 - t) ** 2 * a[n] + 2 * t * (1 - t) * c[n] + t * t * b[n]) as Vec;
      });
      const near = (list: Vec[], limit: number) => points.filter((q) => list.some((o) => Math.hypot(o[0] - q[0], o[1] - q[1]) < limit)).length;
      const cost = near(others.map((q) => q.at), 1.15) * 20 + Math.max(0, near(drawn, 0.5) - 2) * 4 + Math.abs(bow);
      if (cost < best.cost) best = { cost, c, points };
    }
    drawn.push(...best.points);
    return { ...k, d: `M${a} Q${best.c} ${b}` };
  });
}

export function Board(props: Props) {
  const { project: p, editing, layer, picked } = props;
  const l = useMemo(() => layoutOf(p), [p]);
  const [W, H] = l.size;
  const svg = useRef<SVGSVGElement>(null);
  const world = useRef<SVGGElement>(null);
  const drag = useRef<Drag | undefined>(undefined);
  const [from, setFrom] = useState<string>();
  const [mouse, setMouse] = useState<Vec>();
  const [hot, setHot] = useState<string>();
  /** 看结果时指着哪一组线 */
  const [over, setOver] = useState<string>();
  const { v, ratio, width, setView } = useView(svg, (ratio, width) => {
    // 两边留出小卡片和模组窗口的位置，打开时不会盖住板子
    // 看结果时没有小卡片，板子尽量画大
    const w = editing ? Math.max(W + 36, (H + 14) / ratio, width > 900 ? (W * width) / (width - 2 * SIDE) : 0) : Math.max(W + (p.exits.length ? 30 : 8), (H + 6) / ratio);
    return { w, x: W / 2 - w / 2, y: H / 2 - (w * ratio) / 2 };
  });

  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setFrom(undefined); };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
  useEffect(() => { if (!editing || (from && !l.pins.has(from))) setFrom(undefined); }, [editing, l, from]);

  const toWorld = (e: { clientX: number; clientY: number }): Vec => {
    const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(world.current!.getScreenCTM()!.inverse());
    return [q.x, q.y];
  };
  const nearest = (at: Vec): Pin | undefined => {
    let best: Pin | undefined;
    let limit = 1.25;
    for (const q of l.pins.values()) {
      const d = Math.hypot(q.at[0] - at[0], q.at[1] - at[1]);
      if (d < limit) [best, limit] = [q, d];
    }
    return best;
  };
  const originOf = (t: Thing): Vec => {
    if (t.kind === "module") return p.place.find((m) => m.id === t.id)!.at;
    if (t.kind === "exit") return exitMiddle(p, p.exits.find((e) => e.id === t.id)!);
    return p[t.kind === "screw" ? "screws" : "locators"][+t.id];
  };

  const down = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button > 2) return;
    const at = toWorld(e);
    svg.current!.setPointerCapture(e.pointerId);
    const pan = () => { drag.current = { type: "pan", x: e.clientX, y: e.clientY, view: v, moved: false }; };
    if (!editing || e.button) return pan();
    const pin = nearest(at);
    if (pin) {
      if (from && from !== pin.ref) { props.onConnect(from, pin.ref); setFrom(undefined); return; }
      drag.current = { type: "pin", ref: pin.ref, start: [e.clientX, e.clientY], moved: false };
      setMouse(at);
      setFrom(from === pin.ref ? undefined : pin.ref);
      return;
    }
    const target = (e.target as Element).closest<SVGElement>("[data-kind]");
    if (target?.dataset.kind === "net") return props.onPick({ kind: "net", id: target.dataset.id! });
    if (!target) return pan();
    const thing = { kind: target.dataset.kind, id: target.dataset.id } as Thing;
    const o = originOf(thing);
    drag.current = { type: "thing", thing, offset: [o[0] - at[0], o[1] - at[1]], start: [e.clientX, e.clientY], moved: false };
  };
  const move = (e: PointerEvent<SVGSVGElement>) => {
    if (!editing && !drag.current) setOver((e.target as Element).closest<SVGElement>("[data-net]")?.dataset.net);
    const d = drag.current;
    const at = toWorld(e);
    if (editing && (!d || d.type === "pin")) { setHot(nearest(at)?.ref); if (from) setMouse(at); }
    if (!d) return;
    const [x, y] = d.type === "pan" ? [d.x, d.y] : d.start;
    if (Math.hypot(e.clientX - x, e.clientY - y) > 4) d.moved = true;
    if (!d.moved) return;
    if (d.type === "pan") {
      const k = d.view.w / svg.current!.clientWidth;
      setView({ ...d.view, x: d.view.x - (e.clientX - x) * k, y: d.view.y - (e.clientY - y) * k });
    } else if (d.type === "thing") props.onDrag(d.thing, [snap(at[0] + d.offset[0], GRID), snap(at[1] + d.offset[1], GRID)]);
  };
  const up = (e: PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    drag.current = undefined;
    if (d?.type === "pin") {
      // 没拉动就是点一下，接着点另一个脚位
      if (!d.moved) return;
      const pin = nearest(toWorld(e));
      if (pin && pin.ref !== d.ref) props.onConnect(d.ref, pin.ref);
      setFrom(undefined);
    } else if (d?.type === "pan") { if (!d.moved) { setFrom(undefined); props.onPick(undefined); } }
    else if (d) { if (d.moved) props.onDragEnd(); else props.onPick(d.thing); }
  };

  const bad = useMemo(() => new Set(editing ? check({ ...p, routes: [] }, layoutOf({ ...p, routes: [] })).filter((i) => i.level === "错误").flatMap((i) => i.targets) : []), [p, editing]);
  const chosen = picked && picked.kind !== "board" ? `${picked.kind}:${picked.id}` : "";
  const mode = (key: string) => `${chosen === key ? "on" : ""} ${bad.has(key) ? "bad" : ""}`;
  const text = (at: Vec, size: number, content: string, cls: string, anchor: "start" | "middle" | "end", key: string, turn = 0) => (
    <text key={key} className={cls} fontSize={size} textAnchor={anchor} transform={`translate(${at[0]} ${at[1]}) scale(1 -1)${turn ? ` rotate(${turn})` : ""}`} dy=".35em">{content}</text>
  );
  const box = (r: Rect, cls: string, key?: string | number) => <rect key={key} className={cls} x={r.min[0]} y={r.min[1]} width={r.max[0] - r.min[0]} height={r.max[1] - r.min[1]} />;
  const links = useMemo(() => curves((p.nets ?? []).flatMap((n) => (editing ? drawnLinks : missingLinks)(p, l, n).map(([a, b]) => ({ net: n, a, b }))), [...l.pins.values()]), [p, l, editing]);
  const nets = useMemo(() => new Map((p.nets ?? []).flatMap((n) => n.pins.map((r) => [r, n.id] as const))), [p]);
  const netOf = (w: RoutedWire) => nets.get(w.pins[0].ref) ?? w.route.id;
  /** 看结果时，没接线的脚位、没指着的那几组都画淡 */
  const idle = (ref: string) => !editing && (over ? nets.get(ref) !== over : !nets.has(ref));
  const labels = useMemo(() => labelsOf(l), [l]);
  const titles = useMemo(() => l.modules.map((m) => ({ id: m.id, ...titleOf(m, l) })), [l]);
  const avoid = useMemo(() => [...labels.map((q) => q.rect), ...titles.map(({ id, at, size }): Rect => { const w = (wide(id) * size) / 2; return { min: [at[0] - w, at[1] - size / 2], max: [at[0] + w, at[1] + size / 2] }; })], [labels, titles]);
  const start = from ? l.pins.get(from) : undefined;
  const end = start && (hot && hot !== from ? l.pins.get(hot)!.at : mouse);

  // 小卡片的位置：出问题的地方右边，放不下就放左边
  const tip = props.tip;
  const k = width / v.w;
  const spot = tip?.at && [(tip.at[0] - v.x) * k, (H - tip.at[1] - v.y) * k];
  const height = width * ratio;
  const tipStyle = spot
    ? { left: Math.min(width - TIP - 12, Math.max(12, spot[0] + 48 + TIP > width ? spot[0] - TIP - 48 : spot[0] + 48)), top: Math.min(Math.max(12, height - 170), Math.max(12, spot[1] - 40)) }
    : { left: (width - TIP) / 2, top: 16 };

  return (
    <div className="board">
      <svg
        ref={svg} className={editing ? `editing ${hot ? "at-pin" : ""}` : ""} viewBox={`${v.x} ${v.y} ${v.w} ${v.w * ratio}`} role="application" aria-label={editing ? "摆放和接线" : "走线结果"}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { if (drag.current?.type === "thing") props.onDragEnd(); drag.current = undefined; }} onPointerLeave={() => { setHot(undefined); setOver(undefined); }}
        onDoubleClick={(e) => { if (!(e.target as Element).closest("[data-kind]")) setView(undefined); }} onContextMenu={(e) => e.preventDefault()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); e.stopPropagation(); const at = toWorld(e); props.onDrop(e.dataTransfer.getData("text/plain"), [...e.dataTransfer.files], [snap(at[0], GRID), snap(at[1], GRID)]); }}
      >
        <g ref={world} transform={`translate(0 ${H}) scale(1 -1)`}>
          <rect className="plate" width={W} height={H} rx="1" />
          {l.exits.map((e) => <g key={e.id} data-kind="exit" data-id={e.id} className={`exit ${mode(`exit:${e.id}`)}`}>{box(e.rect, "zone")}</g>)}
          {([["screw", l.screws, l.s.screwHole], ["locator", l.locators, l.s.pinHole]] as const).map(([kind, list, d]) => list.map((c, i) => (
            <circle key={kind + i} data-kind={kind} data-id={i} className={`hole ${mode(`${kind}:${i}`)}`} cx={c[0]} cy={c[1]} r={d / 2} />
          )))}
          {l.modules.map((m, i) => {
            const { at, rot } = p.place[i];
            const pic = m.def.stl && props.pictures[m.def.name];
            return (
              <g key={m.id} data-kind="module" data-id={m.id} className={`module ${editing ? "" : "ghost"} ${mode(`module:${m.id}`)}`}>
                {box(m.outline, "body")}
                {pic && editing && <image href={pic.url} width={pic.size[0]} height={pic.size[1]} preserveAspectRatio="none" transform={`translate(${at[0]} ${at[1]}) rotate(${rot}) scale(1 -1) translate(${-pic.size[0] / 2} ${-pic.size[1] / 2})`} />}
              </g>
            );
          })}
          {!editing && <Wires l={l} layer={layer} over={over} netOf={netOf} avoid={avoid} />}
          {titles.map(({ id, at, size }) => text(at, size, id, "name", "middle", id))}
          {links.map(({ net, a, b, d }) => (
            <g key={`${a.ref}|${b.ref}`} data-kind="net" data-id={net.id} className={`link ${chosen === `net:${net.id}` ? "on" : ""} ${editing || !p.routes.length ? "" : "missing"}`}>
              <path className="grab" d={d} />
              <path d={d} stroke={net.color} />
            </g>
          ))}
          {start && end && <line className="pull" x1={start.at[0]} y1={start.at[1]} x2={end[0]} y2={end[1]} />}
          {[...l.pins.values()].map((q) => <circle key={q.ref} className={`pin ${q.type} ${q.ref === from ? "from" : ""} ${idle(q.ref) ? "idle" : ""}`} cx={q.at[0]} cy={q.at[1]} r={q.ref === hot || q.ref === from ? 1.05 : 0.75}><title>{q.ref.replace(".", "  ")}</title></circle>)}
          {labels.map((q) => text(q.at, 1.25, q.name, `label ${idle(q.ref) ? "idle" : ""}`, q.anchor, q.ref, q.turn))}
          {p.exits.flatMap((e) => e.pins.map((q) => {
            const { at, ref } = l.pins.get(`${e.id}.${q.name}`)!;
            const name = `${e.id} ${q.name}`;
            if (e.side === "left" || e.side === "right") return text([at[0] + (e.side === "left" ? -1.8 : 1.8), at[1]], 1.8, name, "label", e.side === "left" ? "end" : "start", ref);
            return text([at[0], at[1] + (e.side === "top" ? 1.8 : -1.8)], 1.6, name, "label", e.side === "top" ? "start" : "end", ref, -90);
          }))}
          {props.problems.map((q, i) => q.at && <circle key={i} className="mark" cx={q.at[0]} cy={q.at[1]} r="4" />)}
        </g>
      </svg>
      {tip && <div className="tip" role="alert" style={{ ...tipStyle, width: TIP }}>{tip.content}</div>}
    </div>
  );
}
