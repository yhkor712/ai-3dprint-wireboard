import { mkdirSync, writeFileSync } from "node:fs";
import Module from "manifold-3d";
import { makeCoupons } from "../src/core/coupon.ts";
import { toStl } from "../src/core/stl.ts";

const m = await Module();
m.setup();
mkdirSync("校准", { recursive: true });
for (const { name, solid } of makeCoupons(m)) {
  writeFileSync(`校准/试片-${name}.stl`, toStl(solid));
  const { min, max } = solid.boundingBox();
  console.log(name, max.map((v, i) => (v - min[i]).toFixed(2)).join(" × "), "mm", (solid.volume() / 1000).toFixed(1), "cm³");
}
