import { readFileSync } from "node:fs";
import Module from "manifold-3d";
import { expect, test, vi } from "vitest";
import * as edit from "../src/core/edit.ts";
import { autorouteNow } from "../src/core/autoroute.ts";
import { check } from "../src/core/check.ts";
import { layoutOf } from "../src/core/layout.ts";
import { makeParts } from "../src/core/solids.ts";
import type { Project } from "../src/core/types.ts";
import { expectWatertight } from "./helpers.ts";

vi.setConfig({ testTimeout: 40_000 });
const empty = (): Project => ({ ...JSON.parse(readFileSync("tests/示例板.json", "utf8")), routes: [] });
const errors = (p: Project) => check(p, layoutOf(p)).filter((i) => i.level === "错误").map((i) => i.message);
const missing = (p: Project) => check(p, layoutOf(p)).filter((i) => i.message.includes("没画")).length;

/** 固定种子的乱数，结果可以重现 */
const random = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
/** 挑了排得快的板子；难排的要十几秒 */
const boards = [1, 2, 5, 6, 7, 11, 13, 14, 15, 18, 19, 22];
test.each(boards)("随机板 %i：排出来的线不带新错误，漏掉的都有报告", (seed) => {
  const next = random(seed * 7919);
  let p: Project = { ...empty(), layers: 1 + (seed % 3) };
  p = { ...p, size: [110, 90] };
  for (const m of p.place) p = edit.moveModule(p, m.id, [18 + Math.round(next() * 74), 16 + Math.round(next() * 58)]);
  const pins = [...layoutOf(p).pins.values()].filter((q) => q.kind !== "exit").map((q) => q.ref);
  for (let k = 0; k < 4; k++) {
    const [a, b] = [pins[Math.floor(next() * pins.length)], pins[Math.floor(next() * pins.length)]];
    const used = (r: string) => p.nets!.some((n) => n.pins.includes(r));
    if (a !== b && !used(a) && !used(b)) p = { ...p, nets: [...p.nets!, { id: `X${k}`, pins: [a, b], wire: p.nets![0].wire, color: "蓝" }] };
  }
  const old = new Set(errors(p));
  const r = autorouteNow(p);
  expect(errors(r.project).filter((m) => !old.has(m))).toEqual([]);
  expect(missing(r.project) > 0).toBe(r.stuck.length > 0);
});

test("自动排完的板子能生成封闭的零件", async () => {
  const m = await Module();
  m.setup();
  const r = autorouteNow(empty());
  const parts = makeParts(m, layoutOf(r.project));
  expect(parts.length).toBeGreaterThanOrEqual(4);
  for (const q of parts) expectWatertight(q.name, q.print);
});
