import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { check } from "../src/core/check.ts";
import * as edit from "../src/core/edit.ts";
import { layoutOf } from "../src/core/layout.ts";
import { asCommon, changePin, resize, setCount } from "../src/core/module-edit.ts";
import { drawnLinks } from "../src/core/nets.ts";
import type { Project, Vec } from "../src/core/types.ts";

const sample = () => JSON.parse(readFileSync("tests/示例板.json", "utf8")) as Project;
const problems = (p: Project) => check(p, layoutOf(p)).filter((i) => i.level === "错误").map((i) => i.message);
const groups = (p: Project) => p.nets!.map((n) => [...n.pins].sort().join(" ")).sort();

test("从空白开始，只用编辑操作就能填出示例板", () => {
  const goal = sample();
  let p = edit.changeBoard(edit.newProject("重做"), { size: goal.size });
  expect(p.screws).toEqual(goal.screws);
  for (const m of goal.place) {
    const [next, id] = edit.addModule(p, goal.modules[m.module]);
    p = edit.moveModule(edit.rename(next, id, m.id), m.id, m.at);
  }
  for (const e of goal.exits) {
    const [next, id] = edit.addExit(p);
    p = edit.changeExit(edit.rename(next, id, e.id), e.id, { side: e.side, at: e.at });
    e.pins.forEach((q, i) => { p = edit.changeExitPin(p, e.id, i, q); });
  }
  for (const n of goal.nets!) n.pins.slice(1).forEach((q) => { p = edit.connect(p, n.pins[0], q); });
  expect(p.place.map((m) => [m.id, m.at])).toEqual(goal.place.map((m) => [m.id, m.at]));
  expect(groups(p)).toEqual(groups(goal));
});

test("改了摆放或接法，走好的线就清掉重走", () => {
  const p = sample();
  expect(p.routes.length).toBeGreaterThan(0);
  for (const q of [edit.moveModule(p, "MOS", [60, 30]), edit.rotateModule(p, "ESP"), edit.changeBoard(p, { size: [95, 70] }), edit.connect(p, "ESP.5", "ESP.6"), edit.disconnect(p, "MOS.SIG")]) expect(q.routes).toEqual([]);
});

test("删除和改名会一起处理接线", () => {
  const gone = edit.remove(sample(), "MOS");
  expect(gone.nets!.every((n) => n.pins.length > 1 && n.pins.every((q) => !q.startsWith("MOS.")))).toBe(true);
  expect(gone.modules).not.toHaveProperty("MOS 开关");
  const named = edit.rename(sample(), "MOS", "加热开关");
  expect(problems(named)).toEqual([]);
  expect(edit.netOf(named, "加热开关.OUT+")!.pins).toContain("负载.+");
  expect(() => edit.rename(sample(), "MOS", "ESP")).toThrow(/已经有/);
  expect(() => edit.rename(sample(), "MOS", "a.b")).toThrow(/不能包含/);
});

test("接线：合并、拆开、短路要先说", () => {
  const p = sample();
  const merged = edit.connect(p, "电源.-", "DCDC.OUT-");
  expect(edit.netOf(merged, "ESP.GND")).toBe(edit.netOf(merged, "MOS.VIN-"));
  expect(merged.nets).toHaveLength(p.nets!.length - 1);
  expect(edit.netOf(edit.disconnect(p, "MOS.SIG"), "ESP.4")).toBeUndefined();
  expect(edit.shortCircuit(p, "电源.+", "ESP.GND")).toEqual(["电源.+", "ESP.GND"]);
  // 信号脚已经接了地，再接电源也算
  const low = edit.connect(p, "ESP.5", "ESP.GND");
  expect(edit.shortCircuit(low, "ESP.5", "电源.+")?.[0]).toBe("电源.+");
  expect(edit.shortCircuit(p, "ESP.5", "ESP.6")).toBeUndefined();
});

test("改模组：改名的脚位接法还在，没了的脚位接法一起拿掉", () => {
  const p = sample();
  const def = structuredClone(p.modules["DC-DC MP1584"]);
  const row = def.rows.find((r) => r.pins.some((q) => q.name === "OUT+"))!;
  row.pins.find((q) => q.name === "OUT+")!.name = "VOUT";
  const named = edit.changeDef(p, def.name, def, { "OUT+": "VOUT" });
  expect(edit.netOf(named, "DCDC.VOUT")!.pins).toContain("ESP.5V");
  const lost = edit.changeDef(p, def.name, def);
  expect(edit.netOf(lost, "ESP.5V")).toBeUndefined();
  expect(() => layoutOf(lost)).not.toThrow();
  const esp = p.modules["ESP32-C3 SuperMini"];
  expect(() => layoutOf(edit.changeDef(p, esp.name, setCount(resize(esp, [30, 20]), 0, 2)))).not.toThrow();
  expect(() => edit.changeDef(p, esp.name, { ...esp, name: "MOS 开关" })).toThrow(/已经有/);
});

test("外接线拖到哪边就贴哪边，不会跑出板子", () => {
  const p = sample();
  const at = (to: Vec) => { const e = edit.moveExit(p, "电源", to).exits.find((q) => q.id === "电源")!; return [e.side, e.at]; };
  expect(at([3, 30])).toEqual(["left", 28]);
  expect(at([40, 61])).toEqual(["top", 38]);
  expect(at([40, -20])).toEqual(["bottom", 38]);
  expect(at([85, 200])[0]).toBe("top");
  expect(at([85, 61.9])[1]).toBeLessThanOrEqual(p.size[0] - 4);
});

test("板子不能太小", () => {
  expect(() => edit.changeBoard(sample(), { size: [10, 50] })).toThrow(/至少/);
  expect(() => edit.changeBoard(sample(), { layers: 0 })).toThrow(/层数/);
});

test("新加的模组、外接线和孔不会叠在一起", () => {
  let p = edit.newProject("x", [120, 90]);
  for (const def of Object.values(sample().modules)) [p] = edit.addModule(p, def);
  [p] = edit.addModule(p, Object.values(sample().modules)[1]);
  expect(p.place.map((m) => m.id)).toEqual(["ESP32-C3", "DC-DC", "MOS", "DC-DC2"]);
  for (let i = 0; i < 4; i++) { [p] = edit.addExit(p); p = edit.addHole(p, "screw")!; }
  expect(problems(p)).toEqual([]);
});

test("放不下的模组摆在板子外面，不会自己改板子", () => {
  const [p, id] = edit.addModule(edit.newProject("x", [30, 30]), sample().modules["MOS 开关"]);
  expect(p.size).toEqual([30, 30]);
  expect(edit.placementOf(p, id).at[0]).toBeGreaterThan(30);
});

test("一个点接好几条：每一条都照接的样子画，拆掉一个其他还在", () => {
  let p: Project = { ...sample(), nets: [] };
  const to = ["MOS.VIN-", "DCDC.IN-", "MOS.SGND"];
  for (const r of to) p = edit.connect(p, "电源.-", r);
  const drawn = (q: Project) => drawnLinks(q, layoutOf({ ...q, routes: [] }), q.nets![0]).map(([a, b]) => `${a.ref} ${b.ref}`);
  expect(p.nets).toHaveLength(1);
  expect(drawn(p)).toEqual(to.map((r) => `电源.- ${r}`));
  expect(drawn(edit.disconnect(p, "DCDC.IN-"))).toEqual(["电源.- MOS.VIN-", "电源.- MOS.SGND"]);
  // 拿掉中间那个点，剩下的还是接在一起
  expect(drawn(edit.disconnect(p, "电源.-"))).toHaveLength(2);
  expect(drawn(edit.rename(p, "MOS", "开关"))[0]).toBe("电源.- 开关.VIN-");
});

test("常用脚位：编号会换成名称并带上电压，自己取的名称不动，接法跟着走", () => {
  expect(asCommon("1", "24V+", [])).toEqual({ name: "24V+", type: "power", volts: 24 });
  expect(asCommon("2", "24V+", ["24V+"]).name).toBe("24V+2");
  expect(asCommon("24V+2", "GND", [])).toEqual({ name: "GND", type: "ground", volts: undefined });
  expect(asCommon("加热", "3V3+", [])).toEqual({ name: "加热", type: "power", volts: 3.3 });
  let p = edit.newProject("x");
  const def = { name: "接口", measured: false, size: [12, 6] as Vec, pcb: 1.6, rows: [{ at: [-4, 0] as Vec, dir: "x" as const, pitch: 2.54, kind: "pad" as const, pins: ["1", "2"].map((name) => ({ name, type: "signal" as const })) }] };
  let a = "", b = "";
  [p, a] = edit.addModule(p, def);
  [p, b] = edit.addModule(p, def);
  p = edit.connect(p, `${a}.1`, `${b}.1`);
  p = edit.changeDef(p, "接口", changePin(def, 0, 0, asCommon("1", "24V+", ["2"])), { 1: "24V+" });
  expect(p.nets![0]).toMatchObject({ pins: [`${a}.24V+`, `${b}.24V+`], links: [[`${a}.24V+`, `${b}.24V+`]], color: "red" });
  // 供电和电流只跟这一个有关，另一个同款的不受影响
  p = edit.setFacts(p, a, "24V+", { source: true });
  p = edit.setFacts(p, b, "24V+", { amps: 4 });
  const { pins } = layoutOf(p);
  expect([pins.get(`${a}.24V+`)!.source, pins.get(`${b}.24V+`)!.source, pins.get(`${b}.24V+`)!.amps]).toEqual([true, undefined, 4]);
  expect(edit.placementOf(edit.setFacts(p, a, "24V+", { source: false }), a).pins).toBeUndefined();
});
