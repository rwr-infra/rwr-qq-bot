import { Canvas2DContext } from './canvasBackend';
import { buildCanvasFont, CANVAS_FONT } from './canvasFonts';
import {
    CanvasShadow,
    CANVAS_CHAMFER,
    CANVAS_COLORS,
    CANVAS_RADIUS,
    CANVAS_SHADOW,
    CANVAS_SPACE,
} from './canvasTheme';
import {
    chamferRectPath,
    colorWithAlpha,
    drawSegments,
    measureSegmentsWidth,
    roundRectPath,
    truncate,
    withShadow,
    TextSegment,
} from './canvasHelpers';

/**
 * 共享布局原语 — 各 canvas 复用的页面级绘制单元。
 * 以「最常用场景」优先, 不追求过度抽象; 需要精细控制时仍可直接调用底层 ctx。
 */

// ============================================================================
// 宽度策略
// ============================================================================

/** 服务器类 canvas 的宽度 clamp 区间 */
export const CANVAS_MIN_WIDTH = 560;
export const CANVAS_MAX_WIDTH = 880;
/** 方案 07 左侧竖排遥测轨宽度(需要时绘制在画布最左侧) */
export const CANVAS_RAIL_W = 28;

/** 卡片内容最大可用宽(按 MAX_WIDTH 与标准 PAD/卡片内边距推算, measure 与 paint 共用) */
export const CANVAS_CARD_CONTENT_MAX_W =
    CANVAS_MAX_WIDTH - CANVAS_SPACE[6] * 2 - CANVAS_SPACE[4] * 2;

/** 把内容自然宽 clamp 到 [MIN_WIDTH, MAX_WIDTH] */
export function clampCanvasWidth(naturalW: number): number {
    return Math.min(
        Math.max(Math.ceil(naturalW), CANVAS_MIN_WIDTH),
        CANVAS_MAX_WIDTH,
    );
}

/**
 * 组装「截断后的名称 + 尾段」分段文本:
 * 先测尾段总宽, 名称截断预算 = maxContentW - 尾段宽(长名称以省略号截断, 防溢出)。
 * players/whereis/maps/map-detail 共用同一算法, 避免各自维护截断预算。
 */
export function buildTruncatedNameSegments(
    ctx: Canvas2DContext,
    name: string,
    tail: TextSegment[],
    maxContentW: number,
    nameFont: string,
    nameColor: string = CANVAS_COLORS.TEXT,
): TextSegment[] {
    const tailW = measureSegmentsWidth(ctx, tail);
    ctx.font = nameFont;
    const nameMaxW = Math.max(60, maxContentW - tailW);
    return [
        {
            text: `${truncate(ctx, name, nameMaxW)}: `,
            color: nameColor,
            font: nameFont,
        },
        ...tail,
    ];
}

// ============================================================================
// 页面标题 / 小节标题
// ============================================================================

const PAGE_TITLE_H = 56;
const SECTION_HEADER_H = 40;

export interface PageTitleOptions {
    /** 标题右侧统计分段的右对齐锚点 x(默认 width - PAD) */
    rightX?: number;
    /** 标题区高度(默认 56) */
    height?: number;
    /** 标题分段文本(支持命中高亮等), 传入则替代 title 纯文本绘制 */
    titleSegments?: TextSegment[];
}

/**
 * 页面大标题(2xl sans) + 右侧统计分段(右对齐)。
 * 调用后 textBaseline 恢复为 'top', textAlign 为 'left'。
 */
export function renderPageTitle(
    ctx: Canvas2DContext,
    x: number,
    y: number,
    title: string,
    rightSegments?: TextSegment[],
    options: PageTitleOptions = {},
): number {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    if (options.titleSegments && options.titleSegments.length > 0) {
        drawSegments(ctx, x, y, options.titleSegments);
    } else {
        ctx.fillStyle = CANVAS_COLORS.TEXT;
        ctx.font = buildCanvasFont(
            CANVAS_FONT.size['2xl'],
            CANVAS_FONT.weight.bold,
            'sans',
        );
        ctx.fillText(title, x, y);
    }

    if (rightSegments && rightSegments.length > 0) {
        // 右侧统计与标题按 alphabetic baseline 对齐,
        // 避免小字号统计被视觉上感知为“飘在标题上方”。
        const titleFont = buildCanvasFont(
            CANVAS_FONT.size['2xl'],
            CANVAS_FONT.weight.bold,
            'sans',
        );
        ctx.font = titleFont;
        // measureText 受当前 textBaseline 影响, 先用 alphabetic 取准确度量
        ctx.textBaseline = 'alphabetic';
        const titleMetrics = ctx.measureText(title);
        const titleBaselineY = y + titleMetrics.emHeightAscent;
        ctx.textBaseline = 'alphabetic';
        drawSegments(
            ctx,
            options.rightX ?? x + CANVAS_MAX_WIDTH - CANVAS_SPACE[6],
            titleBaselineY,
            rightSegments,
            'right',
        );
        ctx.textBaseline = 'top';
    }
    ctx.textAlign = 'left';

    return y + (options.height ?? PAGE_TITLE_H);
}

export interface SectionHeaderOptions {
    x?: number;
    /** 右侧说明的右对齐锚点 x */
    rightX?: number;
    /** 小节标题区高度(默认 40) */
    height?: number;
}

/**
 * 方案 07 左侧竖排遥测轨(G&K Cyber Tactical 标志性结构)。
 */
export function renderTelemetryRail(
    ctx: Canvas2DContext,
    height: number,
    topLabel = 'RWR.OPS // 07',
    bottomLabel = 'LIVE TELEMETRY',
): void {
    ctx.save();
    ctx.fillStyle = CANVAS_COLORS.RAIL_BG;
    ctx.fillRect(0, 0, CANVAS_RAIL_W, height);
    ctx.fillStyle = CANVAS_COLORS.RAIL_BORDER;
    ctx.fillRect(CANVAS_RAIL_W - 1, 0, 1, height);

    // 上下竖排英文标识
    ctx.font = buildCanvasFont(8, CANVAS_FONT.weight.bold, 'mono');
    ctx.fillStyle = CANVAS_COLORS.AMBER_500;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const topLabelY = 62;
    const topLabelHalf = ctx.measureText(topLabel).width / 2;
    ctx.save();
    ctx.translate(CANVAS_RAIL_W / 2, topLabelY);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(topLabel, 0, 0);
    ctx.restore();

    const showBottomLabel = height >= 260;
    const bottomLabelY = height - 68;
    const bottomLabelHalf = showBottomLabel
        ? ctx.measureText(bottomLabel).width / 2
        : 0;
    if (showBottomLabel) {
        ctx.save();
        ctx.translate(CANVAS_RAIL_W / 2, bottomLabelY);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText(bottomLabel, 0, 0);
        ctx.restore();
    }

    // 中间金色短竖条: 仅在与上下竖排标签有足够间距时绘制(避免矮画布重叠)
    const barH = Math.min(42, Math.max(18, height * 0.1));
    const barY = (height - barH) / 2;
    const clearsTop = barY >= topLabelY + topLabelHalf + 12;
    const clearsBottom =
        !showBottomLabel ||
        barY + barH <= bottomLabelY - bottomLabelHalf - 12;
    if (clearsTop && clearsBottom) {
        ctx.fillRect((CANVAS_RAIL_W - 3) / 2, barY, 3, barH);
    }
    ctx.restore();
}

/** 小节标题(xl sans + 琥珀金竖条 + 右侧等宽说明), 垂直居中 */
export function renderSectionHeader(
    ctx: Canvas2DContext,
    y: number,
    title: string,
    rightNote = '',
    options: SectionHeaderOptions = {},
): number {
    const x = options.x ?? CANVAS_SPACE[6];
    const height = options.height ?? SECTION_HEADER_H;
    const midY = y + height / 2;

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    ctx.font = buildCanvasFont(
        CANVAS_FONT.size.lg,
        CANVAS_FONT.weight.bold,
        'sans',
    );
    ctx.fillStyle = CANVAS_COLORS.AMBER_500;
    ctx.fillRect(x, midY - 7, 5, 14);

    ctx.fillStyle = CANVAS_COLORS.TEXT;
    ctx.fillText(title, x + 13, midY);

    if (rightNote) {
        ctx.textAlign = 'right';
        ctx.font = buildCanvasFont(
            CANVAS_FONT.size.xs,
            CANVAS_FONT.weight.bold,
            'mono',
        );
        ctx.fillStyle = CANVAS_COLORS.TEXT_MUTED;
        ctx.fillText(
            rightNote,
            options.rightX ?? x + CANVAS_MAX_WIDTH - CANVAS_SPACE[6],
            midY,
        );
        ctx.textAlign = 'left';
    }

    ctx.textBaseline = 'top';
    return y + height;
}

// ============================================================================
// 卡片
// ============================================================================

export interface CardOptions {
    radius?: number;
    fillStyle?: string;
    /** 传 null 关闭阴影 */
    shadow?: CanvasShadow | null;
}

/** 方案 07 切角装甲板卡片 + 钛灰描边 + 默认 shadow-1 */
export function renderCard(
    ctx: Canvas2DContext,
    x: number,
    y: number,
    w: number,
    h: number,
    options: CardOptions = {},
): void {
    const cut = options.radius === 0 ? 0 : Math.min(options.radius ?? CANVAS_CHAMFER.md, CANVAS_CHAMFER.lg);
    const shadow = options.shadow === undefined ? CANVAS_SHADOW[1] : options.shadow;
    const draw = () => {
        if (cut > 0) {
            chamferRectPath(ctx, x, y, w, h, cut);
        } else {
            roundRectPath(ctx, x, y, w, h, 0);
        }
        ctx.fillStyle = options.fillStyle ?? CANVAS_COLORS.BG_OVERLAY;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = CANVAS_COLORS.BORDER;
        ctx.stroke();
    };
    if (shadow) {
        withShadow(ctx, shadow, draw);
    } else {
        draw();
    }
}

export interface KpiCardOptions {
    x: number;
    y: number;
    w: number;
    h: number;
    label: string;
    value: string;
    valueColor?: string;
    sub?: string;
}

/** 方案 07 切角 KPI 装甲卡: 右上战术色标条 + label + 大号等宽数值 + sub */
export function renderKpiCard(
    ctx: Canvas2DContext,
    opts: KpiCardOptions,
): void {
    const { x, y, w, h, label, value, valueColor = CANVAS_COLORS.TEXT, sub } =
        opts;

    renderCard(ctx, x, y, w, h, { radius: CANVAS_CHAMFER.sm });

    // 右上角 28px 语义微条
    ctx.fillStyle = valueColor === CANVAS_COLORS.TEXT ? CANVAS_COLORS.INFO : valueColor;
    ctx.fillRect(x + w - 28, y, 28, 2);

    const innerX = x + CANVAS_SPACE[4];
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    ctx.font = buildCanvasFont(
        CANVAS_FONT.size.xs,
        CANVAS_FONT.weight.bold,
        'mono',
    );
    ctx.fillStyle = CANVAS_COLORS.TEXT_MUTED;
    ctx.fillText(label, innerX, y + 13);

    ctx.font = buildCanvasFont(
        CANVAS_FONT.size['2xl'],
        CANVAS_FONT.weight.bold,
        'mono',
    );
    ctx.fillStyle = valueColor;
    ctx.fillText(truncate(ctx, value, w - CANVAS_SPACE[8]), innerX, y + 34);

    if (sub) {
        ctx.font = buildCanvasFont(
            CANVAS_FONT.size.sm,
            CANVAS_FONT.weight.normal,
            'sans',
        );
        ctx.fillStyle = CANVAS_COLORS.TEXT_MUTED;
        ctx.fillText(truncate(ctx, sub, w - CANVAS_SPACE[8]), innerX, y + 70);
    }

    ctx.textBaseline = 'top';
}

export interface ChipOptions {
    bg?: string;
    textColor?: string;
    font?: string;
    radius?: number;
    /** 边框颜色(如 moderator 高亮), 传 undefined 不描边 */
    borderColor?: string;
    borderWidth?: number;
}

/** 胶囊 chip(带左右内边距绘制文本), 可选描边; chip 不加阴影 */
export function renderChip(
    ctx: Canvas2DContext,
    x: number,
    y: number,
    w: number,
    h: number,
    text: string,
    options: ChipOptions = {},
): void {
    const radius = options.radius ?? h / 2;
    ctx.fillStyle = options.bg ?? CANVAS_COLORS.CHIP_BG;
    roundRectPath(ctx, x, y, w, h, radius);
    ctx.fill();

    if (options.borderColor) {
        ctx.strokeStyle = options.borderColor;
        ctx.lineWidth = options.borderWidth ?? 1;
        roundRectPath(ctx, x, y, w, h, radius);
        ctx.stroke();
    }

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font =
        options.font ??
        buildCanvasFont(CANVAS_FONT.size.base, CANVAS_FONT.weight.bold, 'mono');
    ctx.fillStyle = options.textColor ?? CANVAS_COLORS.TEXT;
    ctx.fillText(text, x + CANVAS_SPACE[3], y + h / 2);
    ctx.textBaseline = 'top';
}

export interface EmptyCardOptions {
    radius?: number;
    fillStyle?: string;
}

/** 空状态占位卡片(居中 muted 文本) */
export function renderEmptyCard(
    ctx: Canvas2DContext,
    x: number,
    y: number,
    w: number,
    h: number,
    text: string,
    options: EmptyCardOptions = {},
): void {
    renderCard(ctx, x, y, w, h, options);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = buildCanvasFont(
        CANVAS_FONT.size.base,
        CANVAS_FONT.weight.normal,
        'sans',
    );
    ctx.fillStyle = CANVAS_COLORS.TEXT_MUTED;
    ctx.fillText(text, x + w / 2, y + h / 2);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
}

// ============================================================================
// Iteration 02 共享战术 HUD 原语 (#w / #m / #p 复用)
// ============================================================================

export interface TacticalHeaderBadge {
    title: string;
    valueSegments: TextSegment[];
    accentColor: string;
}

export interface TacticalHeaderOptions {
    x: number;
    y: number;
    w: number;
    eyebrow: string;
    titleSegments: TextSegment[];
    subtitleSegments?: TextSegment[];
    badge?: TacticalHeaderBadge;
    height?: number;
    sectionGap?: number;
}

/**
 * 按真实墨迹包围盒垂直居中绘制文本；mock measureText 缺字段时回退到 middle。
 */
export function drawInkCenteredText(
    ctx: Canvas2DContext,
    text: string,
    x: number,
    midY: number,
): void {
    const prevBaseline = ctx.textBaseline;
    // 必须先切到 alphabetic 再 measureText，否则前序 top/middle 会让 actualBoundingBoxAscent 变成负值导致首段飞偏
    ctx.textBaseline = 'alphabetic';
    const m = ctx.measureText(text.trim() || text);
    if (
        typeof m.actualBoundingBoxAscent === 'number' &&
        typeof m.actualBoundingBoxDescent === 'number'
    ) {
        const bl =
            midY +
            (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
        ctx.fillText(text, x, bl);
    } else {
        ctx.textBaseline = 'middle';
        ctx.fillText(text, x, midY);
    }
    ctx.textBaseline = prevBaseline;
}

/**
 * 方案 07 统一眉标页头: 琥珀金短横 + 眉标 + 主标题 + 副标题 + 右侧切角徽章 + 底部高亮分隔线。
 */
export function renderTacticalHeader(
    ctx: Canvas2DContext,
    options: TacticalHeaderOptions,
): number {
    const {
        x,
        y,
        w,
        eyebrow,
        titleSegments,
        subtitleSegments,
        badge,
        height = 88,
        sectionGap = CANVAS_SPACE[4],
    } = options;

    const prevFont = ctx.font;
    ctx.save();
    ctx.textAlign = 'left';

    // 先度量右侧徽章宽度, 为主标题预留水平空间避免绘制到徽章下方
    const badgeTitleFont = buildCanvasFont(8.5, CANVAS_FONT.weight.bold, 'mono');
    let badgeW = 0;
    if (badge) {
        ctx.font = badgeTitleFont;
        const badgeTitleW = ctx.measureText(badge.title).width;
        const badgeValW = measureSegmentsWidth(ctx, badge.valueSegments);
        badgeW = Math.max(124, Math.ceil(Math.max(badgeTitleW, badgeValW)) + 28);
    }
    const titleMaxW = badge ? Math.max(40, w - badgeW - 16) : w;

    // 眉标琥珀金短横 + 等宽大写标签
    ctx.fillStyle = CANVAS_COLORS.AMBER_500;
    ctx.fillRect(x, y + 6, 14, 2);
    ctx.font = buildCanvasFont(9, CANVAS_FONT.weight.bold, 'mono');
    ctx.textBaseline = 'middle';
    ctx.fillText(eyebrow, x + 22, y + 7);

    // 主标题(受 titleMaxW 水平预算约束, 超宽则截断并停止后续分段)
    ctx.textBaseline = 'top';
    let titleX = x;
    let remainingTitleW = titleMaxW;
    for (const seg of titleSegments) {
        if (remainingTitleW <= 0) break;
        ctx.font = seg.font;
        const segW = ctx.measureText(seg.text).width;
        if (segW <= remainingTitleW) {
            ctx.fillStyle = seg.color;
            ctx.fillText(seg.text, titleX, y + 20);
            titleX += segW;
            remainingTitleW -= segW;
        } else {
            if (remainingTitleW >= ctx.measureText('…').width) {
                const clipped = truncate(ctx, seg.text, remainingTitleW);
                ctx.save();
                ctx.beginPath();
                ctx.rect(titleX, y, remainingTitleW, height);
                ctx.clip();
                ctx.fillStyle = seg.color;
                ctx.fillText(clipped, titleX, y + 20);
                ctx.restore();
            }
            break;
        }
    }

    // 副标题(可选)
    if (subtitleSegments && subtitleSegments.length > 0) {
        let sx = x;
        for (const seg of subtitleSegments) {
            ctx.font = seg.font;
            ctx.fillStyle = seg.color;
            drawInkCenteredText(ctx, seg.text, sx, y + 69);
            sx += ctx.measureText(seg.text).width;
        }
    }

    // 右侧切角状态徽章(可选)
    if (badge) {
        const badgeH = 44;
        const badgeX = x + w - badgeW;
        const badgeY = y + 16;

        chamferRectPath(ctx, badgeX, badgeY, badgeW, badgeH, CANVAS_CHAMFER.sm);
        ctx.fillStyle = colorWithAlpha(badge.accentColor, 0.12);
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = colorWithAlpha(badge.accentColor, 0.5);
        ctx.stroke();

        ctx.fillStyle = badge.accentColor;
        ctx.fillRect(badgeX + 10, badgeY + 9, 2, badgeH - 18);

        ctx.font = badgeTitleFont;
        ctx.fillStyle = CANVAS_COLORS.TEXT_MUTED;
        ctx.textAlign = 'left';
        drawInkCenteredText(ctx, badge.title, badgeX + 18, badgeY + 13);

        let valCursorX = badgeX + 18;
        for (const seg of badge.valueSegments) {
            ctx.font = seg.font;
            ctx.fillStyle = seg.color;
            drawInkCenteredText(ctx, seg.text, valCursorX, badgeY + 29);
            valCursorX += ctx.measureText(seg.text).width;
        }
    }

    // 底部分隔线 + 左侧 112px 琥珀金强调段
    const dividerY = y + height;
    ctx.fillStyle = CANVAS_COLORS.BORDER_WEAK;
    ctx.fillRect(x, dividerY, w, 1);
    ctx.fillStyle = CANVAS_COLORS.AMBER_500;
    ctx.fillRect(x, dividerY - 1, 112, 2);

    ctx.restore();
    ctx.font = prevFont;
    return y + height + sectionGap;
}

export interface TelemetryStripCell {
    label: string;
    value: string;
    valueColor?: string;
}

export const TELEMETRY_STRIP_H = 38;

/**
 * 4 格扁平单行微遥测摘要条(不膨胀垂直高度)。
 */
export function renderTelemetryStrip(
    ctx: Canvas2DContext,
    x: number,
    y: number,
    w: number,
    cells: TelemetryStripCell[],
): number {
    if (cells.length === 0) return y;
    const gap = CANVAS_SPACE[2];
    const cellW = (w - gap * (cells.length - 1)) / cells.length;

    ctx.save();
    cells.forEach((cell, idx) => {
        const cx = x + idx * (cellW + gap);
        chamferRectPath(
            ctx,
            cx,
            y,
            cellW,
            TELEMETRY_STRIP_H,
            CANVAS_CHAMFER.sm,
        );
        ctx.fillStyle = colorWithAlpha(CANVAS_COLORS.BG_OVERLAY, 0.85);
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = CANVAS_COLORS.BORDER_WEAK;
        ctx.stroke();

        const midY = y + TELEMETRY_STRIP_H / 2;
        const innerW = Math.max(0, cellW - 24);
        const maxLabelW = Math.max(0, innerW * 0.55);

        ctx.textAlign = 'left';
        ctx.font = buildCanvasFont(9.5, CANVAS_FONT.weight.normal, 'mono');
        ctx.fillStyle = CANVAS_COLORS.TEXT_MUTED;
        const labelText = maxLabelW > 0 ? truncate(ctx, cell.label, maxLabelW) : '';
        const labelW = labelText ? ctx.measureText(labelText).width : 0;
        const renderedLabelW = labelText && labelW <= innerW ? labelW : 0;
        if (renderedLabelW > 0) {
            drawInkCenteredText(ctx, labelText, cx + 12, midY);
        }

        const maxValW = Math.max(0, innerW - renderedLabelW - 10);
        if (maxValW > 0) {
            ctx.textAlign = 'right';
            ctx.font = buildCanvasFont(11.5, CANVAS_FONT.weight.bold, 'mono');
            ctx.fillStyle = cell.valueColor ?? CANVAS_COLORS.TEXT;
            const valText = truncate(ctx, cell.value, maxValW);
            if (ctx.measureText(valText).width <= maxValW) {
                drawInkCenteredText(ctx, valText, cx + cellW - 12, midY);
            }
        }
    });
    ctx.restore();

    return y + TELEMETRY_STRIP_H;
}

export interface SegmentedLoadBarOptions {
    segments?: number;
    segW?: number;
    segH?: number;
    gap?: number;
    skew?: number;
}

/** 10 格倾斜平行四边形战术占用条; 返回总宽度 */
export function getSegmentedLoadBarWidth(
    options: SegmentedLoadBarOptions = {},
): number {
    const segments = options.segments ?? 10;
    const segW = options.segW ?? 7;
    const gap = options.gap ?? 2;
    const skew = options.skew ?? 2.2;
    return segments * segW + (segments - 1) * gap + skew;
}

export function drawSegmentedLoadBar(
    ctx: Canvas2DContext,
    x: number,
    y: number,
    ratio: number,
    color: string,
    options: SegmentedLoadBarOptions = {},
): void {
    const segments = options.segments ?? 10;
    const segW = options.segW ?? 7;
    const segH = options.segH ?? 9;
    const gap = options.gap ?? 2;
    const skew = options.skew ?? 2.2;
    const clamped = Math.max(0, Math.min(1, ratio));
    const lit =
        clamped <= 0 ? 0 : Math.min(segments, Math.ceil(clamped * segments));

    ctx.save();
    for (let i = 0; i < segments; i++) {
        const sx = x + i * (segW + gap);
        ctx.beginPath();
        ctx.moveTo(sx + skew, y);
        ctx.lineTo(sx + skew + segW, y);
        ctx.lineTo(sx + segW, y + segH);
        ctx.lineTo(sx, y + segH);
        ctx.closePath();
        ctx.fillStyle =
            i < lit ? color : colorWithAlpha(CANVAS_COLORS.TEXT_MUTED, 0.18);
        ctx.fill();
    }
    ctx.restore();
}

/** 紧凑战术微标签(如 INVASION / 剩 16 空位 / FULL / ★ 2 MOD); 返回实际绘制宽 */
export function measureMiniTagWidth(
    ctx: Canvas2DContext,
    text: string,
    fontPt = 8.5,
): number {
    const prevFont = ctx.font;
    ctx.font = buildCanvasFont(fontPt, CANVAS_FONT.weight.bold, 'mono');
    const width = Math.ceil(ctx.measureText(text).width) + 12;
    ctx.font = prevFont;
    return width;
}

export function renderMiniTag(
    ctx: Canvas2DContext,
    x: number,
    y: number,
    text: string,
    accentColor: string,
    options: { height?: number; fontPt?: number; align?: 'left' | 'right' } = {},
): number {
    const h = options.height ?? 18;
    const fontPt = options.fontPt ?? 8.5;
    const w = measureMiniTagWidth(ctx, text, fontPt);
    const drawX = options.align === 'right' ? x - w : x;

    const prevFont = ctx.font;
    ctx.save();
    ctx.fillStyle = colorWithAlpha(accentColor, 0.14);
    ctx.fillRect(drawX, y, w, h);
    ctx.strokeStyle = colorWithAlpha(accentColor, 0.5);
    ctx.lineWidth = 1;
    ctx.strokeRect(drawX + 0.5, y + 0.5, w - 1, h - 1);

    ctx.font = buildCanvasFont(fontPt, CANVAS_FONT.weight.bold, 'mono');
    ctx.fillStyle = accentColor;
    ctx.textAlign = 'center';
    drawInkCenteredText(ctx, text, drawX + w / 2, y + h / 2);
    ctx.restore();
    ctx.font = prevFont;

    return w;
}

/** 绯红左色标切角离线警示条(与 #o / #s 保持一致) */
export function renderOfflineAlertBar(
    ctx: Canvas2DContext,
    x: number,
    y: number,
    w: number,
    h: number,
    name: string,
    middleText: string,
    agoText: string,
): void {
    ctx.save();
    chamferRectPath(ctx, x, y, w, h, CANVAS_CHAMFER.sm);
    ctx.fillStyle = colorWithAlpha(CANVAS_COLORS.DANGER, 0.09);
    ctx.fill();
    ctx.strokeStyle = colorWithAlpha(CANVAS_COLORS.DANGER, 0.28);
    ctx.lineWidth = 1;
    ctx.stroke();

    // 左侧 3px 绯红强调竖条(裁剪至切角路径)
    chamferRectPath(ctx, x, y, w, h, CANVAS_CHAMFER.sm);
    ctx.clip();
    ctx.fillStyle = CANVAS_COLORS.DANGER;
    ctx.fillRect(x, y, 3, h);

    const padL = 14;
    const padR = 14;
    const colGap = 12;
    const midY = y + h / 2;

    // 右列: agoText (上限 w * 0.25)
    const agoFont = buildCanvasFont(10.5, CANVAS_FONT.weight.bold, 'mono');
    ctx.font = agoFont;
    const maxAgoW = Math.max(0, w * 0.25);
    const agoDrawn = maxAgoW > 0 ? truncate(ctx, agoText, maxAgoW) : '';
    const agoW = agoDrawn ? ctx.measureText(agoDrawn).width : 0;
    const rightStart = x + w - padR - agoW;

    // 左列: name (上限 w * 0.42)
    const nameFont = buildCanvasFont(
        CANVAS_FONT.size.sm,
        CANVAS_FONT.weight.bold,
        'sans',
    );
    ctx.font = nameFont;
    const maxNameW = Math.max(0, w * 0.42);
    const nameDrawn = maxNameW > 0 ? truncate(ctx, name, maxNameW) : '';
    const nameW = nameDrawn ? ctx.measureText(nameDrawn).width : 0;
    const leftEnd = x + padL + nameW;

    ctx.textAlign = 'left';
    ctx.font = nameFont;
    ctx.fillStyle = CANVAS_COLORS.TEXT;
    if (nameDrawn) {
        drawInkCenteredText(ctx, nameDrawn, x + padL, midY);
    }

    ctx.textAlign = 'right';
    ctx.font = agoFont;
    ctx.fillStyle = CANVAS_COLORS.DANGER;
    if (agoDrawn) {
        drawInkCenteredText(ctx, agoDrawn, x + w - padR, midY);
    }

    // 中列: 严格限定在 [leftEnd + colGap, rightStart - colGap] 之间, 绝不与左右列重叠
    const midLeft = leftEnd + colGap;
    const midRight = rightStart - colGap;
    const maxMidW = midRight - midLeft;
    if (middleText && maxMidW > 0) {
        const midFont = buildCanvasFont(10.5, CANVAS_FONT.weight.normal, 'mono');
        ctx.font = midFont;
        const midDrawn = truncate(ctx, middleText, maxMidW);
        if (ctx.measureText(midDrawn).width <= maxMidW) {
            ctx.textAlign = 'center';
            ctx.fillStyle = CANVAS_COLORS.TEXT_MUTED;
            drawInkCenteredText(ctx, midDrawn, (midLeft + midRight) / 2, midY);
        }
    }
    ctx.restore();
}

export interface MapPlateOptions {
    duration?: string;
    maxW?: number;
    height?: number;
    fontPt?: number;
    align?: 'left' | 'right';
}

/**
 * 一等公民地图铭牌(与服务器名、负载同级视觉权重): 琥珀金左竖条 + 微底 + 等宽粗体地图名。
 */
export function renderMapPlate(
    ctx: Canvas2DContext,
    anchorX: number,
    midY: number,
    mapName: string,
    options: MapPlateOptions = {},
): number {
    const h = options.height ?? 26;
    const fontPt = options.fontPt ?? 12;
    const maxW = options.maxW ?? 220;
    const rawDur =
        options.duration && options.duration !== '-' ? options.duration : '';

    const mapFont = buildCanvasFont(fontPt, CANVAS_FONT.weight.bold, 'mono');
    const durFont = buildCanvasFont(9.5, CANVAS_FONT.weight.normal, 'mono');
    const padL = 11;
    const padR = 10;
    const innerW = Math.max(0, maxW - padL - padR);
    const minMapW = 40;

    ctx.save();
    let durText = '';
    let durW = 0;
    if (rawDur) {
        ctx.font = durFont;
        const candidateText = ` · ${rawDur}`;
        const candidateW = ctx.measureText(candidateText).width;
        if (candidateW + minMapW <= innerW) {
            durText = candidateText;
            durW = candidateW;
        }
    }

    const mapMaxW = Math.max(0, innerW - durW);
    ctx.font = mapFont;
    const mapText = mapMaxW > 0 ? truncate(ctx, mapName || '-', mapMaxW) : '';
    const mapW = mapText ? ctx.measureText(mapText).width : 0;
    const totalW = Math.max(0, Math.min(maxW, Math.ceil(padL + mapW + durW + padR)));
    if (totalW <= 0) {
        ctx.restore();
        return 0;
    }

    const drawX = options.align === 'right' ? anchorX - totalW : anchorX;
    const drawY = midY - h / 2;

    chamferRectPath(ctx, drawX, drawY, totalW, h, 4);
    ctx.fillStyle = colorWithAlpha(CANVAS_COLORS.AMBER_500, 0.14);
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = colorWithAlpha(CANVAS_COLORS.AMBER_500, 0.45);
    ctx.stroke();

    // 左侧 3px 琥珀金强调竖条(裁剪至切角, 同时保证极窄 maxW 下文本零溢出)
    chamferRectPath(ctx, drawX, drawY, totalW, h, 4);
    ctx.clip();
    ctx.fillStyle = CANVAS_COLORS.AMBER_500;
    ctx.fillRect(drawX, drawY, 3, h);

    if (mapText) {
        ctx.textAlign = 'left';
        ctx.font = mapFont;
        ctx.fillStyle = CANVAS_COLORS.AMBER_400;
        drawInkCenteredText(ctx, mapText, drawX + padL, midY);
    }

    if (durText) {
        ctx.font = durFont;
        ctx.fillStyle = CANVAS_COLORS.TEXT_MUTED;
        drawInkCenteredText(ctx, durText, drawX + padL + mapW, midY);
    }
    ctx.restore();
    return totalW;
}
