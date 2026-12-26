import type { Manifold } from "manifold-3d";

/** 转成二进制 STL（单位 mm）。 */
export function toStl(solid: Manifold): Uint8Array<ArrayBuffer> {
  const { numProp, vertProperties: v, triVerts } = solid.getMesh();
  const count = triVerts.length / 3;
  const buffer = new ArrayBuffer(84 + count * 50);
  const out = new DataView(buffer);
  out.setUint32(80, count, true);
  for (let t = 0; t < count; t++) {
    const p = [0, 1, 2].map((k) => {
      const i = triVerts[t * 3 + k] * numProp;
      return [v[i], v[i + 1], v[i + 2]];
    });
    const a = p[1].map((x, i) => x - p[0][i]);
    const b = p[2].map((x, i) => x - p[0][i]);
    const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const len = Math.hypot(...n) || 1;
    [...n.map((x) => x / len), ...p.flat()].forEach((x, i) => out.setFloat32(84 + t * 50 + i * 4, x, true));
  }
  return new Uint8Array(buffer);
}
