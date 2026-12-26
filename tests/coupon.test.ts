import { beforeAll, expect, test } from "vitest";
import Module, { type ManifoldToplevel } from "manifold-3d";
import { COUPON, makeCoupons, type Coupon } from "../src/core/coupon.ts";
import { expectWatertight } from "./helpers.ts";

let m: ManifoldToplevel;
let parts: Record<string, Coupon["solid"]>;
beforeAll(async () => {
  m = await Module();
  m.setup();
  parts = Object.fromEntries(makeCoupons(m).map((c) => [c.name, c.solid]));
});

/** 沿一条直线量出材料中的空隙：用细长探针和实体求差，读每段的长度。 */
function gaps(solid: Coupon["solid"], axis: 0 | 1, at: [number, number], z: number, from: number, to: number) {
  const s = 0.002;
  const size: [number, number, number] = axis === 0 ? [to - from, s, s] : [s, to - from, s];
  const pos: [number, number, number] = axis === 0 ? [from, at[1], z] : [at[0], from, z];
  return m.Manifold.cube(size).translate(pos).subtract(solid).decompose()
    .map((p) => p.boundingBox())
    .sort((a, b) => a.min[axis] - b.min[axis])
    .map((b) => b.max[axis] - b.min[axis]);
}
const close = (got: number[], want: number[]) => {
  expect(got).toHaveLength(want.length);
  got.forEach((g, i) => expect(g).toBeCloseTo(want[i], 2));
};

test("STL 封闭，体积与实体一致", () => {
  for (const [name, solid] of Object.entries(parts)) expectWatertight(name, solid);
});

test("槽宽与标示一致，转弯后也一样", () => {
  const s = parts["1-槽宽"];
  close(gaps(s, 1, [20, 0], 1.5, 0, 60), COUPON.grooveWidths);
  close(gaps(s, 0, [0, 57], 1.5, 0, 90), [...COUPON.grooveWidths].reverse());
});

test("焊接窗口在三种深度都贯穿且宽度正确", () => {
  const s = parts["2-焊接窗口"];
  COUPON.windowDepths.forEach((depth, k) => {
    const y = 7 + 16 * k + 4;
    for (const z of [0.05, depth - 0.5]) close(gaps(s, 0, [0, y], z, 0, 44), COUPON.windowWidths);
    close(gaps(s, 1, [6, 0], 0.05, 7 + 16 * k, 23 + 16 * k), [COUPON.windowLength]);
  });
});

test("方槽、孔和 2.54 间距", () => {
  const s = parts["3-配合"];
  close(gaps(s, 0, [0, 22], 3, 0, 30), [COUPON.pocket]);
  close(gaps(s, 1, [50, 0], 3, 18, 45), Array(5).fill(COUPON.combWidth));
  close(gaps(s, 0, [0, 7], 2, 0, 72), [...COUPON.screwHoles, ...COUPON.postHoles]);
});

test("一次打印版放得进 256 mm 热床且各件不相碰", () => {
  const { min, max } = parts["全部-一次打印"].boundingBox();
  expect(Math.max(max[0] - min[0], max[1] - min[1])).toBeLessThan(250);
  expect(parts["全部-一次打印"].decompose()).toHaveLength(4);
});
