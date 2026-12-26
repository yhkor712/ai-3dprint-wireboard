// 对话里的 AI 用的命令，和网页用同一套计算、同一个文件夹。先读 CLAUDE.md。
//   npm run -s modules                     随工具附带的模组
//   npm run -s board                       列出 项目/ 里的项目，最近改的在前
//   npm run -s board -- 项目/某项目         走线、检查，写回 项目.json，拍一张图
//   npm run -s board -- 项目/某项目 --look  只看（会试走一次），不写文件
//   npm run -s board -- 项目/某项目 --out   再输出 STL 和装配单
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { finish } from "../src/core/autoroute.ts";
import { derive } from "../src/core/derive.ts";
import { layoutOf } from "../src/core/layout.ts";
import { moduleProblem } from "../src/core/module-edit.ts";
import { painted } from "../src/core/drawing.ts";
import { buildOutput, isStale } from "../src/core/output.ts";
import { pictures } from "../src/core/picture.ts";
import { solve } from "../src/core/solve.ts";
import type { ModuleDef, Project } from "../src/core/types.ts";

const args = process.argv.slice(2);
const has = (f: string) => args.includes(f);
const stop = (text: string): never => { console.log(text); process.exit(1); };
const json = (f: string) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch (e) { return stop(`${f} 读不懂：${(e as Error).message}`); } };

function describe(d: ModuleDef) {
  console.log(`\n## ${d.name}  ${d.size.join(" × ")} mm${d.measured ? "" : "（尺寸没量过）"}\n${d.about ?? "没有写用途"}`);
  for (const q of d.rows.flatMap((r) => r.pins)) {
    const facts = [
      q.must && "一定要接", q.use, q.range && `${q.type === "signal" ? "高电平" : "电压"} ${q.range.join(" 到 ")} V`, q.drives && `输出 ${q.drives} V`, q.volts && `${q.volts} V`,
      q.amps && `耗电 ${q.amps} A`, q.source && "供电端", q.maxAmps && `最多 ${q.maxAmps} A`, q.apart && `不能接到 ${q.apart.join("、")}`, q.avoid && `尽量不要用：${q.avoid}`,
    ].filter(Boolean);
    console.log(`- ${q.name}（${{ power: "电源", ground: "地", signal: "信号" }[q.type]}）${facts.join("；")}`);
  }
  if (d.common) console.log(`模组内相通：${d.common.map((c) => c.join(" = ")).join("；")}`);
  for (const [title, list] of [["注意", d.notes], ["没证实", d.unsure], ["来源", d.sources]] as const) if (list?.length) console.log(`${title}：\n${list.map((t) => `  - ${t}`).join("\n")}`);
}

if (has("--modules")) {
  for (const name of readdirSync("模组")) {
    const file = join("模组", name, "模组.json");
    if (!existsSync(file)) continue;
    const def = json(file) as ModuleDef;
    const wrong = moduleProblem(def);
    if (wrong) console.log(`跳过 ${file}：${wrong}`); else describe(def);
  }
  process.exit(0);
}

const dir = args.find((a) => !a.startsWith("--"));
if (!dir) {
  const found = readdirSync("项目").map((n) => join("项目", n, "项目.json")).filter(existsSync).map((f) => ({ f, at: statSync(f).mtime })).sort((a, b) => +b.at - +a.at);
  for (const { f, at } of found) console.log(`${f.slice(0, -"/项目.json".length)}  ${at.toLocaleString("zh-CN")}`);
  process.exit(0);
}
const file = join(dir, "项目.json");
const before = readFileSync(file, "utf8");
const input = json(file) as Project;

console.log(`${basename(resolve(dir))}  底板 ${input.size.join(" × ")} mm，${input.layers} 层`);
const outcome = finish(solve(input, 15_000));
const p = painted(derive(outcome.project));
const l = layoutOf(p);
for (const m of l.modules) console.log(`模组 ${m.id}（${m.def.name}）离左 ${m.outline.min[0].toFixed(1)}，离下 ${m.outline.min[1].toFixed(1)}，转 ${input.place.find((q) => q.id === m.id)!.rot}${m.def.measured ? "" : "，尺寸没量过"}`);
for (const e of p.exits) console.log(`外接线 ${e.id}：${{ left: "左", right: "右", top: "上", bottom: "下" }[e.side]}边 ${e.at} mm 起，${e.pins.map((q) => `${q.name}${q.amps ? ` ${q.amps} A` : ""}`).join("、")}`);
for (const n of p.nets ?? []) {
  const amps = n.pins.reduce((sum, r) => { const q = l.pins.get(r); return sum + (q && !q.source ? q.amps ?? 0 : 0); }, 0);
  console.log(`接在一起（${n.wire}${n.fixed ? " 指定" : ""}${amps ? `，共 ${amps.toFixed(2)} A` : ""}）：${n.pins.join(" — ")}`);
}
console.log(outcome.problems.length ? "" : `走线完成，共 ${p.routes.length} 根`);
for (const q of outcome.problems) console.log(`问题：${q.text}${q.fix ? `\n  建议：${q.fix.text}` : ""}`);
for (const t of outcome.notes) console.log(`注意：${t}`);

if (!has("--look")) {
  if (readFileSync(file, "utf8") !== before) stop("走线时网页改了这个项目，没有写回去。再跑一次");
  const text = JSON.stringify(outcome.project, null, 2) + "\n";
  writeFileSync(file, text);
  if (text !== before && (!has("--out") || outcome.problems.length) && existsSync(join(dir, "底板.stl"))) console.log("注意：文件夹里的 STL 是改之前的，不要拿去印；没有问题之后加 --out 重出");
}

// 拍成图，AI 才看得到；放在暂存资料夹，不弄乱项目
const shots = join(tmpdir(), "wireboard");
mkdirSync(shots, { recursive: true });
const html = join(shots, "看图.html");
const png = join(shots, "看图.png");
writeFileSync(html, pictures(p, l));
rmSync(png, { force: true });
const chrome = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"].find(existsSync);
if (chrome) {
  const ratio = (l.size[1] + 12) / (l.size[0] + 32);
  const height = Math.round(1368 * 0.7 * ratio + Math.ceil(l.layerCount / 2) * (676 * ratio + 60) + 100);
  try {
    execFileSync(chrome, ["--headless", "--disable-gpu", "--no-first-run", `--user-data-dir=${join(shots, "chrome")}`, `--window-size=1400,${height}`, `--screenshot=${png}`, pathToFileURL(html).href], { stdio: "ignore", timeout: 20_000 });
  } catch { /* 有时拍完不会自己结束，看文件有没有出来 */ }
}
console.log(`图：${existsSync(png) ? png : html}`);

if (!has("--out")) process.exit(0);
if (outcome.problems.length) stop("还有问题，没有输出 STL");
const { default: Module } = await import("manifold-3d");
const m = await Module();
m.setup();
const { files, parts } = buildOutput(m, outcome.project);
for (const name of readdirSync(dir)) if (isStale(name, files)) rmSync(join(dir, name));
for (const f of files) writeFileSync(join(dir, f.name), f.data);
for (const { name, print } of parts) {
  const { min, max } = print.boundingBox();
  console.log(name, max.map((v, i) => (v - min[i]).toFixed(1)).join(" × "), "mm");
}
