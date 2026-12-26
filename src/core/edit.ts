import { check } from "./check.ts";
import { layoutOf } from "./layout.ts";
import { dist } from "./plane.ts";
import type { Exit, ModuleDef, Net, Path, PinInfo, Placement, Project, Vec, WireDef } from "./types.ts";

/** 操作不被允许时的说明，画面直接显示给使用者 */
export class EditError extends Error {}

type At = (ref: string) => Vec;

const clean = (v: number) => Math.round(v * 1e4) / 1e4;
const point = (x: number, y: number): Vec => [clean(x), clean(y)];
const isRef = (q: string | Vec): q is string => typeof q === "string";
export const ownerOf = (ref: string) => ref.slice(0, ref.indexOf("."));
export const pinOf = (ref: string) => ref.slice(ref.indexOf(".") + 1);
export const snap = (v: number, grid: number) => clean(Math.round(v / grid) * grid);

export const DEFAULT_WIRES: Record<string, WireDef> = {
  "26AWG": { od: 1.5, maxAmps: 1 }, "22AWG": { od: 1.7, maxAmps: 3 }, "20AWG": { od: 1.8, maxAmps: 5 }, "18AWG": { od: 2.3, maxAmps: 8 },
};
export const WIRE_COLORS = { power: "red", ground: "black", signal: "royalblue" };

export function newProject(name: string, size: Vec = [90, 70]): Project {
  const [W, H] = size;
  return {
    schema: 1, name, size, layers: 2, settings: {}, wires: DEFAULT_WIRES, modules: {}, place: [], exits: [],
    screws: [[4.5, 4.5], [W - 4.5, 4.5], [4.5, H - 4.5], [W - 4.5, H - 4.5]],
    locators: [[Math.round(W * 0.42), 4.5], [Math.round(W * 0.58), H - 4.5]], nets: [], routes: [],
  };
}

export function unique(base: string, taken: string[]): string {
  if (!taken.includes(base)) return base;
  const dash = /\d$/.test(base) ? "-" : ""; // ESP32-C3 的第二个叫 ESP32-C3-2，不是 ESP32-C32
  let n = 2;
  while (taken.includes(`${base}${dash}${n}`)) n++;
  return `${base}${dash}${n}`;
}

export function validId(id: string, taken: string[]) {
  const t = id.trim();
  if (!t) throw new EditError("名称不能空白");
  if (/[.#:]/.test(t)) throw new EditError("名称不能包含 . # :");
  if (taken.includes(t)) throw new EditError(`已经有 ${t} 了`);
  return t;
}
const idsOf = (p: Project) => [...p.place.map((m) => m.id), ...p.exits.map((e) => e.id)];

// ---- 线的形状（自动走线用） ----

/** 从 a 到 b 走直角和 45 度时的转折点；已经对齐就不需要。 */
export function elbow(a: Vec, b: Vec, straightFirst: boolean): Vec | undefined {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const d = Math.min(Math.abs(dx), Math.abs(dy));
  if (d < 1e-3 || Math.abs(Math.abs(dx) - Math.abs(dy)) < 1e-3) return undefined;
  const [sx, sy] = [Math.sign(dx) * d, Math.sign(dy) * d];
  return straightFirst ? point(b[0] - sx, b[1] - sy) : point(a[0] + sx, a[1] + sy);
}

/** 去掉重复的点和直线中间多余的点，针脚一定保留。 */
export function simplify(path: Path, at: At): Path {
  const pos = (q: string | Vec) => (isRef(q) ? at(q) : q);
  const out: Path = [];
  path.forEach((q, i) => {
    if (!isRef(q) && i > 0 && i < path.length - 1) {
      const [a, b, c] = [pos(out.at(-1)!), q, pos(path[i + 1])];
      if (dist(a, b) < 1e-3 || dist(b, c) < 1e-3) return;
      const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      const forward = (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) > 0;
      if (Math.abs(cross) < 1e-3 * dist(a, b) * dist(b, c) && forward) return;
    }
    out.push(q);
  });
  return out;
}

// ---- 以下每个操作都会清掉已经走好的线：摆放或接法变了，就要重走 ----

const fresh = (p: Project): Project => ({ ...p, routes: [] });

export const placementOf = (p: Project, id: string) => {
  const m = p.place.find((q) => q.id === id);
  if (!m) throw new EditError(`没有模组 ${id}`);
  return m;
};
const exitOf = (p: Project, id: string) => {
  const e = p.exits.find((q) => q.id === id);
  if (!e) throw new EditError(`没有外接线 ${id}`);
  return e;
};
const changePlace = (p: Project, id: string, patch: Partial<Placement>): Project => {
  placementOf(p, id);
  return fresh({ ...p, place: p.place.map((m) => (m.id === id ? { ...m, ...patch } : m)) });
};

export const moveModule = (p: Project, id: string, at: Vec) => changePlace(p, id, { at: point(...at) });
export const rotateModule = (p: Project, id: string) => changePlace(p, id, { rot: ((placementOf(p, id).rot + 90) % 360) as Placement["rot"] });

const errorsIn = (p: Project) => check(p, layoutOf(p)).filter((i) => i.level === "错误").length;

/** 新模组的空位：不带来任何新错误，并尽量在四周留走线的空间 */
function roomFor(p: Project, put: (at: Vec, rot: 0 | 90) => Project, def: ModuleDef): Project | undefined {
  const before = errorsIn(p);
  const now = layoutOf(p);
  const [W, H] = p.size;
  const edge = 3; // 离板边留一点
  for (const gap of [6, 3]) for (const rot of [0, 90] as const) {
    const [w, h] = rot ? [def.size[1], def.size[0]] : def.size;
    for (let y = H - h / 2 - edge; y >= h / 2 + edge; y -= 1)
      for (let x = w / 2 + edge; x <= W - w / 2 - edge; x += 1) {
        const at = point(snap(x, 0.5), snap(y, 0.5));
        const near = (r: { min: Vec; max: Vec }, room: number) =>
          at[0] + w / 2 + room > r.min[0] && at[0] - w / 2 - room < r.max[0] && at[1] + h / 2 + room > r.min[1] && at[1] - h / 2 - room < r.max[1];
        if (now.modules.some((m) => near(m.pocket, gap)) || now.exits.some((e) => near(e.rect, 1))) continue;
        if ([...p.screws, ...p.locators].some((c) => near({ min: c, max: c }, 3))) continue;
        const next = put(at, rot);
        if (errorsIn(next) <= before) return next;
      }
  }
  return undefined;
}

/** 没指定位置时自己找空位；放不下就放在板子外面，让使用者自己决定。 */
export function addModule(p: Project, def: ModuleDef, at?: Vec): [Project, string] {
  const id = unique(def.name.split(/[\s.#:]+/)[0] || "模组", idsOf(p));
  const put = (v: Vec, rot: 0 | 90 = 0): Project =>
    fresh({ ...p, modules: { ...p.modules, [def.name]: p.modules[def.name] ?? def }, place: [...p.place, { id, module: def.name, at: point(...v), rot }] });
  if (at) return [put(at), id];
  const used = p.modules[def.name] ?? def;
  return [roomFor(p, put, used) ?? put([p.size[0] + used.size[0] / 2 + 5, p.size[1] / 2]), id];
}

/** 改模组的尺寸或脚位，用到它的每一个都一起改。names 是改名的针脚（旧 → 新）；没了的针脚，接法也一起拿掉。 */
export function changeDef(p: Project, name: string, def: ModuleDef, names: Record<string, string> = {}): Project {
  if (def.name !== name && p.modules[def.name]) throw new EditError(`已经有 ${def.name} 了`);
  const mine = new Set(p.place.filter((m) => m.module === name).map((m) => m.id));
  const left = new Set(def.rows.flatMap((r) => r.pins.map((q) => q.name)));
  const pin = (old: string) => names[old] ?? old;
  const next: Project = {
    ...p,
    modules: Object.fromEntries(Object.entries(p.modules).map(([k, v]) => (k === name ? [def.name, def] : [k, v]))),
    place: p.place.map((m) => (m.module !== name ? m : {
      ...m, module: def.name, ...(m.pins && { pins: Object.fromEntries(Object.entries(m.pins).map(([k, v]) => [pin(k), v] as const).filter(([k]) => left.has(k))) }),
    })),
  };
  return recolor(changeRefs(next, (r) => {
    if (!mine.has(ownerOf(r))) return r;
    const now = pin(pinOf(r));
    return left.has(now) ? `${ownerOf(r)}.${now}` : undefined;
  }));
}

/** 只跟这一个模组有关的事：同一种接口，一个供电进来，另一个接负载 */
export function setFacts(p: Project, id: string, name: string, patch: Pick<PinInfo, "amps" | "source">): Project {
  if (patch.amps !== undefined && !(patch.amps >= 0)) throw new EditError("电流不能是负的");
  return fresh({ ...p, place: p.place.map((m) => {
    if (m.id !== id) return m;
    const facts = { ...m.pins?.[name], ...patch };
    if (facts.amps === undefined) delete facts.amps;
    if (!facts.source) delete facts.source;
    const { [name]: _, ...others } = m.pins ?? {};
    const pins = Object.keys(facts).length ? { ...others, [name]: facts } : others;
    const { pins: _old, ...rest } = m;
    return Object.keys(pins).length ? { ...rest, pins } : rest;
  }) });
}

// ---- 外接线、孔、板子 ----

export function addExit(p: Project, at?: Vec): [Project, string] {
  const id = unique("外接线", idsOf(p));
  const pins: PinInfo[] = [{ name: "-", type: "ground" }, { name: "+", type: "power" }];
  const put = (side: Exit["side"], v: number): Project => fresh({ ...p, exits: [...p.exits, { id, side, at: snap(v, 0.5), pitch: 4, pins }] });
  if (at) return [moveExit(put("right", 0), id, at), id];
  const before = errorsIn(p);
  // 从板边中间往两头找空位，右边没有再找别边
  for (const side of ["right", "left", "top", "bottom"] as const) {
    const mid = p.size[side === "right" || side === "left" ? 1 : 0] / 2 - 2;
    for (let d = 0; d < mid; d += 1) for (const v of d ? [mid + d, mid - d] : [mid]) {
      const next = put(side, v);
      if (errorsIn(next) > before) continue;
      // 和旁边多隔一点，之后换粗线才不会碰到
      const apart = put(side, v + Math.sign(v - mid) * 2);
      return [errorsIn(apart) <= before ? apart : next, id];
    }
  }
  return [put("right", p.size[1] / 2), id];
}
/** 拖到哪里就贴着最近的那条板边 */
export function moveExit(p: Project, id: string, point: Vec): Project {
  const e = exitOf(p, id);
  const [W, H] = p.size;
  const to: Vec = [Math.min(W, Math.max(0, point[0])), Math.min(H, Math.max(0, point[1]))];
  const far: [Exit["side"], number][] = [["left", to[0]], ["right", W - to[0]], ["bottom", to[1]], ["top", H - to[1]]];
  const side = far.sort((a, b) => a[1] - b[1])[0][0];
  const v = side === "left" || side === "right";
  const span = e.pitch * (e.pins.length - 1);
  const at = Math.min(v ? H - span : W - span, Math.max(0, (v ? to[1] : to[0]) - span / 2));
  return changeExit(p, id, { side, at: snap(at, 0.5) });
}
export const exitMiddle = (p: Project, e: Exit): Vec => {
  const along = e.at + (e.pitch * (e.pins.length - 1)) / 2;
  return e.side === "left" ? [0, along] : e.side === "right" ? [p.size[0], along] : e.side === "bottom" ? [along, 0] : [along, p.size[1]];
};
export const changeExit = (p: Project, id: string, patch: Partial<Pick<Exit, "side" | "at" | "pitch">>) =>
  fresh({ ...p, exits: p.exits.map((e) => (e === exitOf(p, id) ? { ...e, ...patch } : e)) });
const setExitPins = (p: Project, id: string, pins: PinInfo[]) => fresh({ ...p, exits: p.exits.map((e) => (e.id === id ? { ...e, pins } : e)) });

export function changeExitPin(p: Project, id: string, index: number, patch: Partial<PinInfo>): Project {
  const { pins } = exitOf(p, id);
  const old = pins[index].name;
  const name = patch.name === undefined || patch.name === old ? old : validId(patch.name, pins.map((q) => q.name));
  if (patch.amps !== undefined && !(patch.amps >= 0)) throw new EditError("电流不能是负的");
  const pin = { ...pins[index], ...patch, name };
  for (const k of ["amps", "volts"] as const) if (pin[k] === undefined) delete pin[k];
  if (!pin.source) delete pin.source;
  const next = setExitPins(p, id, pins.map((q, i) => (i === index ? pin : q)));
  return recolor(name === old ? next : changeRefs(next, (r) => (r === `${id}.${old}` ? `${id}.${name}` : r)));
}
export const addExitPin = (p: Project, id: string): Project => {
  const { pins } = exitOf(p, id);
  return setExitPins(p, id, [...pins, { name: unique("S", pins.map((q) => q.name)), type: "signal" }]);
};
export function removeExitPin(p: Project, id: string, index: number): Project {
  const { pins } = exitOf(p, id);
  if (pins.length < 2) throw new EditError("至少要有一根线");
  return changeRefs(setExitPins(p, id, pins.filter((_, i) => i !== index)), (r) => (r === `${id}.${pins[index].name}` ? undefined : r));
}

export function changeBoard(p: Project, patch: Partial<Pick<Project, "size" | "layers">>): Project {
  if (patch.size?.some((v) => !(v >= 20))) throw new EditError("板子每边至少 20 mm");
  if (patch.layers !== undefined && (!Number.isInteger(patch.layers) || patch.layers < 1)) throw new EditError("层数要是 1 以上的整数");
  const [dx, dy] = patch.size ? [patch.size[0] - p.size[0], patch.size[1] - p.size[1]] : [0, 0];
  // 靠右、靠上的孔跟着板边走
  const shift = (c: Vec): Vec => point(c[0] > p.size[0] / 2 ? c[0] + dx : c[0], c[1] > p.size[1] / 2 ? c[1] + dy : c[1]);
  return fresh({ ...p, ...patch, screws: p.screws.map(shift), locators: p.locators.map(shift) });
}

export type Hole = "screw" | "locator";
const holes = (kind: Hole) => (kind === "screw" ? "screws" : "locators");
export const moveHole = (p: Project, kind: Hole, index: number, at: Vec): Project =>
  fresh({ ...p, [holes(kind)]: p[holes(kind)].map((c, i) => (i === index ? point(...at) : c)) });
export const removeHole = (p: Project, kind: Hole, index: number): Project => fresh({ ...p, [holes(kind)]: p[holes(kind)].filter((_, i) => i !== index) });
/** 加在离 near 最近、不碰到东西的地方 */
export function addHole(p: Project, kind: Hole, near: Vec = [p.size[0] / 2, p.size[1] / 2]): Project | undefined {
  const put = (at: Vec): Project => fresh({ ...p, [holes(kind)]: [...p[holes(kind)], at] });
  const before = errorsIn(fresh(p));
  const spots: Vec[] = [];
  for (let y = 4.5; y <= p.size[1] - 4.5; y += 1) for (let x = 4.5; x <= p.size[0] - 4.5; x += 1) spots.push(point(x, y));
  const free = spots.sort((a, b) => dist(a, near) - dist(b, near)).find((at) => errorsIn(put(at)) <= before);
  return free && put(free);
}

// ---- 接法 ----

export const netOf = (p: Project, ref: string) => p.nets?.find((n) => n.pins.includes(ref));

export function connect(p: Project, a: string, b: string): Project {
  if (a === b) return p;
  const nets = p.nets ?? [];
  const [na, nb] = [netOf(p, a), netOf(p, b)];
  if (na && na === nb) return p;
  const link: [string, string] = [a, b];
  if (na && nb) return recolor(fresh({ ...p, nets: nets.filter((n) => n !== nb).map((n) => (n === na ? { ...na, pins: [...na.pins, ...nb.pins], links: [...(na.links ?? []), ...(nb.links ?? []), link] } : n)) }));
  if (na || nb) {
    const net = (na ?? nb)!;
    return recolor(fresh({ ...p, nets: nets.map((n) => (n === net ? { ...n, pins: [...n.pins, na ? b : a], links: [...(n.links ?? []), link] } : n)) }));
  }
  let n = 1;
  while (nets.some((q) => q.id === `连线${n}`)) n++;
  const thin = Object.entries(p.wires).sort((x, y) => x[1].od - y[1].od)[0][0];
  return recolor(fresh({ ...p, nets: [...nets, { id: `连线${n}`, pins: [a, b], wire: thin, color: WIRE_COLORS.signal, links: [link] }] }));
}

/** 线的颜色跟着脚位类型；另外指定过颜色的不动 */
function recolor(p: Project): Project {
  const { pins } = layoutOf(fresh(p));
  const auto: string[] = Object.values(WIRE_COLORS);
  return { ...p, nets: p.nets?.map((n) => {
    if (!auto.includes(n.color)) return n;
    const types = n.pins.map((r) => pins.get(r)?.type);
    return { ...n, color: WIRE_COLORS[types.includes("power") ? "power" : types.includes("ground") ? "ground" : "signal"] };
  }) };
}

/** 接起来会不会让电源碰到地；会的话说出是哪两个 */
export function shortCircuit(p: Project, a: string, b: string): [string, string] | undefined {
  const { pins } = layoutOf(fresh(p));
  const all = [a, b, ...[a, b].flatMap((r) => netOf(p, r)?.pins ?? [])];
  const find = (type: PinInfo["type"]) => all.find((r) => pins.get(r)?.type === type);
  const [power, ground] = [find("power"), find("ground")];
  return power && ground ? [power, ground] : undefined;
}

/** 指定线种；不给就照电流自动挑 */
export const setWire = (p: Project, id: string, wire?: string): Project =>
  fresh({ ...p, nets: p.nets!.map((n) => { if (n.id !== id) return n; const { fixed: _, ...rest } = n; return wire ? { ...rest, wire, fixed: true } : rest; }) });
export const removeNet = (p: Project, id: string): Project => fresh({ ...p, nets: p.nets!.filter((n) => n.id !== id) });
export const disconnect = (p: Project, ref: string): Project => changeRefs(p, (r) => (r === ref ? undefined : r));

// ---- 共用 ----

/** 针脚改名，或（传回 undefined）消失 */
function changeRefs(p: Project, f: (ref: string) => string | undefined): Project {
  const nets = p.nets?.map((n): Net => ({
    ...n, pins: n.pins.map(f).filter((q) => q !== undefined),
    ...(n.links && { links: n.links.map((q) => q.map(f)).filter((q): q is [string, string] => !q.includes(undefined)) }),
  })).filter((n) => n.pins.length > 1);
  return fresh({ ...p, nets });
}

export function rename(p: Project, from: string, to: string): Project {
  if (from === to) return p;
  const id = validId(to, idsOf(p));
  const swap = <T extends { id: string }>(list: T[]) => list.map((q) => (q.id === from ? { ...q, id } : q));
  return changeRefs({ ...p, place: swap(p.place), exits: swap(p.exits) }, (r) => (ownerOf(r) === from ? id + r.slice(from.length) : r));
}

/** 拿掉模组或外接线，连同接在上面的线 */
export function remove(p: Project, id: string): Project {
  const place = p.place.filter((m) => m.id !== id);
  const used = new Set(place.map((m) => m.module));
  const modules = Object.fromEntries(Object.entries(p.modules).filter(([k]) => used.has(k)));
  return changeRefs({ ...p, place, modules, exits: p.exits.filter((e) => e.id !== id) }, (r) => (ownerOf(r) === id ? undefined : r));
}
