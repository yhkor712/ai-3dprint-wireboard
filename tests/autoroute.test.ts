import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { autoroute, autorouteNow } from "../src/core/autoroute.ts";
import { check } from "../src/core/check.ts";
import { layoutOf } from "../src/core/layout.ts";
import type { Project } from "../src/core/types.ts";

vi.setConfig({ testTimeout: 40_000 });
const sample = (): Project => JSON.parse(readFileSync("tests/示例板.json", "utf8"));

const errors = (p: Project) => check(p, layoutOf(p)).filter((i) => i.level === "错误").map((i) => i.message);
const missing = (p: Project) => check(p, layoutOf(p)).filter((i) => i.message.includes("没画")).length;
const empty = (): Project => ({ ...sample(), routes: [] });

test("示例板的线全部拆掉，自动排完而且没有错误", () => {
  const r = autorouteNow(empty());
  expect(r.stuck).toEqual([]);
  expect(errors(r.project)).toEqual([]);
  expect(missing(r.project)).toBe(0);
  // 有得选的时候，避开焊不牢的层
  expect(check(r.project, layoutOf(r.project)).filter((i) => i.message.includes("焊不牢"))).toEqual([]);
});

test("同样的输入每次排出同样的结果", () => {
  expect(autorouteNow(empty()).project).toEqual(autorouteNow(empty()).project);
});

test("已经有的线一根都不动，只补没画的", () => {
  for (const id of sample().routes.map((r) => r.id)) {
    const before = { ...sample(), routes: sample().routes.filter((r) => r.id !== id) };
    const r = autorouteNow(before);
    expect(r.project.routes.slice(0, before.routes.length), id).toEqual(before.routes);
    expect(r.stuck, id).toEqual([]);
    expect(errors(r.project), id).toEqual([]);
  }
});

test("都画完了就不加东西", () => {
  const r = autorouteNow(sample());
  expect(r.added).toBe(0);
  expect(r.project).toEqual(sample());
});

test("一层放不下：说出被哪根线挡住，并提示加一层就行；不会自己加层", () => {
  const r = autorouteNow({ ...empty(), layers: 1 });
  expect(r.stuck.length).toBeGreaterThan(0);
  expect(r.stuck.some((s) => s.blockedBy.length > 0)).toBe(true);
  const ids = r.project.routes.map((q) => q.id);
  for (const s of r.stuck) for (const b of s.blockedBy) expect(ids).toContain(b);
  expect(r.extraLayer).toBe(true);
  expect(r.project.layers).toBe(1);
  expect(errors(r.project)).toEqual([]);
});

test("指定顺序时照接线表的顺序串接", () => {
  const p = empty();
  const net = p.nets!.find((n) => n.pins.filter((q) => !q.startsWith("电源")).length > 1)!;
  const flipped: Project = { ...p, nets: p.nets!.map((n) => (n === net ? { ...n, ordered: true, pins: [...n.pins].reverse() } : n)) };
  const r = autorouteNow(flipped);
  expect(r.stuck).toEqual([]);
  expect(errors(r.project)).toEqual([]);
  const order = r.project.routes.filter((q) => q.id.startsWith(net.id)).flatMap((q) => q.path.filter((x) => typeof x === "string"));
  const inner = [...new Set(order)].filter((q) => !q.startsWith("电源"));
  const want = [...net.pins].reverse().filter((q) => !q.startsWith("电源"));
  expect([want, [...want].reverse()]).toContainEqual(inner);
});

test("可以中途停下来", () => {
  const run = autoroute(empty());
  expect(run.next().done).toBe(false);
  run.return(undefined as never);
  expect(run.next().done).toBe(true);
});
