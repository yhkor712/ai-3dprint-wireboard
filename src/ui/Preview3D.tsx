import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { type Label, labelsOf, titleOf } from "../core/drawing.ts";
import { layoutOf } from "../core/layout.ts";
import { loadManifold } from "../core/manifold-web.ts";
import { segments } from "../core/plane.ts";
import { makeParts } from "../core/solids.ts";
import type { Project } from "../core/types.ts";
import { Icon } from "./icons.tsx";

/** 线从所在的层往上穿到模组脚位的那一段，拆开时跟着变长 */
type Lead = { rod: THREE.Mesh; from: number; to: number; layer: number };
const FONT = 'system-ui, "PingFang SC", sans-serif';
/** 把字画成贴图；宽是高的几倍 */
function lettering(text: string, color: string, plate: boolean): { map: THREE.Texture; ratio: number } {
  const c = document.createElement("canvas");
  const g = c.getContext("2d")!;
  const font = `600 44px ${FONT}`;
  g.font = font;
  [c.width, c.height] = [Math.ceil(g.measureText(text).width) + (plate ? 28 : 12), 64];
  g.font = font;
  g.textBaseline = "middle";
  g.textAlign = "center";
  if (plate) {
    g.fillStyle = "rgba(255,255,255,.9)";
    g.beginPath();
    g.roundRect(0, 0, c.width, c.height, 14);
    g.fill();
  } else {
    g.strokeStyle = "rgba(255,255,255,.9)";
    g.lineWidth = 10;
    g.lineJoin = "round";
    g.strokeText(text, c.width / 2, 34);
  }
  g.fillStyle = color;
  g.fillText(text, c.width / 2, 34);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return { map, ratio: c.width / c.height };
}
/** 永远面向镜头、不会被挡住的名称 */
function nameTag(text: string): THREE.Sprite {
  const { map, ratio } = lettering(text, "#1f4d37", true);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthTest: false }));
  s.scale.set(ratio * 2.6, 2.6, 1);
  s.renderOrder = 10;
  return s;
}
/** 平贴在模组正反两面的脚位名称，位置和平面图一样 */
function pinName(q: Label, color: string, top: number, bottom: number): THREE.Mesh[] {
  const { map, ratio } = lettering(q.name, color, false);
  const high = 2;
  const long = ratio * high;
  const up = q.turn !== 0;
  const mid = (q.anchor === "start" ? 1 : -1) * (long / 2 - 0.2);
  const mat = new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false });
  return [1, -1].map((face) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(long, high), mat);
    const x = up ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(face, 0, 0);
    const z = new THREE.Vector3(0, 0, face);
    mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, z.clone().cross(x), z));
    mesh.position.set(q.at[0] + (up ? 0 : mid), q.at[1] + (up ? mid : 0), face > 0 ? top : bottom);
    mesh.renderOrder = 5;
    return mesh;
  });
}

/** 切到别的画面再回来，滑杆停在原来的位置 */
const kept = { gap: 8, clear: 90 };

type Scene = { leads: Lead[]; glass: THREE.Material[]; words: THREE.Material[]; groups: Map<string, THREE.Group>; render: () => void; look: (back: boolean) => void };

export function Preview3D({ project }: { project: Project }) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene | undefined>(undefined);
  const [names, setNames] = useState<string[]>([]);
  const [gap, setGap] = useState(kept.gap);
  const [clear, setClear] = useState(kept.clear);
  const [back, setBack] = useState(false);
  const [status, setStatus] = useState("正在生成立体图…");

  useEffect(() => {
    const el = host.current!;
    let stop = false;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setStatus("这个浏览器不能显示 3D");
      return;
    }
    const l = layoutOf(project);
    const [W, H] = l.size;
    const root = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, 1, 1, 5000);
    camera.up.set(0, 0, 1);
    const controls = new OrbitControls(camera, renderer.domElement);
    const render = () => renderer.render(root, camera);
    controls.addEventListener("change", render);
    const look = (back: boolean) => {
      const far = Math.max(W, H) * 1.75;
      // 背面从上边那一侧看，方向才和装配单的背面图一样
      camera.position.set(-far * 0.15, far * (back ? 0.55 : -0.55), far * (back ? -1 : 1));
      controls.target.set(0, 0, -6);
      controls.update();
      render();
    };
    look(false);
    root.add(new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.8);
    sun.position.set(-80, -120, 200);
    const under = new THREE.DirectionalLight(0xffffff, 1);
    under.position.set(80, 60, -200);
    root.add(sun, under);
    el.appendChild(renderer.domElement);
    const size = new ResizeObserver(() => {
      renderer.setPixelRatio(devicePixelRatio);
      renderer.setSize(el.clientWidth, el.clientHeight);
      camera.aspect = el.clientWidth / Math.max(1, el.clientHeight);
      camera.updateProjectionMatrix();
      render();
    });
    size.observe(el);

    loadManifold().then((m) => {
      if (stop) return;
      const groups = new Map<string, THREE.Group>();
      const glass: THREE.Material[] = [];
      const words: THREE.Material[] = [];
      const add = (name: string, ...items: THREE.Object3D[]) => {
        const g = groups.get(name) ?? new THREE.Group();
        g.add(...items);
        groups.set(name, g);
        root.add(g);
      };
      for (const { name, assembled } of makeParts(m, l)) {
        const mesh = assembled.getMesh();
        const g = new THREE.BufferGeometry();
        const xyz = new Float32Array((mesh.vertProperties.length / mesh.numProp) * 3);
        for (let i = 0; i < xyz.length / 3; i++) for (let k = 0; k < 3; k++) xyz[i * 3 + k] = mesh.vertProperties[i * mesh.numProp + k] - [W / 2, H / 2, 0][k];
        g.setAttribute("position", new THREE.BufferAttribute(xyz, 3));
        g.setIndex(new THREE.BufferAttribute(new Uint32Array(mesh.triVerts), 1));
        // 板子半透明，线才看得到；边线让形状还认得出来
        const mat = new THREE.MeshStandardMaterial({ color: 0xc9d3de, flatShading: true, roughness: 0.9, transparent: name !== "定位销" });
        if (mat.transparent) glass.push(mat);
        add(name, new THREE.Mesh(g, mat),
          new THREE.LineSegments(new THREE.EdgesGeometry(g, 30), new THREE.LineBasicMaterial({ color: 0x8793a0, transparent: true, opacity: 0.45 })));
      }
      for (const q of l.modules) {
        const [a, b] = [q.outline.min, q.outline.max];
        const box = new THREE.BoxGeometry(b[0] - a[0], b[1] - a[1], q.def.pcb);
        const mat = new THREE.MeshStandardMaterial({ color: 0x5fa383, transparent: true });
        glass.push(mat);
        const mesh = new THREE.Mesh(box, mat);
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial({ color: 0x2f6b4f }));
        for (const o of [mesh, edges]) o.position.set((a[0] + b[0]) / 2 - W / 2, (a[1] + b[1]) / 2 - H / 2, l.floor + q.def.pcb / 2);
        const tag = nameTag(q.id);
        const { at } = titleOf(q, l);
        tag.position.set(at[0] - W / 2, at[1] - H / 2, l.floor + q.def.pcb + 1);
        add("模组", mesh, edges, tag);
      }
      // 每个脚位一个小圆点和名称；没接线的画淡
      const wired = new Map(l.wires.flatMap((w) => w.pins.map((q) => [q.ref, w.route.color] as const)));
      for (const q of labelsOf(l)) {
        const pcb = l.modules.find((m) => q.ref.startsWith(`${m.id}.`))!.def.pcb;
        const at = l.pins.get(q.ref)!.at;
        const color = wired.get(q.ref);
        const dot = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, pcb + 0.2, 20).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: color ?? 0xc3cad1 }));
        dot.position.set(at[0] - W / 2, at[1] - H / 2, l.floor + pcb / 2);
        const name = pinName({ ...q, at: [q.at[0] - W / 2, q.at[1] - H / 2] }, color ? "#16191d" : "#939ca6", l.floor + pcb + 0.12, l.floor - 0.12);
        words.push(name[0].material as THREE.Material);
        add("模组", dot, ...name);
      }
      for (const e of project.exits) for (const q of e.pins) {
        const pin = l.pins.get(`${e.id}.${q.name}`)!;
        const layer = l.layers[l.exits.find((o) => o.id === e.id)!.layer - 1];
        const tag = nameTag(`${e.id} ${q.name}`);
        const out = tag.scale.x / 2 + 1;
        tag.position.set(pin.at[0] - W / 2 + (e.side === "left" ? -out : e.side === "right" ? out : 0), pin.at[1] - H / 2 + (e.side === "top" ? 2.5 : e.side === "bottom" ? -2.5 : 0), -layer.start);
        add(`走线层${l.exits.find((o) => o.id === e.id)!.layer}`, tag);
      }
      const leads: Lead[] = [];
      for (const w of l.wires) {
        const layer = l.layers[w.route.layer - 1];
        const z = -(layer.start + layer.thickness) + w.od / 2;
        const color = new THREE.Color(w.route.color);
        const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35, roughness: 0.6 });
        for (const q of w.pins) if (q.kind !== "exit") {
          const rod = new THREE.Mesh(new THREE.CylinderGeometry(w.od * 0.3, w.od * 0.3, 1, 12).rotateX(Math.PI / 2), mat);
          rod.position.set(q.at[0] - W / 2, q.at[1] - H / 2, 0);
          root.add(rod);
          leads.push({ rod, from: z, to: l.floor + 1.6, layer: w.route.layer });
        }
        for (const [a, b] of segments(w.points)) {
          const [p1, p2] = [a, b].map((c) => new THREE.Vector3(c[0] - W / 2, c[1] - H / 2, z));
          const rod = new THREE.Mesh(new THREE.CylinderGeometry(w.od / 2, w.od / 2, p1.distanceTo(p2), 16), mat);
          rod.position.copy(p1).add(p2).multiplyScalar(0.5);
          rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), p2.clone().sub(p1).normalize());
          const joint = new THREE.Mesh(new THREE.SphereGeometry(w.od / 2, 16, 12), mat);
          joint.position.copy(p2);
          add(`走线层${w.route.layer}`, rod, joint);
        }
      }
      scene.current = { leads, glass, words, groups, render, look };
      setNames([...groups.keys()]);
      setStatus("");
    }).catch((e: Error) => !stop && setStatus(`没有生成：${e.message}`));

    return () => {
      stop = true;
      scene.current = undefined;
      size.disconnect();
      controls.dispose();
      root.traverse((o) => { if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) { o.geometry.dispose(); o.material.map?.dispose(); o.material.dispose(); } });
      root.traverse((o) => { if (o instanceof THREE.Sprite) { o.material.map?.dispose(); o.material.dispose(); } });
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [project]);

  useEffect(() => {
    const s = scene.current;
    if (!s) return;
    const layers = names.filter((n) => n.startsWith("走线层")).length;
    for (const [name, g] of s.groups) {
      const n = /^走线层(\d+)$/.exec(name);
      const step = name === "模组" ? 1 : n ? -n[1] : name === "盖板" ? -layers - 1 : name === "定位销" ? 2 : 0;
      g.position.z = step * gap;
    }
    for (const { rod, from, to, layer } of s.leads) {
      const [a, b] = [from - layer * gap, to + gap];
      rod.scale.z = b - a;
      rod.position.z = (a + b) / 2;
    }
    for (const m of s.glass) {
      m.opacity = 1 - clear / 100;
      m.depthWrite = clear < 50;
    }
    // 看得穿的时候，脚位名称不要被线压住
    for (const m of s.words) m.depthTest = clear < 50;
    Object.assign(kept, { gap, clear });
    s.render();
  }, [names, gap, clear]);

  return (
    <div className="board">
      <div className="three" ref={host} />
      <div className="spread">{status ? <span role="status">{status}</span> : <label>拆开<input type="range" min={0} max={25} value={gap} onChange={(e) => setGap(+e.target.value)} /></label>}
        {!status && <label>透明<input type="range" min={0} max={100} value={clear} onChange={(e) => setClear(+e.target.value)} /></label>}
        {!status && <button type="button" onClick={() => { setBack(!back); scene.current?.look(!back); }}><Icon name="flip" />{back ? "看正面" : "看背面"}</button>}</div>
    </div>
  );
}
