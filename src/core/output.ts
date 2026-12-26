import type { ManifoldToplevel } from "manifold-3d";
import { check } from "./check.ts";
import { derive } from "./derive.ts";
import { painted } from "./drawing.ts";
import { layoutOf } from "./layout.ts";
import { assemblySheet } from "./sheet.ts";
import { makeParts, type Part } from "./solids.ts";
import { toStl } from "./stl.ts";
import type { Project } from "./types.ts";

export type OutputFile = { name: string; data: Uint8Array<ArrayBuffer> };

/** 网页和命令行共用：产生 STL 和装配单 */
export function buildOutput(m: ManifoldToplevel, project: Project): { files: OutputFile[]; parts: Part[] } {
  const p = painted(derive(project));
  const layout = layoutOf(p);
  const parts = makeParts(m, layout);
  const sheet = new TextEncoder().encode(assemblySheet(p, layout, check(p, layout)));
  return { parts, files: [...parts.map((q) => ({ name: `${q.name}.stl`, data: toStl(q.print) })), { name: "装配单.html", data: sheet }] };
}

/** 上次输出留下、这次已经不需要的 STL（例如减少层数后的走线层3） */
export const isStale = (name: string, files: OutputFile[]) =>
  /^(走线层\d+|盖板|定位销)\.stl$/.test(name.normalize("NFC")) && !files.some((f) => f.name === name.normalize("NFC"));
