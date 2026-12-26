import { expect, test } from "vitest";
import { painted, sideBySide, tagsOf } from "../src/core/drawing.ts";
import { layoutOf } from "../src/core/layout.ts";
import { segmentGap, segments } from "../src/core/plane.ts";
import { backView } from "../src/core/sheet.ts";
import type { ModuleDef, Project, Vec } from "../src/core/types.ts";
import { newProject } from "../src/core/edit.ts";

const def = (name: string): ModuleDef => ({
  name, measured: false, size: [10, 14], pcb: 1.6,
  rows: [{ at: [0, 0], dir: "y", pitch: 8, kind: "pad", pins: [{ name: "A", type: "power" }, { name: "B", type: "ground" }] }],
} as ModuleDef);
/** 两层的线中间一段走在同一个位置 */
function stacked(at: Vec = [70, 30]): Project {
  const p = newProject("测试", [80, 60]);
  return {
    ...p, layers: 2, modules: { 左: def("左"), 右: def("右") }, screws: [], locators: [],
    place: [{ id: "左", module: "左", at: [10, 30], rot: 0 }, { id: "右", module: "右", at, rot: 0 }],
    nets: [{ id: "正", pins: ["左.A", "右.A"], wire: Object.keys(p.wires)[0], color: "red" }, { id: "负", pins: ["左.B", "右.B"], wire: Object.keys(p.wires)[0], color: "black" }],
    routes: [
      { id: "正", wire: Object.keys(p.wires)[0], color: "red", layer: 1, path: ["左.A", [14, 30], [66, 30], "右.A"] },
      { id: "负", wire: Object.keys(p.wires)[0], color: "black", layer: 2, path: ["左.B", [14, 30], [66, 30], "右.B"] },
    ],
  };
}

test("上下层叠住的线画成并排，脚位不动，实际走线不变", () => {
  const p = stacked(), l = layoutOf(p), before = structuredClone(l.wires.map((w) => w.points));
  const [a, b] = sideBySide(l);
  const middle = (q: typeof a) => segments(q.points).find(([s, t]) => Math.abs(s[0] - t[0]) > 30)!;
  expect(segmentGap(middle(a), middle(b))).toBeGreaterThan((a.wire.od + b.wire.od) / 2);
  for (const q of [a, b]) for (const pin of q.wire.pins) expect(q.points).toContainEqual(pin.at);
  expect(l.wires.map((w) => w.points)).toEqual(before);
});

test("没有叠住的线照实际位置画", () => {
  const p = stacked(), l = layoutOf({ ...p, routes: [p.routes[0]] });
  expect(sideBySide(l)[0].points).toBe(l.wires[0].points);
});

test("线上写着两头是谁，左边的名称在左边", () => {
  const l = layoutOf(stacked());
  expect(tagsOf(l, sideBySide(l)).map((t) => t.text)).toEqual(["左 ↔ 右", "左 ↔ 右"]);
  const back = { ...stacked(), routes: [{ ...stacked().routes[0], path: [...stacked().routes[0].path].reverse() }] };
  expect(tagsOf(layoutOf(back), sideBySide(layoutOf(back)))[0].text).toBe("左 ↔ 右");
  expect(backView(l, 1)).toContain("右 ↔ 左");
});

test("每组线配不同颜色，指定过的照指定的，原来的项目不变", () => {
  const p = stacked(), wire = p.nets![0].wire;
  const many = { ...p, nets: [...p.nets!, { id: "正2", pins: ["x.1", "x.2"], wire, color: "red" }, { id: "自选", pins: ["y.1", "y.2"], wire, color: "yellow" }] };
  const before = structuredClone(many);
  const q = painted(many);
  expect(new Set(q.nets!.map((n) => n.color)).size).toBe(4);
  expect(q.nets![3].color).toBe("yellow");
  expect(q.routes.map((r) => r.color)).toEqual([q.nets![0].color, q.nets![1].color]);
  expect(many).toEqual(before);
});
