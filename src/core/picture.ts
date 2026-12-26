import { inkOn, sideBySide, tagsOf } from "./drawing.ts";
import type { Layout } from "./layout.ts";
import { missingLinks } from "./nets.ts";
import { backView } from "./sheet.ts";
import type { Project } from "./types.ts";

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** 正面图：模组和所有的线一起看 */
export function frontView(p: Project, l: Layout): string {
  const [W, H] = l.size;
  const Y = (y: number) => +(H - y).toFixed(2);
  const box = (r: { min: number[]; max: number[] }, style: string) =>
    `<rect x="${+r.min[0].toFixed(2)}" y="${Y(r.max[1])}" width="${+(r.max[0] - r.min[0]).toFixed(2)}" height="${+(r.max[1] - r.min[1]).toFixed(2)}" ${style}/>`;
  const label = (x: number, y: number, text: string, size: number, extra = "") =>
    `<text x="${x.toFixed(2)}" y="${y.toFixed(2)}" font-size="${size}" ${extra} style="paint-order:stroke;stroke:#fff;stroke-width:.5px">${esc(text)}</text>`;
  const lines = sideBySide(l);
  const used = new Set((p.nets ?? []).flatMap((n) => n.pins));
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-16 -6 ${W + 32} ${H + 12}" font-family="sans-serif">`,
    box({ min: [0, 0], max: [W, H] }, 'fill="#fbfaf7" stroke="#888" stroke-width=".3"'),
    ...l.modules.map((m) => box(m.outline, 'fill="#eef2ef" stroke="#9fb0a5" stroke-width=".25"')),
    ...[...lines].sort((a, b) => b.wire.route.layer - a.wire.route.layer).flatMap(({ wire: w, points }) => {
      const line = (color: string, width: number, extra = "") => `<polyline points="${points.map((q) => `${+q[0].toFixed(2)},${Y(q[1])}`).join(" ")}" fill="none" stroke="${esc(color)}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round" ${extra}/>`;
      return [line("#fff", w.od + 0.7), line(w.route.color, w.od), ...(w.route.layer > 1 ? [line("#fff", 0.45, 'stroke-dasharray="1.7 1.5"')] : []),
        ...tagsOf(l, lines).filter((t) => t.route === w.route.id).flatMap((t) => [
          `<line x1="${t.from[0]}" y1="${Y(t.from[1])}" x2="${t.to[0]}" y2="${Y(t.to[1])}" stroke="${esc(w.route.color)}" stroke-width="${w.od * 0.9}"/>`,
          `<text transform="translate(${t.at[0]} ${Y(t.at[1])}) rotate(${-t.turn})" text-anchor="middle" dy=".35em" style="font-size:${t.size.toFixed(2)}px;font-weight:600;fill:${inkOn(w.route.color)}">${esc(t.text)}</text>`])];
    }),
    ...l.windows.map((w) => box(w.rect, 'fill="none" stroke="#9aa89e" stroke-width=".15"')),
    ...[...l.screws.map((c) => [c, l.s.screwHole] as const), ...l.locators.map((c) => [c, l.s.pinHole] as const)].map(([c, d]) => `<circle cx="${c[0]}" cy="${Y(c[1])}" r="${d / 2}" fill="#bbb"/>`),
    ...(p.nets ?? []).flatMap((n) => missingLinks(p, l, n).map(([a, b]) => `<line x1="${a.at[0]}" y1="${Y(a.at[1])}" x2="${b.at[0]}" y2="${Y(b.at[1])}" stroke="#d0021b" stroke-width=".5" stroke-dasharray="1 .6"/>`)),
    ...[...l.pins.values()].map((q) => `<circle cx="${q.at[0]}" cy="${Y(q.at[1])}" r=".7" fill="${used.has(q.ref) ? "#222" : "#fff"}" stroke="#444" stroke-width=".2"/>`),
    ...l.modules.map((m) => label((m.outline.min[0] + m.outline.max[0]) / 2, Y((m.outline.min[1] + m.outline.max[1]) / 2) + 0.8, m.id, 2.6, 'text-anchor="middle" font-weight="600"')),
    ...[...l.pins.values()].map((q) => {
      if (q.kind === "exit") {
        const [x, y] = [q.at[0], Y(q.at[1])];
        const left = x === 0, right = x === W;
        return label(left ? x - 1.2 : right ? x + 1.2 : x, left || right ? y + 0.6 : y < H / 2 ? y - 1.4 : y + 2.6, q.ref, 1.8, `text-anchor="${left ? "end" : right ? "start" : "middle"}"`);
      }
      // 标签写在模组内侧；横排的直着写才不会叠
      const m = l.modules.find((o) => q.ref.startsWith(`${o.id}.`))!;
      const mid = [0, 1].map((k) => (m.outline.min[k] + m.outline.max[k]) / 2);
      const across = [...l.pins.values()].some((o) => o !== q && o.group === q.group && Math.abs(o.at[1] - q.at[1]) < 0.01);
      if (!across) return label(q.at[0] + (q.at[0] < mid[0] ? 1.6 : -1.6), Y(q.at[1]) + 0.5, q.name, 1.4, `text-anchor="${q.at[0] < mid[0] ? "start" : "end"}"`);
      const up = q.at[1] > mid[1];
      const [x, y] = [q.at[0] + 0.5, Y(q.at[1]) + (up ? 1.4 : -1.4)];
      return label(x, y, q.name, 1.4, `text-anchor="${up ? "end" : "start"}" transform="rotate(-90 ${x.toFixed(2)} ${y.toFixed(2)})"`);
    }),
    "</svg>",
  ].join("\n");
}

/** 一页看完：正面一张，每层背面各一张 */
export function pictures(p: Project, l: Layout): string {
  const views: [string, string][] = [
    ["正面：全部（中间有白虚线的在第 2 层以后；上下叠住的线画成并排；红色细虚线是还没接通）", frontView(p, l)],
    ...l.layers.map((_, i): [string, string] => [`第 ${i + 1} 层，从背面看（左右相反）`, backView(l, i + 1)]),
  ];
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>${esc(p.name)}</title>
<style>body{margin:16px;font:16px system-ui,sans-serif;display:grid;grid-template-columns:1fr 1fr;gap:16px}figure{margin:0}figure:first-child{grid-column:1/-1;width:70%;margin:auto}svg{width:100%;display:block}</style>
${views.map(([t, svg]) => `<figure><figcaption>${esc(t)}</figcaption>${svg}</figure>`).join("\n")}</html>`;
}
