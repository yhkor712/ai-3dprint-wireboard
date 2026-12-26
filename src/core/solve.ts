import { autoroute, rechain, type Stuck } from "./autoroute.ts";
import { check, type Issue } from "./check.ts";
import { checkCircuit } from "./circuit.ts";
import { derive } from "./derive.ts";
import * as edit from "./edit.ts";
import { type Layout, layoutOf } from "./layout.ts";
import { checkModule } from "./module-edit.ts";
import type { Project, Vec } from "./types.ts";

export type Fix = { text: string; project: Project };
/** at 是板子上出问题的位置 */
export type Problem = { text: string; at?: Vec; fix?: Fix };
/** notes 不影响出图，装配前看一下就好 */
export type Outcome = { project: Project; problems: Problem[]; notes: string[] };

type Found = { text: string; at?: Vec; owners: string[] };
const bad = (list: Issue[]) => list.filter((i) => i.level === "错误");
const texts = (list: Found[]) => new Set(list.map((q) => q.text));

/** 走线之前就看得出来的问题：摆放和接法 */
function before(p: Project): Found[] {
  const l = layoutOf({ ...p, routes: [] });
  const seen = new Set<string>();
  const out: Found[] = [];
  const add = (text: string, targets: string[]) => {
    if (seen.has(text)) return;
    seen.add(text);
    out.push({ text, at: place(p, l, targets), owners: ownersOf(p, targets) });
  };
  for (const m of p.place)
    for (const i of bad(checkModule(p.modules[m.module]).issues)) if (/外框外面|几乎重叠|还没有针脚/.test(i.message)) add(`${m.id}：${i.message}`, [`module:${m.id}`]);
  for (const i of bad([...check({ ...p, routes: [] }, l), ...checkCircuit({ ...p, routes: [] }, l, true)])) add(i.message, i.targets);
  return out;
}

function ownersOf(p: Project, targets: string[]): string[] {
  return [...new Set(targets.flatMap((t) => {
    const [kind, id] = [t.slice(0, t.indexOf(":")), t.slice(t.indexOf(":") + 1)];
    if (kind === "module" || kind === "exit") return [id];
    const refs = kind === "net" ? p.nets?.find((n) => n.id === id)?.pins : p.routes.find((r) => r.id === id)?.path.filter((q) => typeof q === "string");
    return refs?.map(edit.ownerOf) ?? [];
  }))];
}

const middle = (list: Vec[]): Vec | undefined => (list.length ? [list.reduce((n, q) => n + q[0], 0) / list.length, list.reduce((n, q) => n + q[1], 0) / list.length] : undefined);
function place(p: Project, l: Layout, targets: string[]): Vec | undefined {
  const spots = targets.flatMap((t): Vec[] => {
    const [kind, id] = [t.slice(0, t.indexOf(":")), t.slice(t.indexOf(":") + 1)];
    if (kind === "module") return p.place.filter((m) => m.id === id).map((m) => m.at);
    if (kind === "exit") return p.exits.filter((e) => e.id === id).map((e) => edit.exitMiddle(p, e));
    if (kind === "net") return (p.nets?.find((n) => n.id === id)?.pins ?? []).map((r) => l.pins.get(r)?.at).filter((q) => !!q);
    const w = l.wires.find((q) => q.route.id === id);
    return w ? [w.points[Math.floor(w.points.length / 2)]] : [];
  });
  return middle(spots);
}

/** 定位孔不是使用者摆的，碰到东西就自己让开 */
function tidyLocators(p: Project): Project {
  let now = p;
  p.locators.forEach((c, i) => {
    const name = `定位孔 ${i + 1}`;
    const hit = (q: Project) => bad(check({ ...q, routes: [] }, layoutOf({ ...q, routes: [] }))).some((e) => new RegExp(`${name}(?!\\d)`).test(e.message));
    if (!hit(now)) return;
    const moved = edit.addHole(edit.removeHole(now, "locator", i), "locator", c);
    if (!moved) return;
    const list = [...moved.locators];
    list.splice(i, 0, list.pop()!);
    now = { ...now, locators: list };
  });
  return now;
}

const SIDES: [Vec, string][] = [[[1, 0], "右"], [[-1, 0], "左"], [[0, 1], "上"], [[0, -1], "下"]];
/** 从小改动开始试：把有关的模组或外接线推开一点 */
function* nudges(p: Project, ids: string[], steps: number[]): Generator<Fix> {
  for (const d of steps) for (const id of ids) for (const [[x, y], word] of SIDES) {
    const e = p.exits.find((q) => q.id === id);
    if (e && (e.side === "left" || e.side === "right") !== !x) continue; // 外接线只沿着板边移
    const text = `${id} 往${word}移 ${d} mm`;
    if (e) yield { text, project: edit.changeExit(p, id, { at: e.at + (x + y) * d }) };
    else if (p.place.some((m) => m.id === id)) { const at = edit.placementOf(p, id).at; yield { text, project: edit.moveModule(p, id, [at[0] + x * d, at[1] + y * d]) }; }
  }
}
const bigger = (p: Project, d: number): Fix => {
  const size: Vec = [p.size[0] + d, p.size[1] + d];
  return { text: `底板加大到 ${size[0]} × ${size[1]} mm`, project: edit.changeBoard(p, { size }) };
};
const layerUp = (p: Project): Fix => ({ text: `加到 ${p.layers + 1} 层`, project: edit.changeBoard(p, { layers: p.layers + 1 }) });

/** 摆放有错：找最小的移动，让这个错消失又不带来新的错 */
function* fixPlacement(p: Project, found: Found[], target: Found): Generator<number, Fix | undefined> {
  const now = texts(found);
  for (const fix of nudges(p, target.owners, [0.5, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20])) {
    yield 0;
    const left = texts(before(derive(fix.project)));
    if (!left.has(target.text) && [...left].every((t) => now.has(t))) return fix;
  }
  for (const d of [10, 20]) {
    const fix = bigger(p, d);
    const left = texts(before(derive(fix.project)));
    if (!left.has(target.text) && [...left].every((t) => now.has(t))) return fix;
  }
  return undefined;
}

/** 线走不过去：试着推开、加层、加大板子，挑全部走得通的；时间到了就给目前最好的 */
function* fixStuck(p: Project, stuck: Stuck[], extraLayer: boolean, limit: number): Generator<number, Fix | undefined> {
  const end = Date.now() + limit;
  const near = [...new Set(stuck.flatMap((s) => [s.from, s.to]).map(edit.ownerOf))];
  const ids = [...near, ...p.place.map((m) => m.id).filter((id) => !near.includes(id))];
  let best: { fix: Fix; left: number } | undefined;
  const list = function* (): Generator<Fix> {
    yield* nudges(p, ids, [2, 4]);
    if (extraLayer) yield layerUp(p);
    yield* nudges(p, near, [6, 10]);
    for (const d of [10, 20]) yield bigger(p, d);
  };
  const test = function* (fix: Fix): Generator<number, boolean> {
    const q = derive(fix.project);
    if (before(q).length) return false;
    const run = autoroute(q);
    let step = run.next();
    while (!step.done) {
      if (Date.now() > end) return false;
      yield step.value;
      step = run.next();
    }
    const r = step.value;
    if (r.stuck.length < (best?.left ?? stuck.length)) best = { fix, left: r.stuck.length };
    return !r.stuck.length;
  };
  for (const fix of list()) {
    if (Date.now() > end) break;
    if (yield* test(fix)) return fix;
  }
  if (extraLayer) return layerUp(p);
  return best?.fix ?? bigger(p, 10);
}

/** 填好之后做的事：走线、检查。走不通先换串接顺序，再不行才提建议（limit 毫秒）。不会自己改使用者摆的位置和接法。 */
export function* solve(input: Project, limit = 8000): Generator<number, Outcome> {
  if (!input.nets?.length) return { project: input, problems: [{ text: "还没有接线：先点一个脚位，再点另一个" }], notes: [] };
  const p = tidyLocators(input);
  const full = derive(p);
  const found = before(full);
  if (found.length) {
    const problems: Problem[] = [];
    for (const f of found) problems.push({ text: f.text, at: f.at, ...(!problems.length && { fix: yield* fixPlacement(p, found, f) }) });
    return { project: { ...p, routes: [] }, problems, notes: [] };
  }
  const first = yield* autoroute(full);
  const run = first.stuck.length ? (yield* rechain(full, limit * 2.5)) ?? first : first;
  const done = run.project;
  const l = layoutOf(done);
  const problems: Problem[] = run.stuck.map((s) => ({
    text: `${s.from} 到 ${s.to} 走不过去${s.blockedBy.length ? "，被别的线挡住" : "，这里太窄"}`,
    at: middle([s.from, s.to].map((r) => l.pins.get(r)!.at)),
  }));
  if (run.stuck.length) problems[0].fix = yield* fixStuck(p, run.stuck, run.extraLayer, limit);
  const issues = [...check(done, l), ...checkCircuit(done, l, true)];
  const had = new Set(problems.map((q) => q.text));
  if (!run.stuck.length) for (const i of bad(issues)) if (!had.has(i.message)) { had.add(i.message); problems.push({ text: i.message, at: place(done, l, i.targets) }); }
  const notes = [...new Set(issues.filter((i) => i.level === "警告" && !i.lack && !/段没画/.test(i.message)).map((i) => i.message))];
  if (issues.some((i) => i.lack)) notes.push(`没填电流的线都当作不超过 ${full.wires[thinnest(full)].maxAmps} A，用最细的 ${thinnest(full)}`);
  return { project: { ...p, nets: done.nets, routes: done.routes }, problems, notes };
}
const thinnest = (p: Project) => Object.entries(p.wires).sort((a, b) => a[1].od - b[1].od)[0][0];

/** 套用对话里的 AI 给的建议 */
export function follow(p: Project): Project {
  const a = p.advice;
  if (!a) return p;
  let next = a.size || a.layers ? edit.changeBoard(p, { ...(a.size && { size: a.size }), ...(a.layers && { layers: a.layers }) }) : p;
  next = { ...next, routes: [], place: next.place.map((m) => ({ ...m, ...a.place?.[m.id] })) };
  return ignore(next);
}
export const ignore = ({ advice: _, ...rest }: Project): Project => rest;
