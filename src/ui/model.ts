import * as THREE from "three";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import type { Vec } from "../core/types.ts";

/** STL 从正面看的样子，1:1 垫在模组底下，对脚位用 */
export type Picture = { url: string; size: Vec };

const round = (v: number) => Math.round(v * 10) / 10;

export async function readStl(file: File, flip = false): Promise<{ size: Vec; picture: Picture }> {
  let g: THREE.BufferGeometry | undefined;
  try {
    g = new STLLoader().parse(await file.arrayBuffer());
  } catch { /* 下面统一说明 */ }
  g?.computeBoundingBox();
  const size = g?.boundingBox?.getSize(new THREE.Vector3());
  if (!g?.attributes.position?.count || !size || ![size.x, size.y, size.z].every((v) => Number.isFinite(v)) || Math.max(size.x, size.y, size.z) <= 0) throw new Error(`读不懂 ${file.name}`);
  // 最薄的方向当厚度，躺平
  const thin = size.x < size.y && size.x < size.z ? "x" : size.y < size.z ? "y" : "z";
  if (thin === "x") g.rotateY(-Math.PI / 2);
  if (thin === "y") g.rotateX(Math.PI / 2);
  if (flip) g.rotateX(Math.PI);
  g.computeBoundingBox();
  const [box, mid] = [g.boundingBox!.getSize(new THREE.Vector3()), g.boundingBox!.getCenter(new THREE.Vector3())];
  g.translate(-mid.x, -mid.y, -mid.z);

  // 越靠近看的人越亮，元件的轮廓才看得出来
  const z = g.attributes.position;
  const shade = new Float32Array(z.count * 3);
  for (let i = 0; i < z.count; i++) {
    const t = box.z ? 0.5 + z.getZ(i) / box.z : 1;
    shade.set([0.35 + 0.5 * t, 0.42 + 0.48 * t, 0.42 + 0.46 * t], i * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(shade, 3));
  const scene = new THREE.Scene();
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  scene.add(new THREE.Mesh(g, mat));
  const cam = new THREE.OrthographicCamera(-box.x / 2, box.x / 2, box.y / 2, -box.y / 2, 0.1, box.z + 20);
  cam.position.set(0, 0, box.z / 2 + 10);
  const k = 900 / Math.max(box.x, box.y);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(Math.max(1, Math.round(box.x * k)), Math.max(1, Math.round(box.y * k)), false);
  renderer.render(scene, cam);
  const url = renderer.domElement.toDataURL();
  g.dispose(); mat.dispose(); renderer.dispose(); renderer.forceContextLoss();
  return { size: [round(box.x), round(box.y)], picture: { url, size: [box.x, box.y] } };
}
