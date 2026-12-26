import { readdirSync, readFileSync } from "node:fs";
import Module from "manifold-3d";
import { describe, expect, test } from "vitest";
import * as me from "../src/core/module-edit.ts";
import { layoutOf } from "../src/core/layout.ts";
import { makeParts } from "../src/core/solids.ts";
import type { ModuleDef } from "../src/core/types.ts";
import { expectWatertight } from "./helpers.ts";

const load = (n: string): ModuleDef => JSON.parse(readFileSync(`模组/${n}/模组.json`, "utf8"));
const errors = (d: ModuleDef) => me.checkModule(d).issues.filter((i) => i.level === "错误").map((i) => i.message);

test("现有模组都通过检查", () => {
  for (const n of readdirSync("模组").filter((n) => !n.startsWith("."))) {
    expect(me.moduleProblem(load(n)), n).toBeUndefined();
    expect(errors(load(n)), n).toEqual([]);
  }
});

test("过关条件：只用编辑操作，从空白建出 ESP32-C3 模组，和原文件一样", () => {
  const want = load("ESP32-C3 SuperMini");
  let d = me.newModule("ESP32-C3 SuperMini");
  d = me.resize(d, [22.5, 18]);
  d = me.addRow(d, "header");
  d = me.movePart(d, { kind: "row", index: 0 }, me.toCenter(d, [2.36, 16.62]));
  d = me.namePins(d, 0, "5V GND 3V3 4 3 2 1 0");
  d = me.changePin(d, 0, 0, { amps: 0.5 });
  d = me.changePin(d, 0, 1, { amps: 0.5 });
  d = me.copyAcross(d, 0);
  d = me.namePins(d, 1, "5 6 7 8 9 10 20 21");
  const { bumps, ...rest } = d;
  expect(bumps).toEqual([]);
  // 用途、电压这些说明不影响形状，只比外形和针脚
  const shape = (m: typeof want) => ({ name: m.name, size: m.size, pcb: m.pcb, rows: m.rows.map((r) => ({ ...r, pins: r.pins.map((q) => [q.name, q.type]) })) });
  expect(shape(rest)).toEqual(shape(want));
  expect(errors(d)).toEqual([]);
});

test("建好的模组能生成封闭的底板，凸起有让位", async () => {
  const m = await Module();
  m.setup();
  let d = me.addRow(me.resize(me.newModule("测试"), [30, 20]), "pad");
  d = me.setCount(d, 0, 5);
  d = me.movePart(d, { kind: "row", index: 0 }, me.toCenter(d, [4, 3]));
  d = me.changeBump(me.addBump(d), 0, { at: [0, 3], height: 2 });
  expect(errors(d)).toEqual([]);
  const parts = makeParts(m, layoutOf(me.trial(d)));
  for (const q of parts) expectWatertight(q.name, q.print);
});

test("改外框时，针脚离左边和下边的距离不变", () => {
  const d = load("DC-DC MP1584");
  const big = me.resize(d, [25, 20]);
  d.rows.forEach((r, i) => expect(me.fromEdge(big, big.rows[i].at)).toEqual(me.fromEdge(d, r.at)));
});

test("名称：猜类型和电压，重复自动编号，保留填过的资料", () => {
  const kind = (n: string) => { const { type, volts } = me.guessPin(n); return [type, volts]; };
  expect(["GND", "AGND", "OUT-", "-", "VSS"].map((n) => kind(n)[0])).toEqual(Array(5).fill("ground"));
  expect([kind("5V"), kind("3V3"), kind("3.3V"), kind("+12V")]).toEqual([["power", 5], ["power", 3.3], ["power", 3.3], ["power", 12]]);
  expect(["VCC", "VIN", "IN+", "VBUS"].map((n) => kind(n)[0])).toEqual(Array(4).fill("power"));
  expect(["SDA", "4", "A0", "EN", "BOOT", "SIG"].map((n) => kind(n)[0])).toEqual(Array(6).fill("signal"));
  let d = me.namePins(me.addRow(me.newModule("x"), "header"), 0, "GND、GND, SDA\nSCL");
  expect(me.pinNames(d)).toEqual(["GND", "GND2", "SDA", "SCL"]);
  expect(d.rows[0].pins[1].type).toBe("ground");
  d = me.namePins(me.changePin(d, 0, 2, { amps: 0.1 }), 0, "SCL SDA GND");
  expect(d.rows[0].pins[1]).toEqual({ name: "SDA", type: "signal", amps: 0.1 });
  expect(me.pinNames(me.reversePins(d, 0))).toEqual(["GND", "SDA", "SCL"]);
});

describe("不对的内容会被指出", () => {
  const base = load("ESP32-C3 SuperMini");
  test("不允许的编辑", () => {
    expect(() => me.changePin(base, 0, 0, { name: "GND" })).toThrow("已经有针脚");
    expect(() => me.changePin(base, 0, 0, { name: " " })).toThrow("空白");
    expect(() => me.changePin(base, 0, 0, { volts: -1 })).toThrow("负");
    expect(() => me.setCount(base, 0, 0)).toThrow("针数");
    expect(() => me.changeRow(base, 0, { pitch: 0 })).toThrow("针距");
    expect(() => me.resize(base, [0, 5])).toThrow("大于 0");
  });
  test("检查", () => {
    expect(errors(me.newModule("空"))).toEqual(["还没有针脚"]);
    expect(errors(me.setCount(base, 0, 12)).join()).toContain("在外框外面");
    expect(errors(me.movePart(base, { kind: "row", index: 1 }, base.rows[0].at)).join()).toContain("几乎重叠");
    expect(me.checkModule(me.movePart(base, { kind: "row", index: 1 }, [-8.89, 5])).issues.map((i) => i.message).join()).toContain("会连在一起");
  });
  test("手改坏的文件", () => {
    for (const bad of [null, {}, { ...base, size: [1] }, { ...base, pcb: "1.6" }, { ...base, rows: [{}] }, { ...base, rows: [...base.rows, base.rows[0]] }, { ...base, bumps: [{}] }])
      expect(me.moduleProblem(bad)).toBeTruthy();
  });
});

test("间距不一样时每针分开定位，其他针不动，窗口跟着变", () => {
  const row = { at: [14, -6] as [number, number], dir: "y" as const, pitch: 4, kind: "pad" as const, pins: ["OUT-", "OUT+", "VIN-", "VIN+"].map((name) => ({ name, type: "power" as const })) };
  const d: ModuleDef = { name: "开关", measured: false, size: [34, 16], pcb: 1.6, rows: [row] };
  const ys = (q: ModuleDef) => q.rows[0].pins.map((_, k) => me.fromEdge(q, me.pinAt(q.rows[0], k))[1]);
  const on = me.apart(d, 0, true);
  expect(ys(on)).toEqual(ys(d));
  const moved = me.movePin(me.movePin(on, 0, 2, 11.2), 0, 0, 1.5);
  expect(ys(moved)).toEqual([1.5, 6, 11.2, 14]);
  expect(ys(me.resize(moved, [34, 18]))).toEqual([1.5, 6, 11.2, 14]);
  expect(ys(me.setCount(moved, 0, 5))).toEqual([1.5, 6, 11.2, 14, 18]);
  const { layout } = me.checkModule(moved);
  const w = layout.windows[0].rect;
  for (const q of layout.pins.values()) expect(q.at[1] > w.min[1] && q.at[1] < w.max[1]).toBe(true);
  expect(w.max[1] - w.min[1]).toBeCloseTo(12.5 + 2 * layout.s.windowEnd);
  expect(me.apart(moved, 0, false).rows[0]).not.toHaveProperty("offsets");
  expect(me.moduleProblem({ ...moved, rows: [{ ...moved.rows[0], offsets: [0] }] })).toContain("间距");
});
