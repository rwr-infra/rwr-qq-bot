import { Canvas2DContext } from './canvasBackend';
import { buildCanvasFont, CANVAS_FONT, CanvasFontFamily } from './canvasFonts';
import { CANVAS_SPACE, CanvasShadow } from './canvasTheme';

/**
 * 共享的 canvas 绘制 / 度量辅助。
 * 这些是纯函数(首参均为 ctx), 供 ServerOverviewCanvas / PlayersCanvas 等复用,
 * 避免在各 canvas 类里重复实现圆角、分段文本、截断、自适应字号等逻辑。
 */

// ============================================================================
// 颜色辅助
// ============================================================================

/**
 * 从 hex 颜色推导带透明度的 rgba 串(如徽章底 = 主色 16% 透明),
 * 避免各 canvas 重复拼 rgba 裸写。
 */
export function colorWithAlpha(hex: string, alpha: number): string {
    const value = hex.replace('#', '');
    const full = value.length === 3
        ? value.split('').map((c) => c + c).join('')
        : value;
    const num = parseInt(full, 16);
    const r = (num >> 16) & 0xff;
    const g = (num >> 8) & 0xff;
    const b = num & 0xff;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// ============================================================================
// 几何 / 文本绘制
// ============================================================================

/**
 * 在带投影的状态下执行 fn, 结束后恢复 shadow 全局状态。
 * skia-canvas 的 shadow 是全局状态, 必须 save/restore 配对, 否则影响后续绘制。
 * 阴影只用于顶层卡片/面板层级, 不要给行/chip 加。
 */
export function withShadow(
    ctx: Canvas2DContext,
    shadow: CanvasShadow,
    fn: () => void,
) {
    ctx.save();
    ctx.shadowColor = shadow.color;
    ctx.shadowBlur = shadow.blur;
    ctx.shadowOffsetX = shadow.offsetX;
    ctx.shadowOffsetY = shadow.offsetY;
    try {
        fn();
    } finally {
        ctx.restore();
    }
}

/** 绘制圆角矩形路径(不填充/描边, 调用方自行 fill()/stroke()) */
export function roundRectPath(
    ctx: Canvas2DContext,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
}

/**
 * 绘制方案 07 标志性的 45° 对角切角装甲板路径(左上 + 右下切角)。
 * 调用方自行 fill() / stroke()。
 */
export function chamferRectPath(
    ctx: Canvas2DContext,
    x: number,
    y: number,
    w: number,
    h: number,
    cut = 10,
) {
    const c = Math.max(0, Math.min(cut, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + c, y);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w, y + h - c);
    ctx.lineTo(x + w - c, y + h);
    ctx.lineTo(x, y + h);
    ctx.lineTo(x, y + c);
    ctx.closePath();
}

// ============================================================================
// 高可读统计图表原语(解决 24h/7d 曲线看不清最高点/最低点/均线的问题)
// ============================================================================

export interface ChartPoint {
    label: string;
    value: number;
}

export interface Detailed24hChartOptions {
    x: number;
    y: number;
    w: number;
    h: number;
    series: ChartPoint[];
    lineColor: string;
    areaColor: string;
    peakColor: string;
    lowColor: string;
    avgColor: string;
    gridColor: string;
    labelBg: string;
    mutedColor: string;
    yMax?: number;
    compact?: boolean;
    emptyText?: string;
}

function computeNiceMax(v: number): number {
    if (v <= 8) return 8;
    if (v <= 16) return 16;
    if (v <= 24) return 24;
    if (v <= 32) return 32;
    if (v <= 48) return 48;
    if (v <= 64) return 64;
    if (v <= 100) return 100;
    if (v <= 160) return 160;
    return Math.ceil(v / 40) * 40;
}

/**
 * 绘制带 Y 轴刻度、虚线均值线、▲最高点气泡(数值+时刻)、▼最低点气泡(数值+时刻) 与均匀 X 刻度的 24h 曲线。
 */
export function drawDetailed24hChart(
    ctx: Canvas2DContext,
    opts: Detailed24hChartOptions,
): void {
    const { x, y, w, h, series, compact = false } = opts;
    if (series.length === 0) {
        ctx.save();
        ctx.font = buildCanvasFont(CANVAS_FONT.size.sm, CANVAS_FONT.weight.normal, 'sans');
        ctx.fillStyle = opts.mutedColor;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(opts.emptyText ?? '暂无趋势数据', x + w / 2, y + h / 2);
        ctx.restore();
        return;
    }

    const padL = compact ? 24 : 32;
    const padR = compact ? 8 : 12;
    const padT = compact ? 20 : 24;
    const padB = compact ? 18 : 22;
    const cx = x + padL;
    const cy = y + padT;
    const cw = Math.max(20, w - padL - padR);
    const ch = Math.max(20, h - padT - padB);

    const maxRaw = Math.max(...series.map((p) => p.value), 1);
    const yMax = opts.yMax && opts.yMax > 0 ? Math.max(opts.yMax, maxRaw) : computeNiceMax(maxRaw * 1.12);
    const avg = Math.round(series.reduce((sum, p) => sum + p.value, 0) / series.length);

    const toX = (i: number) => cx + (series.length === 1 ? cw / 2 : (i / (series.length - 1)) * cw);
    const toY = (v: number) => cy + ch - (v / yMax) * ch;

    let peakIdx = 0;
    let lowIdx = 0;
    series.forEach((p, i) => {
        if (p.value > series[peakIdx].value) peakIdx = i;
        if (p.value < series[lowIdx].value) lowIdx = i;
    });

    ctx.save();
    // Y 轴刻度与水平网格
    const yFont = buildCanvasFont(compact ? 9 : 10, CANVAS_FONT.weight.normal, 'mono');
    ctx.font = yFont;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const yTicks = [0, Math.round(yMax / 2), yMax];
    yTicks.forEach((tv) => {
        const ty = toY(tv);
        ctx.strokeStyle = opts.gridColor;
        ctx.lineWidth = tv === 0 ? 1.2 : 0.8;
        ctx.setLineDash(tv === 0 ? [] : [3, 3]);
        ctx.beginPath();
        ctx.moveTo(cx, ty);
        ctx.lineTo(cx + cw, ty);
        ctx.stroke();

        ctx.fillStyle = opts.mutedColor;
        ctx.fillText(`${tv}`, cx - 5, ty);
    });
    ctx.setLineDash([]);

    // 面积 + 折线
    const pts = series.map((p, i) => ({ x: toX(i), y: toY(p.value), label: p.label, value: p.value }));
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.lineTo(pts[pts.length - 1].x, cy + ch);
    ctx.lineTo(pts[0].x, cy + ch);
    ctx.closePath();
    ctx.fillStyle = opts.areaColor;
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.strokeStyle = opts.lineColor;
    ctx.lineWidth = compact ? 1.8 : 2.2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();

    // 均值参考虚线
    const avgY = toY(avg);
    ctx.strokeStyle = opts.avgColor;
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 3]);
    ctx.beginPath();
    ctx.moveTo(cx, avgY);
    ctx.lineTo(cx + cw, avgY);
    ctx.stroke();
    ctx.setLineDash([]);

    // 预计算峰谷气泡包围盒, 供 均N 标签避让
    const computeCalloutBox = (
        pt: { x: number; y: number; label: string; value: number },
        prefix: string,
        above: boolean,
    ) => {
        const txt = `${prefix}${pt.value} ${pt.label}`;
        ctx.font = buildCanvasFont(compact ? 8 : 9, CANVAS_FONT.weight.bold, 'mono');
        const bw = ctx.measureText(txt).width + 8;
        const bh = compact ? 14 : 16;
        const bx = Math.max(cx + 1, Math.min(cx + cw - bw - 1, pt.x - bw / 2));
        const by = above
            ? Math.max(y + 1, pt.y - bh - 6)
            : Math.min(cy + ch - bh - 1, pt.y + 6);
        return { txt, bx, by, bw, bh };
    };
    const rectsOverlap = (
        a: { bx: number; by: number; bw: number; bh: number },
        b: { bx: number; by: number; bw: number; bh: number },
    ) =>
        a.bx < b.bx + b.bw + 2 &&
        a.bx + a.bw + 2 > b.bx &&
        a.by < b.by + b.bh + 2 &&
        a.by + a.bh + 2 > b.by;

    const peakBox = computeCalloutBox(pts[peakIdx], '▲', true);
    const lowBox = lowIdx !== peakIdx ? computeCalloutBox(pts[lowIdx], '▼', false) : null;

    // 均值底衬标签: 默认右上角, 与峰/谷气泡重叠时自动避让到左上角或均线下方
    const avgTxt = `均${avg}`;
    ctx.font = buildCanvasFont(compact ? 8 : 9, CANVAS_FONT.weight.bold, 'mono');
    const avgBw = ctx.measureText(avgTxt).width + 6;
    const avgBh = compact ? 12 : 14;
    const avgCandidates = [
        { bx: cx + cw - avgBw - 1, by: Math.max(cy, avgY - avgBh - 2) },
        { bx: cx + 2, by: Math.max(cy, avgY - avgBh - 2) },
        { bx: cx + cw - avgBw - 1, by: Math.min(cy + ch - avgBh - 1, avgY + 2) },
        { bx: cx + 2, by: Math.min(cy + ch - avgBh - 1, avgY + 2) },
    ];
    const chosenAvg =
        avgCandidates.find((cand) => {
            const box = { ...cand, bw: avgBw, bh: avgBh };
            return !rectsOverlap(box, peakBox) && (!lowBox || !rectsOverlap(box, lowBox));
        }) ?? avgCandidates[0];
    roundRectPath(ctx, chosenAvg.bx, chosenAvg.by, avgBw, avgBh, 2);
    ctx.fillStyle = colorWithAlpha(opts.labelBg, 0.9);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = opts.avgColor;
    ctx.fillText(avgTxt, chosenAvg.bx + avgBw / 2, chosenAvg.by + avgBh / 2);

    // 峰谷引线气泡 (防溢出左右裁剪)
    const drawCallout = (
        pt: { x: number; y: number },
        box: { txt: string; bx: number; by: number; bw: number; bh: number },
        color: string,
    ) => {
        ctx.strokeStyle = colorWithAlpha(color, 0.35);
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.moveTo(pt.x, cy);
        ctx.lineTo(pt.x, cy + ch);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.beginPath();
        ctx.arc(pt.x, pt.y, compact ? 3.2 : 4.2, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = opts.labelBg;
        ctx.stroke();

        roundRectPath(ctx, box.bx, box.by, box.bw, box.bh, 3);
        ctx.fillStyle = opts.labelBg;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = color;
        ctx.stroke();

        ctx.font = buildCanvasFont(compact ? 8 : 9, CANVAS_FONT.weight.bold, 'mono');
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = color;
        ctx.fillText(box.txt, box.bx + box.bw / 2, box.by + box.bh / 2);
    };

    if (lowBox) {
        drawCallout(pts[lowIdx], lowBox, opts.lowColor);
    }
    drawCallout(pts[peakIdx], peakBox, opts.peakColor);

    // X 轴均匀时间刻度(保留首尾, 中间刻度按最小像素间距防重叠)
    ctx.font = buildCanvasFont(compact ? 8 : 9, CANVAS_FONT.weight.normal, 'mono');
    ctx.fillStyle = opts.mutedColor;
    ctx.textBaseline = 'middle';
    const xLabelY = y + h - padB / 2;
    const lastIdx = series.length - 1;
    const firstW = ctx.measureText(series[0].label).width;
    const lastW = ctx.measureText(series[lastIdx].label).width;
    const xStep = series.length >= 16 ? 4 : series.length >= 8 ? 2 : 1;
    const minTickGap = compact ? 10 : 12;

    let lastDrawnRight = pts[0].x + firstW;
    ctx.textAlign = 'left';
    ctx.fillText(series[0].label, pts[0].x, xLabelY);

    if (lastIdx > 0) {
        const endLeft = pts[lastIdx].x - lastW;
        ctx.textAlign = 'right';
        ctx.fillText(series[lastIdx].label, pts[lastIdx].x, xLabelY);

        for (let i = xStep; i < lastIdx; i += xStep) {
            const label = series[i].label;
            const lw = ctx.measureText(label).width;
            const left = pts[i].x - lw / 2;
            const right = pts[i].x + lw / 2;
            if (left - lastDrawnRight >= minTickGap && endLeft - right >= minTickGap) {
                ctx.textAlign = 'center';
                ctx.fillText(label, pts[i].x, xLabelY);
                lastDrawnRight = right;
            }
        }
    }
    ctx.restore();
}

export interface RangeBarDay {
    label: string;
    min: number;
    avg: number;
    max: number;
}

export interface DailyRange7dChartOptions {
    x: number;
    y: number;
    w: number;
    h: number;
    days: RangeBarDay[];
    barColor: string;
    peakColor: string;
    dotColor: string;
    dotStroke: string;
    gridColor: string;
    mutedColor: string;
    yMax?: number;
    compact?: boolean;
    emptyText?: string;
}

/**
 * 绘制近 7 日高低区间柱(Min→Max Range Bar + 日均圆点 + 日峰值标签 + 周最高高亮)。
 * 当上游只提供单值日峰值时, min === avg === max 亦能清晰渲染为带数值柱条。
 */
export function drawDailyRange7dChart(
    ctx: Canvas2DContext,
    opts: DailyRange7dChartOptions,
): void {
    const { x, y, w, h, days, compact = false } = opts;
    if (days.length === 0) {
        ctx.save();
        ctx.font = buildCanvasFont(CANVAS_FONT.size.sm, CANVAS_FONT.weight.normal, 'sans');
        ctx.fillStyle = opts.mutedColor;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(opts.emptyText ?? '暂无7日数据', x + w / 2, y + h / 2);
        ctx.restore();
        return;
    }

    const padL = compact ? 22 : 28;
    const padR = compact ? 4 : 8;
    const padT = compact ? 18 : 22;
    const padB = compact ? 18 : 22;
    const cx = x + padL;
    const cy = y + padT;
    const cw = Math.max(20, w - padL - padR);
    const ch = Math.max(20, h - padT - padB);

    const maxRaw = Math.max(...days.map((d) => d.max), 1);
    const yMax = opts.yMax && opts.yMax > 0 ? Math.max(opts.yMax, maxRaw) : computeNiceMax(maxRaw * 1.1);
    const slotW = cw / days.length;
    const barW = Math.max(compact ? 7 : 10, Math.min(22, slotW * 0.44));
    const toY = (v: number) => cy + ch - (v / yMax) * ch;

    let peakIdx = 0;
    days.forEach((d, i) => {
        if (d.max > days[peakIdx].max) peakIdx = i;
    });

    ctx.save();
    ctx.font = buildCanvasFont(compact ? 8 : 9, CANVAS_FONT.weight.normal, 'mono');
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    [0, Math.round(yMax / 2), yMax].forEach((tv) => {
        const ty = toY(tv);
        ctx.strokeStyle = opts.gridColor;
        ctx.lineWidth = tv === 0 ? 1.2 : 0.8;
        ctx.setLineDash(tv === 0 ? [] : [2, 3]);
        ctx.beginPath();
        ctx.moveTo(cx, ty);
        ctx.lineTo(cx + cw, ty);
        ctx.stroke();
        ctx.fillStyle = opts.mutedColor;
        ctx.fillText(`${tv}`, cx - 4, ty);
    });
    ctx.setLineDash([]);

    days.forEach((d, i) => {
        const bxCenter = cx + slotW * i + slotW / 2;
        const yTop = toY(d.max);
        const yBot = d.min === d.max ? cy + ch : toY(d.min);
        const yAvg = toY(d.avg);
        const bh = Math.max(3, yBot - yTop);
        const isPeak = i === peakIdx;
        const col = isPeak ? opts.peakColor : opts.barColor;

        roundRectPath(ctx, bxCenter - barW / 2, yTop, barW, bh, 2);
        ctx.fillStyle = colorWithAlpha(col, isPeak ? 0.86 : 0.52);
        ctx.fill();
        ctx.strokeStyle = col;
        ctx.lineWidth = 1;
        ctx.stroke();

        // 日均圆点
        ctx.beginPath();
        ctx.arc(bxCenter, yAvg, compact ? 2.4 : 3.2, 0, Math.PI * 2);
        ctx.fillStyle = opts.dotColor;
        ctx.fill();
        ctx.strokeStyle = opts.dotStroke;
        ctx.lineWidth = 1.2;
        ctx.stroke();

        // 顶部日峰值数值
        ctx.font = buildCanvasFont(compact ? 8 : 9, isPeak ? CANVAS_FONT.weight.bold : CANVAS_FONT.weight.normal, 'mono');
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = isPeak ? opts.peakColor : opts.mutedColor;
        ctx.fillText(`${d.max}`, bxCenter, yTop - 2);

        // 底部日期标签
        ctx.font = buildCanvasFont(compact ? 7.5 : 8.5, CANVAS_FONT.weight.normal, 'mono');
        ctx.textBaseline = 'middle';
        ctx.fillStyle = isPeak ? opts.peakColor : opts.mutedColor;
        ctx.fillText(d.label, bxCenter, y + h - padB / 2);
    });
    ctx.restore();
}

export interface TextSegment {
    text: string;
    color: string;
    font: string;
}

/**
 * 按段绘制文本(每段可独立着色/字体), 支持左对齐或右对齐整体锚定。
 * 调用方需先设置 textBaseline。
 */
export function drawSegments(
    ctx: Canvas2DContext,
    anchorX: number,
    y: number,
    segments: TextSegment[],
    align: 'left' | 'right' = 'left',
) {
    const total = measureSegmentsWidth(ctx, segments);

    ctx.textAlign = 'left';
    let cx = align === 'right' ? anchorX - total : anchorX;
    for (const s of segments) {
        ctx.font = s.font;
        ctx.fillStyle = s.color;
        ctx.fillText(s.text, cx, y);
        cx += ctx.measureText(s.text).width;
    }
}

/**
 * 按 alphabetic baseline 绘制分段文本，并用参考字体把整行在 `midY` 处垂直居中。
 * 不传 `referenceFont` 时默认用首段字体作为参考；`referenceText` 用于更准确地计算参考字体高度。
 * 适用于需要让各段文字坐在同一 baseline 上的场景。
 */
export function drawSegmentsAlphabeticCentered(
    ctx: Canvas2DContext,
    anchorX: number,
    midY: number,
    segments: TextSegment[],
    align: 'left' | 'right' = 'left',
    referenceFont?: string,
    referenceText = 'M',
): void {
    if (segments.length === 0) return;

    const prevBaseline = ctx.textBaseline;
    ctx.textBaseline = 'alphabetic';
    ctx.font = referenceFont ?? segments[0].font;
    const m = ctx.measureText(referenceText);
    const baselineY =
        midY + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
    drawSegments(ctx, anchorX, baselineY, segments, align);
    ctx.textBaseline = prevBaseline;
}

/** 计算分段文本的总宽度(逐段设置字体后测量并累加) */
export function measureSegmentsWidth(
    ctx: Canvas2DContext,
    segments: TextSegment[],
): number {
    return segments.reduce((w, s) => {
        ctx.font = s.font;
        return w + ctx.measureText(s.text).width;
    }, 0);
}

/** 超宽文本截断 + 省略号; 在 maxWidth 内则原样返回 */
export function truncate(
    ctx: Canvas2DContext,
    text: string,
    maxWidth: number,
): string {
    if (ctx.measureText(text).width <= maxWidth) {
        return text;
    }
    // 按 Unicode code point 截断，避免拆开 emoji 代理对产生孤立 surrogate
    const cps = Array.from(text);
    while (cps.length > 1 && ctx.measureText(cps.join('') + '…').width > maxWidth) {
        cps.pop();
    }
    return cps.join('') + '…';
}

/**
 * 在 maxWidth 内绘制完整文本; 若放不下则从 startSize 递减到 minSize 寻找合适字号,
 * 仍放不下则以 minSize 绘制(不截断, 禁止换行)。
 */
export function drawFitText(
    ctx: Canvas2DContext,
    text: string,
    x: number,
    y: number,
    maxWidth: number,
    startSize: number,
    minSize: number,
    color: string,
    align: 'left' | 'right' = 'left',
    family: CanvasFontFamily = 'mono',
) {
    ctx.textAlign = align;
    for (let size = startSize; size >= minSize; size--) {
        ctx.font = buildCanvasFont(size, 'bold', family);
        if (ctx.measureText(text).width <= maxWidth) {
            ctx.fillStyle = color;
            ctx.fillText(text, x, y);
            return;
        }
    }
    ctx.font = buildCanvasFont(minSize, 'bold', family);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
}


// ============================================================================
// Chip(胶囊标签)流式布局 —— PlayersCanvas 使用
// ============================================================================

export const CHIP_FONT_PT = CANVAS_FONT.size.base; // chip 文本字号
export const CHIP_PAD_X = CANVAS_SPACE[3]; // chip 左右内边距
export const CHIP_H = 30; // chip 高度(圆角 = CHIP_H/2 → 胶囊形)
export const CHIP_GAP_X = CANVAS_SPACE[2]; // 同行 chip 间距
export const CHIP_GAP_Y = CANVAS_SPACE[2]; // chip 行间距
export const CHIP_MAX_W = 320; // 单个 chip 最大宽度(超长则截断)

export interface ChipItem {
    displayName: string; // 已含 moderator badge 的显示名
    isModerator: boolean;
}

export interface LaidChip {
    text: string; // 实际绘制文本(可能被截断)
    w: number; // chip 宽度(含左右内边距)
    isModerator: boolean;
}

export interface ChipLine {
    chips: LaidChip[];
    width: number; // 本行所有 chip + 间距的总宽
}

export interface ChipLayout {
    lines: ChipLine[];
    maxLineWidth: number;
    rows: number;
    chipAreaH: number; // chip 区域总高(不含上下间距); 0 行时为 0
}

/**
 * 把玩家名流式排成多行 chip。第一个 chip 永不因超宽被推到下一行,
 * 因此即使 wrapW 比某个 chip 还窄也不会死循环或产生空行。
 * measure 与 render 必须传入相同的 items 与 wrapW, 以保证布局一致。
 */
export function layoutChips(
    ctx: Canvas2DContext,
    items: ChipItem[],
    wrapW: number,
): ChipLayout {
    ctx.font = buildCanvasFont(CHIP_FONT_PT);
    const maxTextW = CHIP_MAX_W - CHIP_PAD_X * 2;

    const lines: ChipLine[] = [];
    let cur: ChipLine = { chips: [], width: 0 };

    for (const it of items) {
        const text = truncate(ctx, it.displayName, maxTextW);
        const w = ctx.measureText(text).width + CHIP_PAD_X * 2;
        let next = cur.chips.length === 0 ? w : cur.width + CHIP_GAP_X + w;

        if (cur.chips.length > 0 && next > wrapW) {
            lines.push(cur);
            cur = { chips: [], width: 0 };
            next = w;
        }

        cur.width = next;
        cur.chips.push({ text, w, isModerator: it.isModerator });
    }

    if (cur.chips.length > 0) {
        lines.push(cur);
    }

    const rows = lines.length;
    const maxLineWidth = lines.reduce((m, l) => Math.max(m, l.width), 0);
    const chipAreaH = rows > 0 ? rows * CHIP_H + (rows - 1) * CHIP_GAP_Y : 0;

    return { lines, maxLineWidth, rows, chipAreaH };
}
