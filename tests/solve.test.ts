import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { autorouteNow, finish } from "../src/core/autoroute.ts";
import { check } from "../src/core/check.ts";
import { derive } from "../src/core/derive.ts";
import * as edit from "../src/core/edit.ts";
import { layoutOf } from "../src/core/layout.ts";
import { follow, solve } from "../src/core/solve.ts";
import type { Project } from "../src/core/types.ts";

vi.setConfig({ testTimeout: 30_000 });
const sample = () => JSON.parse(readFileSync("tests/示例板.json", "utf8")) as Project;
const run = (p: Project) => finish(solve(p, 3000));
const errors = (p: Project) => check(derive(p), layoutOf(derive(p))).filter((i) => i.level === "错误");
const input = (p: Project) => ({ size: p.size, layers: p.layers, modules: p.modules, place: p.place, exits: p.exits, screws: p.screws, nets: p.nets!.map((n) => n.pins) });

test("填好就走完，使用者填的东西一样都不改", () => {
  const p: Project = { ...sample(), routes: [] };
  const r = run(p);
  expect(r.problems).toEqual([]);
  expect(errors(r.project)).toEqual([]);
  expect(input(r.project)).toEqual(input(p));
});

test("已经走好的线不重走", () => {
  const p = run({ ...sample(), routes: [] }).project;
  expect(run(p).project).toEqual(p);
});

test("还没接线、信号没有共地，都会说", () => {
  expect(run(edit.newProject("x")).problems[0].text).toMatch(/还没有接线/);
  const r = run(edit.disconnect(sample(), "ESP.GND"));
  expect(r.problems.map((q) => q.text).join()).toMatch(/没有共地/);
});

test("模组叠在一起：建议移开，接受之后就走得完", () => {
  const bad = edit.moveModule(sample(), "DCDC", [30, 30]);
  let r = run(bad);
  expect(r.project.routes).toEqual([]);
  expect(input(r.project)).toEqual(input(bad));
  let rounds = 0;
  while (r.problems[0]?.fix && rounds++ < 5) r = run(r.problems[0].fix.project);
  expect(r.problems).toEqual([]);
});

test("一层走不完：标出位置，建议接受后问题变少", () => {
  const r = run(edit.changeBoard(sample(), { layers: 1 }));
  expect(r.problems.length).toBeGreaterThan(0);
  expect(r.problems.every((q) => q.at)).toBe(true);
  const next = run(r.problems[0].fix!.project);
  expect(next.problems.length).toBeLessThan(r.problems.length);
});

test("定位孔挡到模组时自己让开，螺丝孔不动", () => {
  const p = sample();
  const [x, y] = p.place[0].at;
  const r = run({ ...p, routes: [], locators: [[x, y], p.locators[1]] });
  expect(r.problems).toEqual([]);
  expect(r.project.locators[0]).not.toEqual([x, y]);
  expect(r.project.locators[1]).toEqual(p.locators[1]);
  expect(r.project.screws).toEqual(p.screws);
});

test("线种照经过模组的总电流挑；指定的不动", () => {
  let p = sample();
  p = { ...p, nets: p.nets!.map(({ fixed: _, ...n }) => ({ ...n, wire: "26AWG" })) };
  const wire = (q: Project, ref: string) => edit.netOf(derive(q), ref)!.wire;
  expect(wire(p, "负载.+")).toBe("22AWG"); // 3 A
  expect(wire(p, "电源.+")).toBe("20AWG"); // 3 A 加上降压模组
  expect(wire(p, "MOS.SIG")).toBe("26AWG");
  expect(wire(edit.setWire(p, edit.netOf(p, "MOS.SIG")!.id, "18AWG"), "MOS.SIG")).toBe("18AWG");
  expect(p.place.every((m) => !m.pins?.["VIN+"])).toBe(true);
});

test("没填电流时不丢一堆警告，只说一句用最细的线", () => {
  const p = sample();
  const bare: Project = { ...p, routes: [], exits: p.exits.map((e) => ({ ...e, pins: e.pins.map(({ name, type }) => ({ name, type })) })), nets: p.nets!.map(({ fixed: _, ...n }) => n) };
  const r = run(bare);
  expect(r.problems).toEqual([]);
  expect(r.notes.filter((t) => /供电端|算不出|没有写电压/.test(t))).toEqual([]);
  expect(r.notes.filter((t) => /没填电流/.test(t))).toHaveLength(1);
});

test("对话里给的建议，接受后才生效", () => {
  const p: Project = { ...sample(), advice: { text: "MOS 往右", place: { MOS: { at: [62, 35] } }, size: [100, 70] } };
  expect(run(p).project.place).toEqual(p.place);
  const next = follow(p);
  expect(next.advice).toBeUndefined();
  expect(next.size).toEqual([100, 70]);
  expect(edit.placementOf(next, "MOS").at).toEqual([62, 35]);
  expect(next.routes).toEqual([]);
});

test("板子很挤时自己换串接顺序，不叫人加大底板", () => {
  const p = JSON.parse(readFileSync("tests/紧凑板.json", "utf8")) as Project;
  expect(autorouteNow(derive(p)).stuck.length).toBeGreaterThan(0);
  const r = finish(solve(p, 8000));
  expect(r.problems).toEqual([]);
  expect(errors(r.project)).toEqual([]);
  expect(input(r.project)).toEqual(input(p));
  expect(r.project.nets!.some((n) => n.ordered)).toBe(false);
});
