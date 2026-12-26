// 单位一律 mm、A、V。坐标是从正面（模组面）看：X 向右，Y 向上，原点在板子左下角。
export type Vec = [number, number];

export type PinInfo = {
  name: string;
  type: "power" | "ground" | "signal";
  volts?: number;
  /** 这个针脚消耗（或回流）的电流 */
  amps?: number;
  /** 这个针脚是供电端（或回流终点） */
  source?: boolean;
  // ---- 以下给 AI 和电路检查用，可以不填 ----
  /** 能做什么 */
  use?: string;
  /** 尽量不要接的原因 */
  avoid?: string;
  /** 能接受的电压；信号脚是高电平要落在的范围 */
  range?: Vec;
  /** 信号脚输出的高电平 */
  drives?: number;
  /** 供电端最多能给的电流 */
  maxAmps?: number;
  /** 一定要接，不接模组就不能用 */
  must?: boolean;
  /** 不能和同一模组的这些脚接通，包括绕过别的模组接通 */
  apart?: string[];
  /** 电机、水泵、继电器、电磁阀这类有线圈的负载 */
  coil?: boolean;
};

export type PinRow = {
  /** 第一针相对模组中心的位置。后面的针往右（dir 是 x）或往上（dir 是 y）排，所以直排的 pins 是从下到上写 */
  at: Vec;
  dir: "x" | "y";
  pitch: number;
  /** 间距不一样时，每一针离第一针多远；没写就照 pitch 平均排 */
  offsets?: number[];
  /** pad：没焊排针的焊盘孔；header：已焊排针，针朝下 */
  kind: "pad" | "header";
  pins: PinInfo[];
};

export type ModuleDef = {
  name: string;
  /** 尺寸是否用卡尺量过实物 */
  measured: boolean;
  size: Vec;
  pcb: number;
  rows: PinRow[];
  /** 背面凸起的元件，位置是相对模组中心的矩形中心 */
  bumps?: { at: Vec; size: Vec; height: number }[];
  /** 用途 */
  about?: string;
  /** 插口在哪一边（没有旋转时），要靠着板边才插得进 */
  port?: { side: Exit["side"]; name: string };
  /** 模组里面本来就接通的针脚 */
  common?: string[][];
  /** 电从哪两脚进、哪两脚出（先正后负）。volts 为 same 时电压不变，否则是换压，效率 0 到 1 */
  flow?: { in: [string, string]; out: [string, string]; volts?: "same"; efficiency?: number };
  notes?: string[];
  /** 资料从哪里来 */
  sources?: string[];
  /** 还没证实的事 */
  unsure?: string[];
  /** 对照用的 STL，放在项目的 模组/ 里；flip 表示要翻面 */
  stl?: { file: string; flip?: boolean };
};

export type WireDef = { od: number; maxAmps: number };

export type Exit = {
  id: string;
  side: "left" | "right" | "top" | "bottom";
  /** 第一根线在板边上的位置（左右边是 Y，上下边是 X），之后依 pitch 递增 */
  at: number;
  pitch: number;
  pins: PinInfo[];
};

/** 一根实体线。path 里的字符串是针脚（"模组.针脚" 或 "出口.名称"），数字对是转折点。 */
export type Route = { id: string; wire: string; color: string; layer: number; path: Path };
export type Path = (string | Vec)[];

/** 要接在一起的针脚。线种和颜色以这里为准，Route 是它实际走的线。 */
export type Net = { id: string; pins: string[]; wire: string; color: string; /** 线种是指定的，不照电流自动挑 */ fixed?: boolean; /** 自动排线要照 pins 的顺序串接 */ ordered?: boolean; /** 使用者在画面上接的是哪两点，只用来画接法；通不通看 pins */ links?: [string, string][] };

export type Settings = {
  grooveClearance: number; // 槽宽 = 线外径 + 这个值
  layerFloor: number; // 层厚 = 层内最粗线外径 + 这个值
  minWall: number;
  edgeWall: number;
  windowWidth: number;
  windowEnd: number; // 窗口超出首尾针中心的长度
  maxSolderDepth: number;
  moduleClearance: number; // 模组槽每边余量
  baseFloor: number; // 模组下方的底板厚度
  screwHole: number;
  pinHole: number;
  pinDiameter: number;
  headerPlastic: number; // 排针塑料座高度
  headerPin: number; // 塑料座以下的针长
  exitZone: number; // 线在板边要直走多长
  exitTail: number; // 板外留线长度
  extraLength: number;
  cover: number; // 盖板厚度，0 表示不要
};

export type Placement = { id: string; module: string; at: Vec; rot: 0 | 90 | 180 | 270; /** 这个项目里才知道的电压、电流 */ pins?: Record<string, Partial<Omit<PinInfo, "name">>> };

export type Project = {
  schema: 1;
  name: string;
  size: Vec;
  layers: number;
  settings?: Partial<Settings>;
  wires: Record<string, WireDef>;
  /** 项目自带的模组副本 */
  modules: Record<string, ModuleDef>;
  place: Placement[];
  exits: Exit[];
  screws: Vec[];
  locators: Vec[];
  nets?: Net[];
  routes: Route[];
  /** 对话里的 AI 提的修改建议；网页会问使用者要不要接受 */
  advice?: Advice;
  /** 装配时使用者要做的事，印在装配单最前面 */
  todo?: string[];
};

/** 接受后才会生效 */
export type Advice = { text: string; place?: Record<string, { at?: Vec; rot?: Placement["rot"] }>; size?: Vec; layers?: number };

/** 暂定值，试片量完后修改 */
export const DEFAULTS: Settings = {
  grooveClearance: 0.2,
  layerFloor: 0.5,
  minWall: 0.8,
  edgeWall: 1.2,
  windowWidth: 4,
  windowEnd: 2,
  maxSolderDepth: 6.5,
  moduleClearance: 0.2,
  baseFloor: 1.2,
  screwHole: 3.4,
  pinHole: 4.2,
  pinDiameter: 4,
  headerPlastic: 2.5,
  headerPin: 6,
  exitZone: 6,
  exitTail: 100,
  extraLength: 10,
  cover: 0,
};
