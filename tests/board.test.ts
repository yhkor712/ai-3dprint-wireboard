import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, test } from "vitest";
import Module, { type Manifold, type ManifoldToplevel } from "manifold-3d";
import { check } from "../src/core/check.ts";
import { layoutOf, type Layout } from "../src/core/layout.ts";
import { cutLength } from "../src/core/sheet.ts";
import { makeParts, type Part } from "../src/core/solids.ts";
import { segments } from "../src/core/plane.ts";
import type { Project, Route } from "../src/core/types.ts";
import { expectWatertight } from "./helpers.ts";

const load = (): Project => JSON.parse(readFileSync("tests/示例板.json", "utf8"));
const route = (p: Project, id: string) => p.routes.find((r) => r.id === id) as Route;
let m: ManifoldToplevel;
beforeAll(async () => { m = await Module(); m.setup(); });

const overlap = (a: Manifold, b: Manifold) => a.intersect(b).volume();
const rod = (x: number, y: number, d: number, z0: number, z1: number) =>
  m.Manifold.cylinder(z1 - z0, d / 2, d / 2, 32).translate([x, y, z0]);

/** 不论哪块板都必须成立的实物条件 */
function expectBuildable(l: Layout, parts: Part[]) {
  const plates = parts.filter((q) => q.name !== "定位销");
  for (const q of parts) {
    expectWatertight(q.name, q.print);
    expect(q.print.boundingBox().min[2]).toBeCloseTo(0, 5);
  }
  for (const q of plates) expect(q.print.decompose(), `${q.name} 是一整块`).toHaveLength(1);
  parts.forEach((a, i) => parts.slice(i + 1).forEach((b) =>
    expect(overlap(a.assembled, b.assembled), `${a.name} 和 ${b.name} 相碰`).toBeLessThan(1e-3)));

  // 从背面到模组 PCB，每个针脚都有直径 2.5 mm 的通道给烙铁
  for (const pin of l.pins.values()) if (pin.kind !== "exit")
    for (const q of plates.filter((x) => x.name !== "盖板"))
      expect(overlap(q.assembled, rod(pin.at[0], pin.at[1], 2.5, -l.stack - 1, l.floor)), `${pin.ref} 被 ${q.name} 挡住`).toBeLessThan(1e-3);
  // 排针的塑料座（每针 2.54 mm 见方）也要放得下
  for (const pin of l.pins.values()) if (pin.kind === "header") {
    const seat = m.Manifold.cube([2.54, 2.54, l.s.headerPlastic]).translate([pin.at[0] - 1.27, pin.at[1] - 1.27, l.floor - l.s.headerPlastic]);
    for (const q of plates) expect(overlap(q.assembled, seat), `${pin.ref} 的塑料座碰到 ${q.name}`).toBeLessThan(1e-3);
  }
  // 模组 PCB 放得进去，而且有东西托住
  const base = parts[0].assembled;
  for (const q of l.modules) {
    const [a, b] = [q.outline.min, q.outline.max];
    const pcb = m.Manifold.cube([b[0] - a[0], b[1] - a[1], q.def.pcb]).translate([a[0], a[1], l.floor]);
    expect(overlap(base, pcb), `${q.id} 放不进槽`).toBeLessThan(1e-3);
    expect(overlap(base, pcb.translate([0, 0, -0.5])), `${q.id} 没有托底`).toBeGreaterThan(20);
  }
  for (const c of l.screws) for (const q of plates)
    expect(overlap(q.assembled, rod(c[0], c[1], 3, -30, 30)), `${q.name} 挡住螺丝`).toBeLessThan(1e-3);
  // 把每根线当成实体放进槽里，不能碰到塑料；伸出板外的一小段不算
  for (const w of l.wires) {
    const layer = l.layers[w.route.layer - 1];
    const z = -(layer.start + layer.thickness) + w.od / 2;
    const ball = (c: number[]) => m.Manifold.sphere(w.od / 2, 24).translate([c[0], c[1], z]);
    const wire = m.Manifold.union(segments(w.points).map(([a, b]) => m.Manifold.hull([ball(a), ball(b)])));
    for (const q of plates) expect(overlap(q.assembled, wire), `线 ${w.route.id} 碰到 ${q.name}`).toBeLessThan(1e-2);
  }
}

test("示例板：没有错误，只提醒模组尺寸没量过", () => {
  const p = load();
  const issues = check(p, layoutOf(p));
  expect(issues.filter((i) => i.level === "错误")).toEqual([]);
  expect(issues).toHaveLength(1);
});

test("示例板：穿线、焊接通道、叠装都没有干涉", () => {
  const l = layoutOf(load());
  expectBuildable(l, makeParts(m, l));
});

test("加盖板、模组转 90 度、背面有凸起时仍然成立", () => {
  const p = load();
  p.settings = { cover: 1.2 };
  p.modules["DC-DC MP1584"].bumps = [{ at: [2, 0], size: [5, 5], height: 1.5 }];
  p.size = [86, 70];
  p.screws = [[4.5, 4.5], [81.5, 4.5], [4.5, 65.5], [81.5, 65.5]];
  p.locators = [[40, 64], [62, 5]];
  for (const rot of [90, 180, 270] as const) {
    p.place[1] = { ...p.place[1], rot, at: [24, 15] };
    p.routes = [];
    const l = layoutOf(p);
    expect(l.floor).toBeCloseTo(1.9);
    expect(check(p, l).filter((i) => i.level === "错误")).toEqual([]);
    expectBuildable(l, makeParts(m, l));
  }
});

test("打印方向是翻面，不是镜像", () => {
  const p = load();
  const layer1 = makeParts(m, layoutOf(p)).find((q) => q.name === "走线层1")!;
  // 正面看出口在右边；翻面后槽口朝上，出口应在左边，Y 不变
  const probe = (x: number) => m.Manifold.cube([1, 0.5, 0.5], true).translate([x, 50, 2]);
  expect(overlap(layer1.print, probe(10))).toBeLessThan(1e-3);
  expect(overlap(layer1.print, probe(76))).toBeGreaterThan(0.2);
});

test("剪线长度", () => {
  const l = layoutOf(load());
  const w = l.wires.find((x) => x.route.id === "负载+")!;
  // 板上 11.5 + 弯下去 (1.2 + 2.3 - 0.9 + 1.5) + 板外 100 + 余量 10
  expect(cutLength(l, w)).toBe(Math.ceil(11.5 + 4.1 + 100 + 10));
});

describe("故意弄坏，检查要抓得到", () => {
  const cases: [string, "错误" | "警告", RegExp, (p: Project) => void][] = [
    ["同层交叉", "错误", /重叠/, (p) => { route(p, "5V").layer = 1; }],
    ["槽壁太薄", "错误", /槽壁只有/, (p) => { route(p, "5V").path.splice(1, 4, [33.7, 28.9], [25.2, 37.4], [4.36, 37.4], [2.36, 39.4]); }],
    ["斜线角度不对", "错误", /45 度/, (p) => { route(p, "负载+").path.splice(1, 0, [77, 34]); }],
    ["穿过别人的窗口", "错误", /没有接那一排/, (p) => { route(p, "12V+").path.splice(1, 0, [74.5, 50], [60, 50], [74.5, 50]); route(p, "负载+").path = ["MOS.SIG", [60, 36.27], [60, 33], "负载.+"]; route(p, "5V").path = ["DCDC.OUT+", [14.3, 21.2], [14.3, 36], "ESP.5V"]; }],
    ["压到旁边的针", "错误", /没有要接的针脚/, (p) => { route(p, "GND").path.splice(-1, 1, [2.36, 47.62], "ESP.GND"); }],
    ["离板边太近", "错误", /离板边太近/, (p) => { route(p, "GND").path.splice(1, 1, [33.7, 1], [43.5, 1], [43.5, 6.8]); }],
    ["碰到螺丝孔", "错误", /螺丝孔 .* 太近|离 螺丝孔/, (p) => { p.screws[0] = [45, 14]; }],
    ["孔在模组槽里", "错误", /碰到模组/, (p) => { p.locators[0] = [60, 35]; }],
    ["模组重叠", "错误", /太近或重叠/, (p) => { p.place[1].at = [24, 30]; }],
    ["模组超出板子", "错误", /超出板子/, (p) => { p.place[0].at = [5, 40]; }],
    ["出口斜着进", "错误", /垂直板边/, (p) => { route(p, "负载-").path.splice(1, 0, [83, 29], [83, 31], [84, 31], [84, 29]); }],
    ["两组外接线叠在一起", "错误", /叠在一起/, (p) => { p.exits[1].at = p.exits[0].at - 5; }],
    ["出口分在两层", "错误", /同一层/, (p) => { route(p, "负载-").layer = 2; }],
    ["窗口太窄", "错误", /排针座或烙铁放不进/, (p) => { p.settings = { windowWidth: 2.4 }; }],
    ["电源接到地", "错误", /电源和地/, (p) => { route(p, "负载-").path[0] = "MOS.OUT+"; }],
    ["电压不同", "错误", /不同电压/, (p) => { route(p, "5V").path[0] = "DCDC.IN+"; }],
    ["线太细", "警告", /12V\+ 在 电源\.\+ → MOS\.VIN\+ 这段有 3\.3 A/, (p) => { route(p, "12V+").wire = "22AWG"; }],
    ["绕成一圈", "警告", /算不出/, (p) => { p.routes.push({ ...route(p, "12V+"), id: "重复" }); }],
    ["焊盘太深", "警告", /可能焊不到/, (p) => { p.layers = 4; }],
    ["排针太短", "警告", /焊不牢/, (p) => { p.settings = { headerPin: 1 }; }],
  ];
  test.each(cases)("%s", (_, level, pattern, damage) => {
    const p = load();
    damage(p);
    expect(check(p, layoutOf(p)).filter((i) => i.level === level).map((i) => i.message).join("\n")).toMatch(pattern);
  });

  test("写错针脚或线种时直接说明", () => {
    const a = load(); route(a, "5V").path[0] = "DCDC.没有";
    expect(() => layoutOf(a)).toThrow(/找不到针脚/);
    const b = load(); route(b, "5V").wire = "99AWG";
    expect(() => layoutOf(b)).toThrow(/线材表/);
  });
});
