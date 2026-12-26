import { type Rect, rect } from "./plane.ts";
import { DEFAULTS, type ModuleDef, type PinInfo, type PinRow, type Project, type Route, type Settings, type Vec } from "./types.ts";

export type Pin = PinInfo & { ref: string; at: Vec; group: string; kind: "pad" | "header" | "exit" };
export type Window = { group: string; rect: Rect; kind: "pad" | "header" };
export type PlacedModule = { id: string; def: ModuleDef; pocket: Rect; outline: Rect; /** 插口那一边离板边多远 */ port?: { name: string; gap: number }; bumps: (Rect & { height: number })[] };
export type ExitZone = { id: string; layer: number; rect: Rect };
export type RoutedWire = { route: Route; points: Vec[]; pins: Pin[]; od: number; groove: number };

/** 一排里第 k 针相对模组中心的位置 */
export const pinAt = (r: PinRow, k: number): Vec => { const d = r.offsets?.[k] ?? r.pitch * k; return r.dir === "x" ? [r.at[0] + d, r.at[1]] : [r.at[0], r.at[1] + d]; };

/** 从项目算出所有实际位置；几何、检查、装配单都只看这份结果。 */
export type Layout = {
  size: Vec;
  layerCount: number;
  s: Settings;
  pins: Map<string, Pin>;
  modules: PlacedModule[];
  windows: Window[];
  exits: ExitZone[];
  wires: RoutedWire[];
  screws: Vec[];
  locators: Vec[];
  /** 底板：模组下方厚度、总厚 */
  floor: number;
  base: number;
  /** 每层厚度和它靠底板那一面到底板背面的距离 */
  layers: { thickness: number; start: number }[];
  stack: number;
};

export function layoutOf(p: Project): Layout {
  const s: Settings = { ...DEFAULTS, ...p.settings };
  const pins = new Map<string, Pin>();
  const addPin = (pin: Pin) => {
    if (pins.has(pin.ref)) throw new Error(`针脚名称重复：${pin.ref}`);
    pins.set(pin.ref, pin);
  };
  const windows: Window[] = [];
  const inset = (r: Rect): Rect => ({
    min: [Math.max(r.min[0], s.minWall), Math.max(r.min[1], s.minWall)],
    max: [Math.min(r.max[0], p.size[0] - s.minWall), Math.min(r.max[1], p.size[1] - s.minWall)],
  });

  const modules = p.place.map((m): PlacedModule => {
    const def = p.modules[m.module];
    if (!def) throw new Error(`项目里没有模组：${m.module}`);
    const quarter = m.rot / 90;
    const turn = ([x, y]: Vec): Vec => [[x, y], [-y, x], [-x, -y], [y, -x]][quarter] as Vec;
    const put = (v: Vec): Vec => { const t = turn(v); return [m.at[0] + t[0], m.at[1] + t[1]]; };
    const sized = (c: Vec, [w, h]: Vec, grow = 0) =>
      quarter % 2 ? rect(put(c), h + grow, w + grow) : rect(put(c), w + grow, h + grow);

    def.rows.forEach((row, i) => {
      const group = `${m.id}#${i}`;
      const at = row.pins.map((_, k) => pinAt(row, k));
      row.pins.forEach((pin, k) =>
        addPin({ ...pin, ...m.pins?.[pin.name], name: pin.name, ref: `${m.id}.${pin.name}`, group, kind: row.kind, at: put(at[k]) }));
      const [xs, ys] = [0, 1].map((k) => { const v = at.map((q) => q[k]); return [Math.min(...v), Math.max(...v)]; });
      const span = Math.max(xs[1] - xs[0], ys[1] - ys[0]);
      const mid: Vec = [(xs[0] + xs[1]) / 2, (ys[0] + ys[1]) / 2];
      const long = span + 2 * s.windowEnd;
      const r = inset(sized(mid, row.dir === "x" ? [long, s.windowWidth] : [s.windowWidth, long]));
      windows.push({ group, rect: r, kind: row.kind });
    });

    const outline = sized([0, 0], def.size);
    const pocket = sized([0, 0], def.size, 2 * s.moduleClearance);
    // 逆时针每转 90 度，右边变上边，上边变左边
    const turned = def.port && (["right", "top", "left", "bottom"] as const)[(["right", "top", "left", "bottom"].indexOf(def.port.side) + quarter) % 4];
    const gap = { right: p.size[0] - outline.max[0], left: outline.min[0], top: p.size[1] - outline.max[1], bottom: outline.min[1] };
    return { id: m.id, def, outline, pocket, ...(turned && { port: { name: def.port!.name, gap: gap[turned] } }), bumps: (def.bumps ?? []).map((b) => ({ ...sized(b.at, b.size, 2 * s.moduleClearance), height: b.height })) };
  });

  for (const e of p.exits) {
    const v = e.side === "left" || e.side === "right";
    const edge = e.side === "right" ? p.size[0] : e.side === "top" ? p.size[1] : 0;
    e.pins.forEach((pin, k) => {
      const along = e.at + e.pitch * k;
      addPin({ ...pin, ref: `${e.id}.${pin.name}`, group: e.id, kind: "exit", at: v ? [edge, along] : [along, edge] });
    });
  }

  const wires = p.routes.map((route): RoutedWire => {
    const wire = p.wires[route.wire];
    if (!wire) throw new Error(`${route.id}：线材表里没有 ${route.wire}`);
    if (!Number.isInteger(route.layer) || route.layer < 1 || route.layer > p.layers) throw new Error(`${route.id}：没有第 ${route.layer} 层`);
    const used: Pin[] = [];
    const points = route.path.map((q) => {
      if (typeof q !== "string") return q;
      const pin = pins.get(q);
      if (!pin) throw new Error(`${route.id}：找不到针脚 ${q}`);
      used.push(pin);
      return pin.at;
    });
    if (typeof route.path[0] !== "string" || typeof route.path.at(-1) !== "string" || used.length < 2)
      throw new Error(`${route.id}：线的两端都要是针脚`);
    return { route, points, pins: used, od: wire.od, groove: wire.od + s.grooveClearance };
  });

  const exits = p.exits.map((e): ExitZone => {
    const mine = wires.filter((w) => w.pins.some((q) => q.group === e.id));
    const layer = Math.max(1, ...mine.map((w) => w.route.layer));
    // 还没画线时先用接线表的线种，免得画完后变大
    const planned = (p.nets ?? []).filter((n) => n.pins.some((r) => pins.get(r)?.group === e.id)).map((n) => (p.wires[n.wire]?.od ?? 0) + s.grooveClearance);
    const thinnest = Math.min(...Object.values(p.wires).map((w) => w.od)) + s.grooveClearance;
    const half = Math.max(thinnest, ...planned, ...mine.map((w) => w.groove)) / 2;
    const v = e.side === "left" || e.side === "right";
    const lo = e.at - half - s.minWall;
    const hi = e.at + e.pitch * (e.pins.length - 1) + half + s.minWall;
    const far = e.side === "right" ? p.size[0] : e.side === "top" ? p.size[1] : 0;
    const inward = far ? -1 : 1;
    const at = (along: number, depth: number): Vec => (v ? [far + inward * depth, along] : [along, far + inward * depth]);
    const box = (c: Vec, along: number, deep: number) => (v ? rect(c, deep, along) : rect(c, along, deep));
    return {
      id: e.id,
      layer,
      rect: box(at((lo + hi) / 2, s.exitZone / 2), hi - lo, s.exitZone),
    };
  });

  const bump = Math.max(0, ...modules.flatMap((m) => m.bumps.map((b) => b.height)));
  const floor = Math.max(s.baseFloor, bump ? bump + 0.4 : 0);
  let stack = 0;
  const layers = Array.from({ length: p.layers }, (_, i) => {
    const ods = wires.filter((w) => w.route.layer === i + 1).map((w) => w.od);
    const start = stack;
    // 贴着底板那层太薄时，线会落在排针的塑料座旁边，碰不到针；加厚到够焊
    const reach = i === 0 && windows.some((w) => w.kind === "header") ? s.headerPlastic - floor + Math.min(1, s.headerPin) : 0;
    const thickness = Math.max(Math.max(1, ...ods) + s.layerFloor, reach);
    stack += thickness;
    return { thickness, start };
  });
  return {
    size: p.size, layerCount: p.layers, s, pins, modules, windows, exits, wires, screws: p.screws, locators: p.locators,
    floor, base: floor + Math.max(0, ...modules.map((m) => m.def.pcb)), layers, stack,
  };
}

/** 排针露出来的金属，有多长落在这一层的线旁边；太短就不好焊 */
export function pinContact(l: Layout, layer: number, od: number): number {
  const { start, thickness } = l.layers[layer - 1];
  const from = start + thickness - od;
  const metal = l.s.headerPlastic - l.floor;
  return Math.max(0, Math.min(from + od, metal + l.s.headerPin) - Math.max(from, metal));
}
export const MIN_CONTACT = 1 - 1e-6;
