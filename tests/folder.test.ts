import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import type { ModuleDef } from "../src/core/types.ts";
import * as folder from "../src/storage/folder.ts";

/** 放在内存里的文件夹，只做用得到的部分 */
const missing = () => { throw new DOMException("没有", "NotFoundError"); };
class MemoryFile {
  kind = "file" as const;
  data: BlobPart = "";
  at = 0;
  name: string;
  constructor(name: string) { this.name = name; }
  async getFile() { return new File([this.data], this.name, { lastModified: this.at }); }
  async createWritable() {
    let next: BlobPart = "";
    return { write: async (d: BlobPart) => { next = d; }, close: async () => { this.data = next; this.at++; } };
  }
}
class MemoryDir {
  kind = "directory" as const;
  items = new Map<string, MemoryDir | MemoryFile>();
  name: string;
  constructor(name: string) { this.name = name; }
  async getFileHandle(name: string, o?: { create?: boolean }) {
    if (!this.items.has(name)) { if (!o?.create) missing(); this.items.set(name, new MemoryFile(name)); }
    return this.items.get(name)!;
  }
  async getDirectoryHandle(name: string, o?: { create?: boolean }) {
    if (!this.items.has(name)) { if (!o?.create) missing(); this.items.set(name, new MemoryDir(name)); }
    return this.items.get(name)!;
  }
  async removeEntry(name: string) { this.items.delete(name); }
  async *values() { yield* this.items.values(); }
}
const make = () => { const d = new MemoryDir("台灯"); return { d, dir: d as unknown as folder.Dir }; };
const text = readFileSync("tests/示例板.json", "utf8");
const esp = JSON.parse(readFileSync("模组/ESP32-C3 SuperMini/模组.json", "utf8")) as ModuleDef;

test("空文件夹没有项目；存进去再读出来一样，改动看得出来", async () => {
  const { dir } = make();
  expect(await folder.readProject(dir)).toBeUndefined();
  const first = await folder.saveProject(dir, text);
  expect(await folder.readProject(dir)).toEqual({ text, stamp: first });
  expect(await folder.saveProject(dir, text)).not.toBe(first);
});

test("读不懂或不是走线板的文件会说清楚", () => {
  expect(() => folder.parseProject('{"schema": 1,')).toThrow(/读不懂/);
  expect(() => folder.parseProject('{"name": "x"}')).toThrow(/不是走线板/);
  expect(folder.parseProject(text).schema).toBe(1);
});

test("选到放很多项目的上一层会认出来", async () => {
  const { d, dir } = make();
  await folder.saveModule(dir, esp);
  expect(await folder.holdsProjects(dir)).toBe(false);
  await folder.saveProject((await d.getDirectoryHandle("别的板", { create: true })) as unknown as folder.Dir, text);
  expect(await folder.holdsProjects(dir)).toBe(true);
});

test("模组存取；坏掉的跳过并说出名称", async () => {
  const { d, dir } = make();
  expect(await folder.readModules(dir)).toEqual({ modules: [], broken: [] });
  await folder.saveModule(dir, esp);
  await folder.saveModel(dir, "a.stl", new File(["x"], "a.stl"));
  const base = d.items.get("模组") as MemoryDir;
  const bad = (await base.getFileHandle("坏.json", { create: true })) as MemoryFile;
  bad.data = "{";
  expect(await folder.readModules(dir)).toEqual({ modules: [esp], broken: ["坏.json"] });
  expect(await (await folder.readModel(dir, "a.stl"))!.text()).toBe("x");
});

test("层数变少时，只清掉多出来的旧走线层，其他文件不动", async () => {
  const { d, dir } = make();
  await folder.saveProject(dir, text);
  for (const n of ["走线层1.stl", "走线层2.stl", "走线层3.stl", "我的笔记.txt", "外壳.stl"]) await d.getFileHandle(n, { create: true });
  await folder.saveOutput(dir, [{ name: "底板.stl", data: "a" }, { name: "走线层1.stl", data: "b" }] as never);
  expect([...d.items.keys()].sort()).toEqual(["项目.json", "底板.stl", "走线层1.stl", "我的笔记.txt", "外壳.stl"].sort());
});
