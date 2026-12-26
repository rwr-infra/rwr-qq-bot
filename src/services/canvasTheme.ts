/**
 * 画布共享设计 Token — 全部图片输出统一的设计语言(暖棕+琥珀 军事/复古风格)。
 * 原则(Refactoring UI):
 *   1. 颜色/间距/圆角/阴影统一从本模块读取, 禁止在 canvas 里裸写 hex/rgba;
 *   2. 语义优先: 用 SUCCESS/WARNING/DANGER/INFO 表达状态, 用 AMBER_* 表达强调;
 *   3. 间距走 4px 基线 scale, 圆角走 sm/md/lg 三级 + pill。
 * 注: AMBER_400/600、WARM_200/400、RADIUS.full 等为完整 scale 的预留 token,
 *     当前未被消费属设计预留, 新增画布时优先取用而非另造颜色。
 */

export const CANVAS_COLORS = {
    // 背景 — 方案 07 格里芬次世代战术 HUD (冷曜石 + 切角装甲板)
    /** 冷曜石主底色 */
    BG: '#0b0e14',
    /** 装甲板/卡片半透明底(有 OUTPUT_BG_IMG 时保持通透毛玻璃观感) */
    BG_OVERLAY: 'rgba(20, 26, 38, 0.84)',
    /** 更弱的半透明底(空闲态、斑马纹、轨道、单服行) */
    BG_OVERLAY_WEAK: 'rgba(28, 36, 52, 0.68)',
    /** 背景图上的推荐蒙层中心色(径向暗角中心通透度约 50%, 兼顾壁纸透出与浅色图文字可读性) */
    BG_IMG_OVERLAY: 'rgba(8, 12, 18, 0.50)',
    /** 背景图径向暗角边缘色 */
    BG_IMG_VIGNETTE: 'rgba(6, 9, 14, 0.72)',

    // 格里芬琥珀金强调
    AMBER_400: '#fbbf24',
    /** 主强调(accent 竖条 / 徽章 / 填充 / 峰值) */
    AMBER_500: '#f5a623',
    AMBER_600: '#d97706',

    // 钛灰中性(辅助文本、边框)
    WARM_200: '#cbd5e1',
    /** muted 文本 */
    WARM_300: '#94a3b8',
    WARM_400: '#64748b',
    WARM_500: '#475569',

    // 文本
    /** 主文本 */
    TEXT: '#f1f5f9',
    /** 弱化文本 */
    TEXT_MUTED: '#94a3b8',

    /** 数值高亮(琥珀金) */
    VALUE: '#f5a623',

    // 语义色 — 战术青 / 翡翠绿 / 琥珀金 / 绯红
    SUCCESS: '#34d399',
    WARNING: '#f5a623',
    DANGER: '#fb7185',
    INFO: '#38bdf8',

    // 方案 07 专用结构色(边框 / 遥测轨 / 氛围光)
    BORDER: 'rgba(148, 163, 184, 0.24)',
    BORDER_WEAK: 'rgba(148, 163, 184, 0.14)',
    BORDER_ACCENT: 'rgba(245, 166, 35, 0.48)',
    RAIL_BG: 'rgba(245, 166, 35, 0.09)',
    RAIL_BORDER: 'rgba(245, 166, 35, 0.34)',
    GLOW_GOLD: 'rgba(245, 166, 35, 0.11)',
    GLOW_CYAN: 'rgba(56, 189, 248, 0.08)',
    LABEL_BG: '#0e131d',

    // 衍生物(带透明度, 避免各 canvas 重复拼 rgba)
    /** 弱化文本 70% */
    MUTED_DIM: 'rgba(148, 163, 184, 0.72)',
    /** 弱化文本 60% */
    MUTED_DIMMER: 'rgba(148, 163, 184, 0.58)',
    /** chip 底色 */
    CHIP_BG: 'rgba(255, 255, 255, 0.06)',
    /** 强调 chip 底色(moderator 等) */
    CHIP_BG_ACCENT: 'rgba(245, 166, 35, 0.22)',
    /** 弱分隔线(图表网格基线) */
    LINE_WEAK: 'rgba(148, 163, 184, 0.18)',
    /** 强调面积填充(趋势图面积) */
    AREA_ACCENT: 'rgba(245, 166, 35, 0.18)',
    /** 战术青面积填充 */
    AREA_INFO: 'rgba(56, 189, 248, 0.16)',

    // ------------------------------------------------------------------
    // 兼容别名(旧命名)—— 供未逐一重排的画布平滑过渡至方案 07 配色
    // ------------------------------------------------------------------
    CARD: 'rgba(20, 26, 38, 0.84)',
    ACCENT: '#f5a623',
    MUTED: '#94a3b8',
} as const;

/** 45° 切角尺寸 scale(方案 07 装甲板核心几何特征) */
export const CANVAS_CHAMFER = {
    sm: 6,
    md: 9,
    lg: 12,
} as const;

/** 间距 scale(4px 基线, Tailwind 风格) */
export const CANVAS_SPACE: { readonly [key: number]: number } = {
    1: 4,
    2: 8,
    3: 12,
    4: 16,
    5: 20,
    6: 24,
    8: 32,
    10: 40,
    12: 48,
};

/** 圆角 scale */
export const CANVAS_RADIUS = {
    /** 行、小标签 */
    sm: 6,
    /** 趋势卡、内部面板 */
    md: 10,
    /** 主卡片 */
    lg: 12,
    /** chip 胶囊 */
    full: 9999,
} as const;

export interface CanvasShadow {
    color: string;
    blur: number;
    offsetX: number;
    offsetY: number;
}

/** 阴影 scale(仅用于顶层卡片/面板, 不给行/chip 加阴影) */
export const CANVAS_SHADOW = {
    1: { color: 'rgba(0, 0, 0, 0.35)', blur: 8, offsetX: 0, offsetY: 2 } as const,
} as const;
