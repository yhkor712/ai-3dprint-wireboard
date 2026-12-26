import { check, type Issue } from "./check.ts";
import { DEFAULT_WIRES, EditError, unique } from "./edit.ts";
import { layoutOf, type Layout, pinAt } from "./layout.ts";
import { dist, rectGap } from "./plane.ts";
import type { ModuleDef, PinInfo, PinRow, Project, Vec } from "./types.ts";

export type Bump = NonNullable<ModuleDef["bumps"]>[number];
export type Part = { kind: "row" | "bump"; index: number };

const clean = (v: number) => Math.round(v * 1e3) / 1e3;
const point = (x: number, y: number): Vec => [clean(x), clean(y)];
const swap = <T,>(list: T[], i: number, next: T) => list.map((q, k) => (k === i ? next : q));

export const newModule = (name: string): ModuleDef => ({ name, measured: false, size: [20, 15], pcb: 1.6, rows: [], bumps: [] });

// ---- 位置：画面和卡尺都从板边量，存档从中心算 ----

export const fromEdge = (d: ModuleDef, at: Vec): Vec => point(at[0] + d.size[0] / 2, at[1] + d.size[1] / 2);
export const toCenter = (d: ModuleDef, edge: Vec): Vec => point(edge[0] - d.size[0] / 2, edge[1] - d.size[1] / 2);

/** 改外框时，针脚离左边和下边的距离不变 */
export function resize(d: ModuleDef, size: Vec): ModuleDef {
  if (size.some((v) => !(v > 0))) throw new EditError("尺寸要大于 0");
  const next = { ...d, size };
  const move = (at: Vec) => toCenter(next, fromEdge(d, at));
  return { ...next, rows: d.rows.map((r) => ({ ...r, at: move(r.at) })), ...(d.bumps && { bumps: d.bumps.map((b) => ({ ...b, at: move(b.at) })) }) };
}

export const partAt = (d: ModuleDef, p: Part): Vec => (p.kind === "row" ? d.rows[p.index].at : d.bumps![p.index].at);
export const movePart = (d: ModuleDef, p: Part, at: Vec): ModuleDef =>
  p.kind === "row" ? changeRow(d, p.index, { at: point(...at) }) : changeBump(d, p.index, { at: point(...at) });
export const removePart = (d: ModuleDef, p: Part): ModuleDef =>
  p.kind === "row" ? { ...d, rows: d.rows.filter((_, i) => i !== p.index) } : { ...d, bumps: d.bumps!.filter((_, i) => i !== p.index) };

// ---- 针脚 ----

export const pinNames = (d: ModuleDef) => d.rows.flatMap((r) => r.pins.map((q) => q.name));
export { pinAt };
/** 每一针分开定位，或（on 为 false）改回照间距平均排 */
export function apart(d: ModuleDef, index: number, on: boolean): ModuleDef {
  const { offsets: _, ...r } = d.rows[index];
  return { ...d, rows: swap(d.rows, index, on ? { ...r, offsets: r.pins.map((_, k) => clean(r.pitch * k)) } : r) };
}
/** 只移动一针。v 是它离模组左边（横排）或下边（直排）多远，其他针不动 */
export function movePin(d: ModuleDef, index: number, k: number, v: number): ModuleDef {
  const r = d.rows[index];
  const axis = r.dir === "x" ? 0 : 1;
  const all = r.pins.map((_, i) => (i === k ? v - d.size[axis] / 2 : pinAt(r, i)[axis]));
  const at: Vec = axis ? point(r.at[0], all[0]) : point(all[0], r.at[1]);
  return { ...d, rows: swap(d.rows, index, { ...r, at, offsets: all.map((q) => clean(q - all[0])) }) };
}

/** 从名称猜类型和电压，猜错可以改 */
export function guessPin(name: string): PinInfo {
  if (/^(.*gnd\d*|vss\d*|com|地|.+-)$/i.test(name) || name === "-") return { name, type: "ground" };
  const volts = /^\+?(\d+(?:\.\d+)?)v\+?$/i.exec(name)?.[1] ?? /^\+?(\d+v\d+)\+?$/i.exec(name)?.[1].replace(/v/i, ".");
  if (volts) return { name, type: "power", volts: Number(volts) };
  if (/^(vcc|vdd|vin|vout|vbus|vbat|bat|usb|.+\+|\+)\d*$/i.test(name)) return { name, type: "power" };
  return { name, type: "signal" };
}

/** 常用脚位，点一下就填好 */
export const COMMON = { power: ["24V+", "12V+", "5V+", "3V3+", "VIN", "VOUT"], ground: ["GND"], signal: ["SIG", "PWM", "SDA", "SCL", "TX", "RX"] } as const;
const COMMON_NAMES: string[] = Object.values(COMMON).flat();
/** 把一个脚位设成常用的一种。自己取的名称留着，只有编号和常用名称才换掉。 */
export function asCommon(old: string, name: string, others: string[]): Pick<PinInfo, "name" | "type" | "volts"> {
  const { type, volts } = guessPin(name);
  const auto = /^(\d+|S\d*|[+-])$/.test(old) || COMMON_NAMES.some((c) => old === c || (old.startsWith(c) && /^-?\d+$/.test(old.slice(c.length))));
  return { name: auto ? unique(name, others) : old, type, volts };
}

/** 一次贴上整排名称；重复的自动编号，同名的保留原来填好的资料 */
export function namePins(d: ModuleDef, index: number, text: string): ModuleDef {
  const names = text.split(/[\s,，、;；]+/).filter(Boolean);
  if (!names.length) throw new EditError("还没有填针脚名称");
  const row = d.rows[index];
  const taken = d.rows.flatMap((r, i) => (i === index ? [] : r.pins.map((q) => q.name)));
  const pins = names.map((n): PinInfo => {
    const guess = guessPin(n);
    const name = unique(n, taken);
    taken.push(name);
    return row.pins.find((q) => q.name === name) ?? { ...guess, name };
  });
  return changeRow(d, index, { pins });
}

function numbered(taken: string[]): PinInfo {
  let n = 1;
  while (taken.includes(String(n))) n++;
  return { name: String(n), type: "signal" };
}

export function addRow(d: ModuleDef, kind: PinRow["kind"]): ModuleDef {
  const taken = pinNames(d);
  const pins: PinInfo[] = [];
  const count = kind === "header" ? 4 : 1;
  for (let i = 0; i < count; i++) pins.push(numbered([...taken, ...pins.map((q) => q.name)]));
  const at = toCenter(d, [Math.min(2, d.size[0] / 2), Math.min(2, d.size[1] / 2)]);
  return { ...d, rows: [...d.rows, { at, dir: "x", pitch: 2.54, kind, pins }] };
}

export function changeRow(d: ModuleDef, index: number, patch: Partial<PinRow>): ModuleDef {
  if (patch.pitch !== undefined && !(patch.pitch > 0)) throw new EditError("针距要大于 0");
  const next = { ...d.rows[index], ...patch };
  // 针数变了，多出来的接着往后排
  if (next.offsets && next.offsets.length !== next.pins.length) next.offsets = next.pins.map((_, k) => next.offsets![k] ?? clean(next.offsets!.at(-1)! + next.pitch * (k + 1 - next.offsets!.length)));
  return { ...d, rows: swap(d.rows, index, next) };
}

export function setCount(d: ModuleDef, index: number, count: number): ModuleDef {
  if (!Number.isInteger(count) || count < 1 || count > 100) throw new EditError("针数要是 1 到 100 的整数");
  const pins = d.rows[index].pins.slice(0, count);
  const others = pinNames({ ...d, rows: d.rows.filter((_, i) => i !== index) });
  while (pins.length < count) pins.push(numbered([...others, ...pins.map((q) => q.name)]));
  return changeRow(d, index, { pins });
}

export function changePin(d: ModuleDef, row: number, index: number, patch: Partial<PinInfo>): ModuleDef {
  const old = d.rows[row].pins[index];
  const pin = { ...old, ...patch };
  if (patch.name !== undefined) {
    pin.name = patch.name.trim();
    if (!pin.name) throw new EditError("针脚名称不能空白");
    if (pin.name !== old.name && pinNames(d).includes(pin.name)) throw new EditError(`已经有针脚 ${pin.name}，同名的请加编号，例如 ${unique(pin.name, pinNames(d))}`);
  }
  for (const k of ["volts", "amps"] as const) {
    if (pin[k] !== undefined && !(pin[k] >= 0)) throw new EditError("数字不能是负的");
    if (pin[k] === undefined) delete pin[k];
  }
  if (!pin.source) delete pin.source;
  return changeRow(d, row, { pins: swap(d.rows[row].pins, index, pin) });
}

/** 名称顺序写反时整排对调，位置不动 */
export const reversePins = (d: ModuleDef, index: number) => changeRow(d, index, { pins: [...d.rows[index].pins].reverse() });

/** 复制一排到对边，针脚重新编号 */
export function copyAcross(d: ModuleDef, index: number): ModuleDef {
  const r = d.rows[index];
  const at: Vec = r.dir === "x" ? point(r.at[0], -r.at[1]) : point(-r.at[0], r.at[1]);
  const taken = pinNames(d);
  const pins = r.pins.map(() => { const q = numbered(taken); taken.push(q.name); return q; });
  return { ...d, rows: [...d.rows, { ...r, at, pins }] };
}

// ---- 背面凸起 ----

export const addBump = (d: ModuleDef): ModuleDef => ({ ...d, bumps: [...(d.bumps ?? []), { at: [0, 0], size: [5, 5], height: 1.5 }] });
export function changeBump(d: ModuleDef, index: number, patch: Partial<Bump>): ModuleDef {
  const next = { ...d.bumps![index], ...patch };
  if (![...next.size, next.height].every((v) => v > 0)) throw new EditError("尺寸要大于 0");
  return { ...d, bumps: swap(d.bumps!, index, next) };
}

// ---- 检查 ----

/** 文件内容能不能用；手改坏的文件在这里挡下 */
export function moduleProblem(v: unknown): string | undefined {
  const d = v as ModuleDef;
  const num = (...list: unknown[]) => list.every((n) => typeof n === "number" && Number.isFinite(n));
  const vec = (q: unknown) => Array.isArray(q) && q.length === 2 && num(...q);
  if (!d || typeof d !== "object" || typeof d.name !== "string" || !d.name.trim()) return "没有名称";
  if (!vec(d.size) || !(d.size[0] > 0) || !(d.size[1] > 0) || !num(d.pcb) || !(d.pcb > 0)) return "外框或厚度不对";
  if (!Array.isArray(d.rows)) return "没有针脚";
  for (const r of d.rows) {
    if (!r || !vec(r.at) || !["x", "y"].includes(r.dir) || !["pad", "header"].includes(r.kind) || !num(r.pitch) || !(r.pitch > 0) || !Array.isArray(r.pins) || !r.pins.length) return "有一排针脚的资料不对";
    if (r.offsets !== undefined && !(Array.isArray(r.offsets) && r.offsets.length === r.pins.length && num(...r.offsets))) return "有一排针脚的间距不对";
    if (!r.pins.every((q) => q && typeof q.name === "string" && q.name.trim() && ["power", "ground", "signal"].includes(q.type))) return "有针脚没有名称或类型";
    if (!r.pins.every((q) => q.range === undefined || vec(q.range))) return "有针脚的电压范围不对";
  }
  const names = pinNames(d);
  const twice = names.find((n, i) => names.indexOf(n) !== i);
  if (twice) return `针脚名称重复：${twice}`;
  if (d.bumps !== undefined && !(Array.isArray(d.bumps) && d.bumps.every((b) => b && vec(b.at) && vec(b.size) && num(b.height) && b.height > 0))) return "背面凸起的资料不对";
  return undefined;
}

/** 单独放在一块刚好够大的板子中央，用来预览和检查 */
export function trial(d: ModuleDef): Project {
  const size: Vec = [d.size[0] + 40, d.size[1] + 40];
  return {
    schema: 1, name: d.name, size, layers: 1, wires: DEFAULT_WIRES, modules: { [d.name]: d },
    place: [{ id: "模组", module: d.name, at: [size[0] / 2, size[1] / 2], rot: 0 }], exits: [], screws: [], locators: [], nets: [], routes: [],
  };
}

export function checkModule(d: ModuleDef): { layout: Layout; issues: Issue[] } {
  const p = trial(d);
  const layout = layoutOf(p);
  const issues = check(p, layout)
    .filter((i) => !i.message.includes("还没用实物核对") && !i.message.includes("插头会被板子挡住"))
    .map((i) => ({ ...i, message: i.message.replaceAll("模组.", "").replaceAll("模组 模组", "模组"), targets: [] as string[] }));
  const add = (level: Issue["level"], message: string, ...targets: string[]) => issues.push({ level, message, targets });
  if (!d.rows.length) add("错误", "还没有针脚");
  const pins = d.rows.flatMap((r, i) => r.pins.map((q, k) => ({ name: q.name, at: pinAt(r, k), row: i })));
  for (const q of pins)
    if (Math.abs(q.at[0]) > d.size[0] / 2 || Math.abs(q.at[1]) > d.size[1] / 2) add("错误", `针脚 ${q.name} 在外框外面`, `row:${q.row}`);
  pins.forEach((a, i) => pins.slice(i + 1).forEach((b) => {
    if (dist(a.at, b.at) < 1.5) add("错误", `针脚 ${a.name} 和 ${b.name} 几乎重叠`, `row:${b.row}`);
  }));
  layout.windows.forEach((a, i) => layout.windows.slice(i + 1).forEach((b, k) => {
    const gap = rectGap(a.rect, b.rect);
    if (gap < layout.s.minWall - 1e-6)
      add("警告", `第 ${i + 1} 排和第 ${i + k + 2} 排的焊接窗口${gap > 0 ? "之间隔墙太薄" : "会连在一起"}`, `row:${i + k + 1}`);
  }));
  d.bumps?.forEach((b, i) => {
    if ([0, 1].some((k) => Math.abs(b.at[k]) + b.size[k] / 2 > d.size[k] / 2 + 1e-6)) add("警告", `背面凸起 ${i + 1} 超出外框`, `bump:${i}`);
  });
  if (!d.measured) add("警告", "尺寸和针脚还没用实物核对，量过后勾选「已用卡尺量过」");
  return { layout, issues };
}

/** 资料夹名称不能用的字元换掉 */
export const safeName = (name: string) => name.trim().replace(/[/\\:*?"<>|]/g, "-").replace(/^\.+/, "") || "未命名";
