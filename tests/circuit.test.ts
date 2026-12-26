import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { checkCircuit } from "../src/core/circuit.ts";
import { layoutOf } from "../src/core/layout.ts";
import { moduleProblem } from "../src/core/module-edit.ts";
import { DEFAULT_WIRES } from "../src/core/edit.ts";
import type { ModuleDef, Net, Project } from "../src/core/types.ts";

const lib = (n: string): ModuleDef => JSON.parse(readFileSync(`模组/${n}/模组.json`, "utf8"));
const [E, D, M] = ["ESP32-C3 SuperMini", "DC-DC MP1584", "MOS 开关"];
const net = (id: string, ...pins: string[]): Net => ({ id, pins, wire: "20AWG", color: "red" });
const base = (): Project => ({
  schema: 1, name: "t", size: [90, 70], layers: 2, wires: DEFAULT_WIRES, modules: { [E]: lib(E), [D]: lib(D), [M]: lib(M) },
  place: [
    { id: "ESP", module: E, at: [15, 50], rot: 0 },
    { id: "DC", module: D, at: [15, 15], rot: 0, pins: { "OUT+": { volts: 5 }, "IN+": { amps: 0.3 } } },
    { id: "MOS", module: M, at: [60, 35], rot: 0, pins: { "VIN+": { amps: 3 }, "OUT+": { volts: 12 } } },
  ],
  exits: [
    { id: "电源", side: "right", at: 50, pitch: 4, pins: [{ name: "-", type: "ground", source: true }, { name: "+", type: "power", volts: 12, source: true, maxAmps: 5 }] },
    { id: "灯", side: "right", at: 20, pitch: 4, pins: [{ name: "-", type: "ground", amps: 3 }, { name: "+", type: "power", amps: 3 }] },
  ],
  screws: [], locators: [], routes: [],
  nets: [
    net("12V", "电源.+", "MOS.VIN+", "DC.IN+"), net("地", "电源.-", "MOS.VIN-", "DC.IN-"), net("5V", "DC.OUT+", "ESP.5V"), net("GND", "DC.OUT-", "ESP.GND"),
    net("控制", "ESP.10", "MOS.SIG"), net("灯+", "MOS.OUT+", "灯.+"), net("灯-", "MOS.OUT-", "灯.-"),
  ],
});
const messages = (p: Project) => checkCircuit(p, layoutOf(p), true).map((i) => i.level + i.message);

test("模组资料都读得懂，正确的接法没有问题", () => {
  for (const n of [E, D, M]) expect(moduleProblem(lib(n))).toBeUndefined();
  // 3.3 V 真的刚好在 MOS 模组的下限，这条提醒是对的
  expect(messages(base())).toEqual(["警告ESP.10 的信号 3.3 V 刚好在 MOS.SIG 的下限，没有余量"]);
});
test("同一个接口两脚都供同一个电，不算两个电源并联", () => {
  const p = base();
  p.exits[0].pins.push({ name: "+2", type: "power", volts: 12, source: true });
  p.nets![0].pins.push("电源.+2");
  expect(messages(p).filter((m) => /供电端/.test(m))).toEqual([]);
});
test.each<[string, RegExp, (p: Project) => void]>([
  ["OUT- 接到地，灯关不掉", /MOS\.OUT- 和 MOS\.VIN- 不能接通/, (p) => { p.nets![1].pins.push("MOS.OUT-"); }],
  ["OUT- 绕过降压模组接到地", /MOS\.OUT- 和 MOS\.VIN- 不能接通/, (p) => { p.nets![3].pins.push("MOS.OUT-"); }],
  ["12 V 直接进 ESP", /ESP\.5V 要 3\.3 到 6 V，但 电源\.\+ 给 12 V/, (p) => { p.nets![2].pins = ["DC.OUT+", "MOS.SIG"]; p.nets![0].pins.push("ESP.5V"); }],
  ["开机会读的脚", /用到了 ESP\.9/, (p) => { p.nets![4].pins[0] = "ESP.9"; }],
  ["没有共地", /没有共地/, (p) => { p.nets![3].pins = ["DC.OUT-", "灯.-"]; p.nets![6].pins = ["MOS.OUT-", "ESP.4"]; }],
  ["漏接一定要接的脚", /一定要接：DC\.IN-/, (p) => { p.nets![1].pins.pop(); }],
  ["供电不够", /最多给 2 A/, (p) => { p.place[0].pins = { "5V": { amps: 2.5 } }; }],
  ["两个电源并联", /两个供电端接在一起/, (p) => { p.nets![2].pins.push("ESP.3V3"); }],
  ["电源碰到地", /电源和地接在一起/, (p) => { p.nets![2].pins.push("ESP.GND"); }],
  ["信号电压太低", /信号是 1\.8 V/, (p) => { p.place[0].pins = { "10": { drives: 1.8 } }; }],
  ["脚位写错", /没有这些针脚：ESP\.99/, (p) => { p.nets![4].pins[0] = "ESP.99"; }],
])("电路检查：%s", (_, pattern, damage) => {
  const p = base();
  damage(p);
  expect(messages(p).join("\n")).toMatch(pattern);
});
