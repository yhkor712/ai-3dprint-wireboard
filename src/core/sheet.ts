import type { Issue } from "./check.ts";
import { inkOn, mirrored, tagsOf } from "./drawing.ts";
import type { Layout, RoutedWire } from "./layout.ts";
import { lengthOf } from "./plane.ts";
import type { Project } from "./types.ts";

/** 剪线长度：板上路径 + 每个针脚往下弯的长度 + 出口留线 + 余量 */
export function cutLength(l: Layout, w: RoutedWire): number {
  const layer = l.layers[w.route.layer - 1];
  const drop = l.floor + layer.start + layer.thickness - w.od / 2;
  const ends = w.pins.reduce((sum, q, i) => {
    if (q.kind === "exit") return sum + l.s.exitTail;
    const passes = i > 0 && i < w.pins.length - 1 ? 2 : 1;
    // 排针在线的高度就能焊，只需要绕针；焊盘要弯到底板下
    return sum + (q.kind === "header" ? 4 : drop + 1.5) * passes;
  }, 0);
  return Math.ceil(lengthOf(w.points) + ends + l.s.extraLength);
}

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** 从背面看的单层图（焊线时看到的方向，左右与正面相反） */
export function backView(l: Layout, layer: number): string {
  const [W, H] = l.size;
  const X = (x: number) => +(W - x).toFixed(2);
  const Y = (y: number) => +(H - y).toFixed(2);
  const box = (r: { min: number[]; max: number[] }, cls: string) =>
    `<rect class="${cls}" x="${X(r.max[0])}" y="${Y(r.max[1])}" width="${+(r.max[0] - r.min[0]).toFixed(2)}" height="${+(r.max[1] - r.min[1]).toFixed(2)}"/>`;
  const mine = l.wires.filter((w) => w.route.layer === layer);
  const used = new Set(mine.flatMap((w) => w.pins));
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-14 -4 ${W + 28} ${H + 8}">`,
    `<style>text{font:1.7px sans-serif;fill:#222}.b{fill:#f4f4f2;stroke:#888;stroke-width:.3}.m{fill:none;stroke:#aaa;stroke-width:.2;stroke-dasharray:1 .7}.w{fill:#fff;stroke:#bbb;stroke-width:.2}.h{fill:#ccc}</style>`,
    box({ min: [0, 0], max: [W, H] }, "b"),
    ...l.modules.map((m) => box(m.outline, "m")),
    ...l.windows.map((w) => box(w.rect, "w")),
    ...l.screws.map((c) => `<circle class="h" cx="${X(c[0])}" cy="${Y(c[1])}" r="${l.s.screwHole / 2}"/>`),
    ...l.locators.map((c) => `<circle class="h" cx="${X(c[0])}" cy="${Y(c[1])}" r="${l.s.pinHole / 2}"/>`),
    ...mine.map((w) => `<polyline points="${w.points.map((q) => `${X(q[0])},${Y(q[1])}`).join(" ")}" fill="none" stroke="${esc(w.route.color)}" stroke-width="${w.od}" stroke-linejoin="round" stroke-linecap="round"/>`),
    // 从背面看左右相反，斜的方向也相反
    ...tagsOf(l, mine.map((wire) => ({ wire, points: wire.points }))).map((t) => `<text transform="translate(${X(t.at[0])} ${Y(t.at[1])}) rotate(${+t.turn.toFixed(2)})" text-anchor="middle" dy=".35em" style="font-size:${t.size.toFixed(2)}px;font-weight:600;fill:${inkOn(mine.find((w) => w.route.id === t.route)!.route.color)}">${esc(mirrored(t.text))}</text>`),
    ...[...l.pins.values()].filter((q) => q.kind !== "exit").map((q) => `<circle cx="${X(q.at[0])}" cy="${Y(q.at[1])}" r=".5" fill="${used.has(q) ? "#000" : "#bbb"}"/>`),
    ...[...used].map((q) => {
      const exit = q.kind === "exit";
      const left = X(q.at[0]) < W / 2;
      const x = exit ? (left ? -0.8 : W + 0.8) : X(q.at[0]) + 0.6;
      const y = Y(q.at[1]) + (exit ? 0.6 : -0.8);
      // 横排针脚的标签斜放，2.54 mm 间距也不会叠在一起
      const slant = [...l.pins.values()].some((o) => o !== q && o.group === q.group && Math.abs(o.at[1] - q.at[1]) < 0.01);
      return `<text x="${x}" y="${y}" ${exit ? (left ? 'text-anchor="end"' : "") : slant ? `transform="rotate(-50 ${x} ${y})"` : ""} style="paint-order:stroke;stroke:#fff;stroke-width:.5px">${esc(exit ? q.ref : q.name)}</text>`;
    }),
    ...l.modules.map((m) => `<text x="${X((m.outline.min[0] + m.outline.max[0]) / 2)}" y="${+(Y(m.outline.min[1]) + 1.5).toFixed(2)}" text-anchor="middle" style="font-size:1.5px;fill:#555;paint-order:stroke;stroke:#fff;stroke-width:.6px">${esc(m.id)}</text>`),
    "</svg>",
  ].join("\n");
}

export function assemblySheet(p: Project, l: Layout, all: Issue[]): string {
  const issues = all.filter((i) => !i.lack);
  const total = l.base + l.stack + l.s.cover;
  const notes = Object.values(p.modules).filter((m) => m.notes?.length).map((m) => [m.name, m.notes!] as const);
  const cell = (c: string | number) =>
    String(c).startsWith("color:") ? `<i style="background:${esc(String(c).slice(6))}"></i>` : esc(String(c));
  const row = (cells: (string | number)[]) => `<tr>${cells.map((c) => `<td>${cell(c)}</td>`).join("")}</tr>`;
  const table = (head: string[], rows: (string | number)[][]) =>
    `<table><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr>${rows.map(row).join("")}</table>`;
  const layers = l.layers.map((_, i) => {
    const mine = l.wires.filter((w) => w.route.layer === i + 1);
    const steps = mine.flatMap((w) => w.pins.slice(1).map((q, k) => ["□", w.route.id, w.pins[k].ref, q.ref]));
    return `<section><h2>第 ${i + 1} 层${i ? "" : "（贴着底板）"}</h2>
<p>放上走线层${i + 1}，槽口朝外。下图是从背面看，左右和正面相反。</p>
${backView(l, i + 1)}
${table(["顺序", "线", "线种", "剪线长度 mm", "依次焊接", "图上颜色"], mine.map((w, k) => [k + 1, w.route.id, w.route.wire, cutLength(l, w), w.pins.map((q) => q.ref).join(" → "), `color:${w.route.color}`]))}
<h3>通断测试（放下一层之前做）</h3>
${table(["完成", "线", "从", "到"], steps)}
<p>再测每个焊接窗口里相邻的针脚，确认没有短路。</p></section>`;
  });
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>${esc(p.name)} 装配单</title>
<style>body{font:14px/1.6 system-ui,sans-serif;max-width:800px;margin:32px auto;padding:0 16px;color:#222}h1,h2,h3{font-weight:500}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:4px 8px;text-align:left}svg{width:100%}i{display:inline-block;width:32px;height:12px;border:1px solid #999;print-color-adjust:exact}section{break-before:page}</style>
<h1>${esc(p.name)} 装配单</h1>
<ul><li>板子 ${l.size.join(" × ")} mm，总厚 ${total.toFixed(1)} mm</li>
<li>M3 螺丝 ${l.screws.length} 颗：要穿过 ${total.toFixed(1)} mm，再加螺帽厚度</li>
<li>模组从正面放进底板，${l.locators.length ? "插好定位销，" : ""}再从背面一层一层装</li></ul>
${p.todo?.length ? `<h2>先看：装配和通电前要做的事</h2><ol>${p.todo.map((t) => `<li>${esc(t)}</li>`).join("")}</ol>` : ""}
${notes.length ? `<h2>模组注意事项</h2>${notes.map(([name, list]) => `<h3>${esc(name)}</h3><ul>${list.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>`).join("")}` : ""}
<h2>检查结果</h2>
${issues.length ? `<ul>${issues.map((i) => `<li>${i.level}：${esc(i.message)}</li>`).join("")}</ul>` : "<p>没有问题</p>"}
${layers.join("\n")}
<section><h2>收尾</h2><p>锁上螺丝。常插拔的接口和拉到板外的线，点一点胶固定。通电前再量一次电源和地有没有短路。</p></section></html>`;
}
