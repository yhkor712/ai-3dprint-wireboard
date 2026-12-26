import { type Layout, MIN_CONTACT, type Pin, pinContact, type RoutedWire } from "./layout.ts";
import { clearOfSelf, dist, outsideCircle, rect, rectGap, type Rect, type Segment, segmentGap, segments, segmentToRect } from "./plane.ts";
import { checkCircuit } from "./circuit.ts";
import { missingLinks } from "./nets.ts";
import type { Project, Vec } from "./types.ts";

/** targets 例如 "module:ESP"、"route:5V"，画面用来标示位置 */
export type Issue = { level: "错误" | "警告"; message: string; targets: string[]; /** 只是资料没填，算不出来 */ lack?: boolean };
const TOL = 1e-6;
/** 插口离板边多远以内，插头还插得进 */
export const PORT_GAP = 3;
const mm = (v: number) => `${v.toFixed(2)} mm`;

export function check(p: Project, l: Layout): Issue[] {
  const issues: Issue[] = [];
  const error = (message: string, ...targets: string[]) => issues.push({ level: "错误", message, targets });
  const warn = (message: string, ...targets: string[]) => issues.push({ level: "警告", message, targets });
  const { s } = l;
  const [W, H] = l.size;

  // ---- 摆放 ----
  const holes: { name: string; rect: Rect; r: number }[] = [
    ...l.screws.map((c, i) => ({ name: `螺丝孔 ${i + 1}`, rect: rect(c, 0, 0), r: s.screwHole / 2 })),
    ...l.locators.map((c, i) => ({ name: `定位孔 ${i + 1}`, rect: rect(c, 0, 0), r: s.pinHole / 2 })),
  ];
  l.modules.forEach((m, i) => l.modules.slice(i + 1).forEach((n) => {
    if (rectGap(m.pocket, n.pocket) < s.minWall - TOL) error(`模组 ${m.id} 和 ${n.id} 太近或重叠`, `module:${m.id}`, `module:${n.id}`);
  }));
  l.modules.forEach((m) => {
    if (m.outline.min[0] < -TOL || m.outline.min[1] < -TOL || m.outline.max[0] > W + TOL || m.outline.max[1] > H + TOL)
      error(`模组 ${m.id} 超出板子`, `module:${m.id}`);
    for (const h of holes)
      if (rectGap(m.pocket, h.rect) - h.r < s.minWall - TOL) error(`${h.name} 碰到模组 ${m.id} 的槽`, `module:${m.id}`);
  });
  l.exits.forEach((e, i) => l.exits.slice(i + 1).forEach((o) => {
    // 边缘已经含隔墙，两组可以贴着，但不能交叠
    if ([0, 1].every((k) => e.rect.min[k] < o.rect.max[k] - 0.01 && o.rect.min[k] < e.rect.max[k] - 0.01)) error(`外接线 ${e.id} 和 ${o.id} 叠在一起`, `exit:${e.id}`, `exit:${o.id}`);
  }));
  for (const m of l.modules) if (m.port && m.port.gap > PORT_GAP + TOL) warn(`${m.id} 的 ${m.port.name} 离板边 ${m.port.gap.toFixed(1)} mm，插头会被板子挡住`, `module:${m.id}`);
  const unmeasured = l.modules.filter((m) => !m.def.measured);
  if (unmeasured.length) warn(`打印前要量：${[...new Set(unmeasured.map((m) => m.def.name))].join("、")} 还没用实物核对`, `module:${unmeasured[0].id}`);
  holes.forEach((h, i) => {
    const edge = Math.min(h.rect.min[0], h.rect.min[1], W - h.rect.max[0], H - h.rect.max[1]) - h.r;
    if (edge < s.edgeWall - TOL) error(`${h.name} 离板边太近`);
    for (const k of holes.slice(i + 1))
      if (rectGap(h.rect, k.rect) - h.r - k.r < s.minWall - TOL) error(`${h.name} 和 ${k.name} 太近`);
    for (const w of l.windows)
      if (rectGap(h.rect, w.rect) - h.r < s.minWall - TOL) error(`${h.name} 碰到 ${w.group.split("#")[0]} 的焊接窗口`, `module:${w.group.split("#")[0]}`);
  });

  for (const q of l.pins.values()) {
    const win = l.windows.find((w) => w.group === q.group);
    if (!win) continue;
    const room = Math.min(q.at[0] - win.rect.min[0], q.at[1] - win.rect.min[1], win.rect.max[0] - q.at[0], win.rect.max[1] - q.at[1]);
    // 2.54 mm 排针的塑料座从针中心往外 1.27 mm
    if (room < 1.3) error(`针脚 ${q.ref} 离窗口边只有 ${mm(room)}，排针座或烙铁放不进`, `module:${q.group.split("#")[0]}`);
  }

  // ---- 走线 ----
  for (const w of l.wires) {
    const id = w.route.id;
    const segs = segments(w.points);
    const half = w.groove / 2;
    for (const [a, b] of segs) {
      const [dx, dy] = [Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])];
      if (dx > 1e-3 && dy > 1e-3 && Math.abs(dx - dy) > 1e-3)
        error(`线 ${id} 从 (${a}) 到 (${b}) 不是直角或 45 度`, `route:${id}`);
    }
    w.points.forEach((q, i) => {
      if (w.pins.some((pin) => pin.kind === "exit" && pin.at === q)) {
        if (i > 0 && i < w.points.length - 1) error(`外接线必须在线 ${id} 的末端`, `route:${id}`);
        const next = w.points[i === 0 ? 1 : i - 1];
        const vertical = q[1] === 0 || q[1] === H;
        if (Math.abs(q[vertical ? 0 : 1] - next[vertical ? 0 : 1]) > 1e-3 || dist(q, next) < s.exitZone)
          error(`线 ${id} 在板边要垂直板边走至少 ${s.exitZone} mm`, `route:${id}`);
      } else if (Math.min(q[0], q[1], W - q[0], H - q[1]) - half < s.edgeWall - TOL) error(`线 ${id} 在 (${q}) 离板边太近`, `route:${id}`);
    });
    const toRect = (r: Rect) => Math.min(...segs.map((g) => segmentToRect(g, r)));
    for (const h of holes)
      if (toRect(h.rect) - h.r - half < s.minWall - TOL) error(`线 ${id} 离 ${h.name} 太近`, `route:${id}`);
    for (const win of l.windows)
      if (!w.pins.some((q) => q.group === win.group) && toRect(win.rect) - half < s.minWall - TOL)
        error(`线 ${id} 碰到 ${win.group.split("#")[0]} 的焊接窗口，但没有接那一排`, `route:${id}`);
    for (const pin of l.pins.values()) {
      if (w.pins.includes(pin) || !w.pins.some((q) => q.group === pin.group)) continue;
      const gap = Math.min(...segs.map((g) => segmentToRect(g, rect(pin.at, 0, 0)))) - w.od / 2;
      if (gap < 1 - TOL) error(`线 ${id} 压到没有要接的针脚 ${pin.ref}`, `route:${id}`);
    }
  }
  l.wires.forEach((a, i) => {
    for (const b of l.wires.slice(i + 1)) {
      if (a.route.layer !== b.route.layer) continue;
      // 接在同一针脚的两根线，在焊接窗口内可以靠在一起
      const shared = a.pins.filter((q) => b.pins.includes(q));
      const trim = (w: RoutedWire) =>
        shared.reduce((gs, q) => gs.flatMap((g) => outsideCircle(g, q.at, s.windowWidth / 2 + s.minWall)), segments(w.points));
      const [A, B] = [trim(a), trim(b)];
      const gap = Math.min(Infinity, ...A.flatMap((x) => B.map((y) => segmentGap(x, y))));
      const wall = gap - (a.groove + b.groove) / 2;
      if (wall < -TOL) error(`第 ${a.route.layer} 层的线 ${a.route.id} 和 ${b.route.id} 重叠`, `route:${a.route.id}`, `route:${b.route.id}`);
      else if (wall < s.minWall - TOL) error(`第 ${a.route.layer} 层的线 ${a.route.id} 和 ${b.route.id} 之间槽壁只有 ${mm(wall)}`, `route:${a.route.id}`, `route:${b.route.id}`);
    }
  });
  // 同一根线自己也不能叠到自己
  for (const w of l.wires) {
    const legs: { points: Vec[]; segs: Segment[]; from: Pin; to: Pin }[] = [];
    let start = 0;
    w.points.forEach((q, i) => {
      const n = legs.length;
      if (i > 0 && w.pins[n + 1]?.at === q) { legs.push({ points: w.points.slice(start, i + 1), segs: segments(w.points.slice(start, i + 1)), from: w.pins[n], to: w.pins[n + 1] }); start = i; }
    });
    const bad = legs.some((a, i) =>
      !clearOfSelf(a.points, w.groove + s.minWall) ||
      legs.slice(i + 1).some((b) => {
        const shared = [a.from, a.to].filter((q) => q === b.from || q === b.to);
        const trim = (gs: Segment[]) => shared.reduce((r, q) => r.flatMap((g) => outsideCircle(g, q.at, s.windowWidth / 2 + s.minWall)), gs);
        return trim(a.segs).some((x) => trim(b.segs).some((y) => segmentGap(x, y) - w.groove < s.minWall - TOL));
      }));
    if (bad) error(`线 ${w.route.id} 自己叠在一起或靠得太近`, `route:${w.route.id}`);
  }
  for (const e of l.exits) {
    const layers = new Set(l.wires.filter((w) => w.pins.some((q) => q.group === e.id)).map((w) => w.route.layer));
    if (layers.size > 1) error(`外接线 ${e.id} 的线要在同一层`, `exit:${e.id}`);
  }

  // ---- 电路 ----
  const links = new Map<Pin, { to: Pin; wire: RoutedWire }[]>();
  const link = (from: Pin, to: Pin, wire: RoutedWire) => links.set(from, [...(links.get(from) ?? []), { to, wire }]);
  for (const w of l.wires) w.pins.slice(1).forEach((q, i) => { link(w.pins[i], q, w); link(q, w.pins[i], w); });
  const seen = new Set<Pin>();
  for (const start of links.keys()) {
    if (seen.has(start)) continue;
    const net: Pin[] = [];
    const visit = (q: Pin) => { if (seen.has(q)) return; seen.add(q); net.push(q); links.get(q)!.forEach((e) => visit(e.to)); };
    visit(start);
    const names = net.map((q) => q.ref).join("、");
    const on = l.wires.filter((w) => net.includes(w.pins[0])).map((w) => `route:${w.route.id}`);
    if (net.some((q) => q.type === "power") && net.some((q) => q.type === "ground")) error(`电源和地接在一起：${names}`, ...on);
    const volts = [...new Set(net.filter((q) => q.volts !== undefined).map((q) => q.volts))];
    if (volts.length > 1) error(`不同电压接在一起（${volts.join(" V、")} V）：${names}`, ...on);

    // 从供电端往外走，每一段的电流是它后面所有针脚的总和
    const edges = net.reduce((n, q) => n + links.get(q)!.length, 0) / 2;
    const sources = net.filter((q) => q.source);
    if (!net.some((q) => q.amps)) continue;
    if (!sources.length && p.nets) continue; // 电路检查会说没有供电端
    // 地有好几个回流点时分不清谁走哪段，但总和都受得了就没有问题
    const total = net.reduce((sum, q) => sum + (q.source ? 0 : q.amps ?? 0), 0);
    if (sources.length > 1 && edges === net.length - 1 && net.every((q) => q.type === "ground")
      && l.wires.filter((w) => net.includes(w.pins[0])).every((w) => p.wires[w.route.wire].maxAmps >= total)) continue;
    if (sources.length !== 1 || edges !== net.length - 1) {
      issues.push({ level: "警告", message: `算不出分段电流（供电端要刚好一个，且不能绕成一圈）：${names}`, targets: on, lack: true });
      continue;
    }
    const flow = (q: Pin, from?: Pin): number =>
      links.get(q)!.filter((e) => e.to !== from).reduce((sum, e) => {
        const amps = flow(e.to, q);
        const max = p.wires[e.wire.route.wire].maxAmps;
        if (amps > max + TOL) warn(`线 ${e.wire.route.id} 在 ${q.ref} → ${e.to.ref} 这段有 ${amps.toFixed(1)} A，超过 ${e.wire.route.wire} 的 ${max} A`, `route:${e.wire.route.id}`);
        return sum + amps;
      }, q.source ? 0 : (q.amps ?? 0));
    flow(sources[0]);
  }

  issues.push(...checkCircuit(p, l));

  // ---- 接线表 ----
  for (const n of p.nets ?? []) {
    const left = missingLinks(p, l, n).length;
    if (left) warn(`连线「${n.id}」还有 ${left} 段没画`, `net:${n.id}`);
  }
  for (const w of l.wires) {
    const nets = new Set(w.pins.map((q) => p.nets?.find((n) => n.pins.includes(q.ref))?.id));
    if (p.nets && nets.size > 1) error(`线 ${w.route.id} 把不同的连线接在一起`, `route:${w.route.id}`);
  }

  // ---- 焊接 ----
  const depth = l.floor + l.stack;
  if (l.windows.some((w) => w.kind === "pad") && depth > s.maxSolderDepth + TOL)
    warn(`焊盘离最外层 ${mm(depth)}，超过 ${s.maxSolderDepth} mm，可能焊不到`);
  const reported = new Set<string>();
  for (const w of l.wires) {
    const exposed = pinContact(l, w.route.layer, w.od);
    for (const q of w.pins)
      if (q.kind === "header" && exposed < MIN_CONTACT && !reported.has(q.ref + w.route.id)) {
        reported.add(q.ref + w.route.id);
        warn(`线 ${w.route.id} 在 ${q.ref} 的高度只碰到 ${mm(exposed)} 的针，可能焊不牢`, `route:${w.route.id}`);
      }
  }
  return issues;
}
