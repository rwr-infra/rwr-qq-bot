import { createCanvas, Canvas2DContext } from '../../../services/canvasBackend';
import { IUserMatchedServerItem, OnlineServerItem } from '../types/types';
import {
    formatMapDuration,
    getCountColor,
    getMapShortName,
} from '../utils/utils';
import { BaseCanvas, CanvasSize } from '../../../services/baseCanvas';
import { buildCanvasFont, CANVAS_FONT } from '../../../services/canvasFonts';
import {
    chamferRectPath,
    colorWithAlpha,
    drawSegments,
    measureSegmentsWidth,
    truncate,
    TextSegment,
} from '../../../services/canvasHelpers';
import {
    CANVAS_CHAMFER,
    CANVAS_COLORS,
    CANVAS_SPACE,
} from '../../../services/canvasTheme';
import {
    CANVAS_MAX_WIDTH,
    CANVAS_RAIL_W,
    TELEMETRY_STRIP_H,
    drawInkCenteredText,
    drawSegmentedLoadBar,
    getSegmentedLoadBarWidth,
    measureMiniTagWidth,
    renderCard,
    renderMapPlate,
    renderMiniTag,
    renderTacticalHeader,
    renderTelemetryRail,
    renderTelemetryStrip,
    TacticalHeaderBadge,
    TelemetryStripCell,
} from '../../../services/canvasLayout';

// ============================================================================
// 布局常量 — Iteration 02 (Concept 07 G&K Cyber Tactical HUD v2)
// ============================================================================
const PAD = CANVAS_SPACE[6]; // 上/右/下外边距 24
const CONTENT_X = CANVAS_RAIL_W + CANVAS_SPACE[5]; // 左侧遥测轨 28 + 20 = 48
const CONTENT_W = CANVAS_MAX_WIDTH - CONTENT_X - PAD; // 808

const HEADER_H = 88;
const HEADER_SECTION_GAP = CANVAS_SPACE[4]; // 16
const STRIP_TO_CARDS_GAP = CANVAS_SPACE[4]; // 16
const SECTION_GAP = CANVAS_SPACE[4]; // 16
const FOOTER_H = 40;

const CARD_GAP = CANVAS_SPACE[3]; // 12
const CARD_PAD_X = CANVAS_SPACE[4]; // 16
const CARD_PAD_TOP = 14;
const CARD_PAD_BOTTOM = 12;
const CARD_ROW1_H = 26;
const CARD_ROW1_TO_CHIPS_GAP = 10;
const CARD_CHIPS_TO_DIVIDER_GAP = 12;
const CARD_DIVIDER_H = 1;
const CARD_DIVIDER_TO_META_GAP = 8;
const CARD_META_H = 18;

const CHIP_H = 28;
const CHIP_PAD_LEFT = 8;
const CHIP_RETICLE_GAP = 5;
const CHIP_PAD_RIGHT = 10;
const CHIP_GAP_X = 8;
const CHIP_GAP_Y = 8;
const CHIP_CUT = 5;
const CHIP_FONT_PT = 11;
const CHIP_RETICLE_GLYPH = '⌖';

const EMPTY_CARD_H = 148;

const RAIL_TOP_LABEL = 'RWR.FIND // #w';
const RAIL_BOTTOM_LABEL = 'TARGET LOCK';
const EYEBROW_TEXT = 'TARGET LOCATOR // PLAYER SEARCH';

const CHIP_RETICLE_FONT = buildCanvasFont(10.5, CANVAS_FONT.weight.bold, 'mono');
const CHIP_TEXT_FONT = buildCanvasFont(CHIP_FONT_PT, CANVAS_FONT.weight.normal, 'mono');
const CHIP_MATCH_FONT = buildCanvasFont(CHIP_FONT_PT, CANVAS_FONT.weight.bold, 'mono');

interface ServerGroup {
    server: OnlineServerItem;
    users: string[];
}

interface HighlightSegment {
    text: string;
    matched: boolean;
    w: number;
}

interface TargetChip {
    segments: HighlightSegment[];
    reticleW: number;
    w: number;
}

interface TargetChipRow {
    chips: TargetChip[];
}

/** 按码点执行 toUpperCase 折叠(与 getUserMatchedList 一致)，并保留回原始 UTF-16 下标映射 */
function foldWithOffsets(text: string): {
    folded: string;
    startOffsets: number[];
    endOffsets: number[];
} {
    let folded = '';
    const startOffsets: number[] = [];
    const endOffsets: number[] = [];

    let origIdx = 0;
    for (const ch of text) {
        const nextIdx = origIdx + ch.length;
        const up = ch.toUpperCase();
        for (let i = 0; i < up.length; i++) {
            startOffsets.push(origIdx);
            endOffsets.push(nextIdx);
        }
        folded += up;
        origIdx = nextIdx;
    }

    return { folded, startOffsets, endOffsets };
}

/** 按 Unicode 码点 toUpperCase 查找全部非重叠命中，返回原始 UTF-16 [start, end) 区间 */
function findFoldedMatches(
    text: string,
    query: string,
): Array<[number, number]> {
    const q = query.trim();
    if (!q || !text) {
        return [];
    }

    const { folded, startOffsets, endOffsets } = foldWithOffsets(text);
    let foldedQuery = '';
    for (const ch of q) {
        foldedQuery += ch.toUpperCase();
    }
    if (!foldedQuery) {
        return [];
    }

    const ranges: Array<[number, number]> = [];
    let cursor = 0;
    while (cursor < folded.length) {
        const idx = folded.indexOf(foldedQuery, cursor);
        if (idx === -1) {
            break;
        }
        const origStart = startOffsets[idx];
        const origEnd = endOffsets[idx + foldedQuery.length - 1];
        ranges.push([origStart, origEnd]);
        cursor = idx + foldedQuery.length;
        while (cursor < folded.length && startOffsets[cursor] < origEnd) {
            cursor++;
        }
    }

    return ranges;
}

/** 按码点截断超宽文本并追加省略号，避免拆开代理对 */
function truncateByCodePoint(
    ctx: Canvas2DContext,
    text: string,
    maxWidth: number,
): string {
    if (ctx.measureText(text).width <= maxWidth) {
        return text;
    }
    const codePoints = Array.from(text);
    while (
        codePoints.length > 1 &&
        ctx.measureText(`${codePoints.join('')}…`).width > maxWidth
    ) {
        codePoints.pop();
    }
    return `${codePoints.join('')}…`;
}

/** 忽略大小写切分玩家名中的全部非重叠命中片段 */
function splitHighlightParts(
    text: string,
    query: string,
): Array<{ text: string; matched: boolean }> {
    const matches = findFoldedMatches(text, query);
    if (matches.length === 0) {
        return [{ text, matched: false }];
    }

    const parts: Array<{ text: string; matched: boolean }> = [];
    let cursor = 0;
    for (const [start, end] of matches) {
        if (start > cursor) {
            parts.push({ text: text.slice(cursor, start), matched: false });
        }
        parts.push({ text: text.slice(start, end), matched: true });
        cursor = end;
    }
    if (cursor < text.length) {
        parts.push({ text: text.slice(cursor), matched: false });
    }
    return parts.length > 0 ? parts : [{ text, matched: false }];
}

/**
 * 玩家位置查询画布 — Iteration 02 Target Locator HUD:
 *   左侧 28px 竖排遥测轨 + 统一眉标页头 + 4 格单行微遥测摘要条 +
 *   按可进优先排序的切角追踪卡片(带查询词高亮的准星目标 chip + 占用条 + 虚线元信息)
 */
export class WhereisCanvas extends BaseCanvas {
    matchList: IUserMatchedServerItem[];
    query: string;
    count: number;
    fileName: string;
    mapStartedAtMap: Map<string, number | null>;

    // render params data
    renderWidth = 0;
    renderHeight = 0;
    totalFooter = '';
    groups: ServerGroup[] = [];

    private nodeCodes: string[] = [];
    private groupChipRows: TargetChipRow[][] = [];

    constructor(
        matchList: IUserMatchedServerItem[],
        query: string,
        count: number,
        fileName: string,
        mapStartedAtMap: Map<string, number | null> = new Map(),
    ) {
        super();
        this.matchList = matchList;
        this.query = query;
        this.count = count;
        this.fileName = fileName;
        this.mapStartedAtMap = mapStartedAtMap;
    }

    private freeSlots(server: OnlineServerItem): number {
        return Math.max(0, server.max_players - server.current_players);
    }

    /** 卡片语义色: 剩>=4绿 / 剩1..3琥珀 / 满员绯红 */
    private cardAccentColor(server: OnlineServerItem): string {
        const free = this.freeSlots(server);
        if (free <= 0) {
            return CANVAS_COLORS.DANGER;
        }
        if (free <= 3) {
            return CANVAS_COLORS.AMBER_500;
        }
        return CANVAS_COLORS.SUCCESS;
    }

    /** 按服务器归并并排序(有空位优先，按空位数降序，保持首次出现顺序兜底) */
    private buildGroups(): ServerGroup[] {
        const map = new Map<string, { group: ServerGroup; order: number }>();
        let nextOrder = 0;

        this.matchList.forEach((m) => {
            const key = `${m.server.address}:${m.server.port}`;
            let entry = map.get(key);
            if (!entry) {
                entry = {
                    group: { server: m.server, users: [] },
                    order: nextOrder++,
                };
                map.set(key, entry);
            }
            entry.group.users.push(m.user);
        });

        const entries = Array.from(map.values());
        entries.sort((a, b) => {
            const freeA = this.freeSlots(a.group.server);
            const freeB = this.freeSlots(b.group.server);
            const hasFreeA = freeA > 0 ? 1 : 0;
            const hasFreeB = freeB > 0 ? 1 : 0;
            if (hasFreeA !== hasFreeB) {
                return hasFreeB - hasFreeA;
            }
            if (freeA !== freeB) {
                return freeB - freeA;
            }
            return a.order - b.order;
        });

        return entries.map((e) => e.group);
    }

    private layoutTargetChips(
        ctx: Canvas2DContext,
        users: string[],
        maxRowW: number,
    ): TargetChipRow[] {
        const rows: TargetChipRow[] = [];
        let currentRow: TargetChip[] = [];
        let currentW = 0;

        ctx.font = CHIP_RETICLE_FONT;
        const reticleW = ctx.measureText(CHIP_RETICLE_GLYPH).width;
        const chromeW =
            CHIP_PAD_LEFT + reticleW + CHIP_RETICLE_GAP + CHIP_PAD_RIGHT;
        const maxTextW = Math.max(40, maxRowW - chromeW);

        users.forEach((rawName) => {
            const measureSegments = (name: string): HighlightSegment[] => {
                const rawParts = splitHighlightParts(name, this.query);
                return rawParts.map((part) => {
                    ctx.font = part.matched ? CHIP_MATCH_FONT : CHIP_TEXT_FONT;
                    return {
                        text: part.text,
                        matched: part.matched,
                        w: ctx.measureText(part.text).width,
                    };
                });
            };

            let segments = measureSegments(rawName);
            let textW = segments.reduce((sum, s) => sum + s.w, 0);

            if (textW > maxTextW) {
                ctx.font = CHIP_MATCH_FONT;
                const matches = findFoldedMatches(rawName, this.query);
                let clipped: string;
                if (matches.length > 0 && matches[0][0] > 0) {
                    // 超长玩家 ID 命中点靠后时，按码点围绕关键词开窗截断，避免拆开代理对或切掉高亮词
                    const [matchOrigStart, matchOrigEnd] = matches[0];
                    const codePoints = Array.from(rawName);
                    let cpStart = 0;
                    let cpEnd = codePoints.length;
                    let offset = 0;
                    let foundStart = false;
                    for (let idx = 0; idx < codePoints.length; idx++) {
                        const nextOffset = offset + codePoints[idx].length;
                        if (!foundStart && nextOffset > matchOrigStart) {
                            cpStart = idx;
                            foundStart = true;
                        }
                        if (nextOffset >= matchOrigEnd) {
                            cpEnd = idx + 1;
                            break;
                        }
                        offset = nextOffset;
                    }

                    let winStart = Math.max(0, cpStart - 6);
                    let winEnd = Math.min(codePoints.length, cpEnd + 10);
                    const buildCandidate = (): string =>
                        `${winStart > 0 ? '…' : ''}${codePoints.slice(winStart, winEnd).join('')}${winEnd < codePoints.length ? '…' : ''}`;

                    let candidate = buildCandidate();
                    while (
                        (winStart < cpStart || winEnd > cpEnd) &&
                        ctx.measureText(candidate).width > maxTextW
                    ) {
                        if (winEnd > cpEnd && winEnd - cpEnd > cpStart - winStart) {
                            winEnd--;
                        } else if (winStart < cpStart) {
                            winStart++;
                        } else if (winEnd > cpEnd) {
                            winEnd--;
                        } else {
                            break;
                        }
                        candidate = buildCandidate();
                    }
                    clipped = candidate;
                } else {
                    clipped = truncateByCodePoint(ctx, rawName, maxTextW);
                }
                segments = measureSegments(clipped);
                textW = segments.reduce((sum, s) => sum + s.w, 0);

                if (textW > maxTextW) {
                    ctx.font = CHIP_MATCH_FONT;
                    clipped = truncateByCodePoint(ctx, clipped, maxTextW);
                    segments = measureSegments(clipped);
                    textW = segments.reduce((sum, s) => sum + s.w, 0);
                }
            }

            const chipW = Math.min(maxRowW, Math.ceil(chromeW + textW));
            const chip: TargetChip = { segments, reticleW, w: chipW };

            const nextW =
                currentRow.length > 0 ? currentW + CHIP_GAP_X + chipW : chipW;
            if (currentRow.length > 0 && nextW > maxRowW) {
                rows.push({ chips: currentRow });
                currentRow = [chip];
                currentW = chipW;
            } else {
                currentRow.push(chip);
                currentW = nextW;
            }
        });

        if (currentRow.length > 0) {
            rows.push({ chips: currentRow });
        }

        return rows;
    }

    private buildHeaderBadge(): TacticalHeaderBadge {
        const valueFont = buildCanvasFont(12, CANVAS_FONT.weight.bold, 'mono');
        if (this.count > 0) {
            return {
                title: 'LOCK STATUS',
                accentColor: CANVAS_COLORS.INFO,
                valueSegments: [
                    {
                        text: `● ${this.count} MATCH`,
                        color: CANVAS_COLORS.INFO,
                        font: valueFont,
                    },
                ],
            };
        }
        return {
            title: 'LOCK STATUS',
            accentColor: CANVAS_COLORS.DANGER,
            valueSegments: [
                {
                    text: '0 MATCH',
                    color: CANVAS_COLORS.DANGER,
                    font: valueFont,
                },
            ],
        };
    }

    private estimateBadgeWidth(
        ctx: Canvas2DContext,
        badge: TacticalHeaderBadge,
    ): number {
        const prevFont = ctx.font;
        const titleFont = buildCanvasFont(8.5, CANVAS_FONT.weight.bold, 'mono');
        ctx.font = titleFont;
        const titleW = ctx.measureText(badge.title).width;
        const valW = measureSegmentsWidth(ctx, badge.valueSegments);
        ctx.font = prevFont;
        return Math.max(124, Math.ceil(Math.max(titleW, valW)) + 28);
    }

    private buildTitleSegments(
        ctx: Canvas2DContext,
        badge: TacticalHeaderBadge,
    ): TextSegment[] {
        const prefixFont = buildCanvasFont(
            CANVAS_FONT.size['2xl'],
            CANVAS_FONT.weight.bold,
            'sans',
        );
        const queryFont = buildCanvasFont(
            CANVAS_FONT.size['2xl'],
            CANVAS_FONT.weight.bold,
            'mono',
        );
        const prefixText = '目标定位：';
        ctx.font = prefixFont;
        const prefixW = ctx.measureText(prefixText).width;
        ctx.font = queryFont;
        const quotesW = ctx.measureText('""').width;
        const badgeW = this.estimateBadgeWidth(ctx, badge);
        const maxQueryW = Math.max(
            60,
            CONTENT_W - badgeW - 24 - prefixW - quotesW,
        );
        ctx.font = queryFont;
        const displayQuery = truncate(ctx, this.query, maxQueryW);

        return [
            { text: prefixText, color: CANVAS_COLORS.TEXT, font: prefixFont },
            {
                text: `"${displayQuery}"`,
                color: CANVAS_COLORS.INFO,
                font: queryFont,
            },
        ];
    }

    private buildSubtitleSegments(): TextSegment[] {
        const labelFont = buildCanvasFont(
            CANVAS_FONT.size.sm,
            CANVAS_FONT.weight.normal,
            'sans',
        );
        const numFont = buildCanvasFont(
            CANVAS_FONT.size.sm,
            CANVAS_FONT.weight.bold,
            'mono',
        );
        const nodeColor =
            this.groups.length > 0
                ? CANVAS_COLORS.SUCCESS
                : CANVAS_COLORS.DANGER;
        const matchColor =
            this.count > 0 ? CANVAS_COLORS.SUCCESS : CANVAS_COLORS.DANGER;

        return [
            { text: '命中 ', color: CANVAS_COLORS.TEXT_MUTED, font: labelFont },
            {
                text: `${this.groups.length}`,
                color: nodeColor,
                font: numFont,
            },
            {
                text: ' 台节点  ·  共 ',
                color: CANVAS_COLORS.TEXT_MUTED,
                font: labelFont,
            },
            { text: `${this.count}`, color: matchColor, font: numFont },
            {
                text: ' 名在线目标  ·  按可进优先排序',
                color: CANVAS_COLORS.TEXT_MUTED,
                font: labelFont,
            },
        ];
    }

    private buildTelemetryCells(): TelemetryStripCell[] {
        let bestValue = '无';
        let bestColor: string = CANVAS_COLORS.TEXT_MUTED;

        if (this.groups.length > 0) {
            const bestFree = this.freeSlots(this.groups[0].server);
            if (bestFree <= 0) {
                bestValue = 'FULL';
                bestColor = CANVAS_COLORS.DANGER;
            } else {
                bestValue = `${this.nodeCodes[0]} (${bestFree}空)`;
                bestColor = CANVAS_COLORS.AMBER_400;
            }
        }

        return [
            {
                label: 'QUERY',
                value: `"${this.query}"`,
                valueColor: CANVAS_COLORS.INFO,
            },
            {
                label: '命中节点',
                value: `${this.groups.length}`,
            },
            {
                label: '匹配玩家',
                value: `${this.count}`,
                valueColor:
                    this.count > 0
                        ? CANVAS_COLORS.SUCCESS
                        : CANVAS_COLORS.DANGER,
            },
            {
                label: '最多空位',
                value: bestValue,
                valueColor: bestColor,
            },
        ];
    }

    private cardHeight(rowCount: number): number {
        const effectiveRows = Math.max(1, rowCount);
        const chipsH =
            effectiveRows * CHIP_H + (effectiveRows - 1) * CHIP_GAP_Y;
        return (
            CARD_PAD_TOP +
            CARD_ROW1_H +
            CARD_ROW1_TO_CHIPS_GAP +
            chipsH +
            CARD_CHIPS_TO_DIVIDER_GAP +
            CARD_DIVIDER_H +
            CARD_DIVIDER_TO_META_GAP +
            CARD_META_H +
            CARD_PAD_BOTTOM
        );
    }

    /** 测量阶段: 分组排序、计算各卡片 chip 换行布局、确定固定宽与精确高度 */
    private prepare(): void {
        this.groups = this.buildGroups();
        this.nodeCodes = this.groups.map(
            (_, idx) => `SRV-${String(idx + 1).padStart(2, '0')}`,
        );

        const tmp = createCanvas(1, 1);
        const ctx = tmp.getContext('2d');
        const chipRowW = CONTENT_W - CARD_PAD_X * 2;
        this.groupChipRows = this.groups.map((g) =>
            this.layoutTargetChips(ctx, g.users, chipRowW),
        );

        this.renderWidth = CANVAS_MAX_WIDTH;
        this.renderHeight = this.computeHeight();
    }

    private computeHeight(): number {
        let h = PAD;
        h += HEADER_H + HEADER_SECTION_GAP;
        h += TELEMETRY_STRIP_H + STRIP_TO_CARDS_GAP;

        if (this.groups.length === 0) {
            h += EMPTY_CARD_H;
        } else {
            this.groupChipRows.forEach((rows, i) => {
                h += this.cardHeight(rows.length);
                if (i < this.groupChipRows.length - 1) {
                    h += CARD_GAP;
                }
            });
        }

        h += SECTION_GAP;
        h += FOOTER_H;
        return Math.ceil(h);
    }

    /** 为卡片绘制被切角裁剪的左侧 4px 语义竖条和右上角 34px 细条 */
    private drawCardAccents(
        ctx: Canvas2DContext,
        x: number,
        y: number,
        w: number,
        h: number,
        color: string,
    ): void {
        ctx.save();
        chamferRectPath(ctx, x, y, w, h, CANVAS_CHAMFER.md);
        ctx.clip();
        ctx.fillStyle = color;
        ctx.fillRect(x, y, 4, h);
        ctx.fillRect(x + w - 34, y, 34, 2);
        ctx.restore();
    }

    private renderEmptyState(ctx: Canvas2DContext, y: number): number {
        const x = CONTENT_X;
        const w = CONTENT_W;
        const h = EMPTY_CARD_H;

        ctx.save();
        chamferRectPath(ctx, x, y, w, h, CANVAS_CHAMFER.md);
        ctx.fillStyle = colorWithAlpha(CANVAS_COLORS.DANGER, 0.08);
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = colorWithAlpha(CANVAS_COLORS.DANGER, 0.42);
        ctx.stroke();

        // 左侧 4px 绯红竖条
        chamferRectPath(ctx, x, y, w, h, CANVAS_CHAMFER.md);
        ctx.clip();
        ctx.fillStyle = CANVAS_COLORS.DANGER;
        ctx.fillRect(x, y, 4, h);
        ctx.restore();

        // 内联虚线雷达准星
        const cx = x + w / 2;
        const cy = y + 48;
        ctx.save();
        ctx.strokeStyle = colorWithAlpha(CANVAS_COLORS.DANGER, 0.65);
        ctx.lineWidth = 1.25;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(cx, cy, 24, 0, Math.PI * 2);
        ctx.stroke();

        ctx.setLineDash([]);
        ctx.strokeStyle = colorWithAlpha(CANVAS_COLORS.DANGER, 0.45);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, 11, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = colorWithAlpha(CANVAS_COLORS.DANGER, 0.55);
        ctx.beginPath();
        ctx.moveTo(cx - 30, cy);
        ctx.lineTo(cx - 6, cy);
        ctx.moveTo(cx + 6, cy);
        ctx.lineTo(cx + 30, cy);
        ctx.moveTo(cx, cy - 30);
        ctx.lineTo(cx, cy - 6);
        ctx.moveTo(cx, cy + 6);
        ctx.lineTo(cx, cy + 30);
        ctx.stroke();

        ctx.fillStyle = CANVAS_COLORS.DANGER;
        ctx.beginPath();
        ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // 标题与副标题
        ctx.save();
        ctx.textAlign = 'center';
        ctx.font = buildCanvasFont(
            CANVAS_FONT.size.base,
            CANVAS_FONT.weight.bold,
            'mono',
        );
        ctx.fillStyle = CANVAS_COLORS.DANGER;
        drawInkCenteredText(
            ctx,
            'TARGET NOT FOUND // 未找到匹配在线玩家',
            cx,
            y + 96,
        );

        ctx.font = buildCanvasFont(
            CANVAS_FONT.size.sm,
            CANVAS_FONT.weight.normal,
            'sans',
        );
        ctx.fillStyle = CANVAS_COLORS.TEXT_MUTED;
        drawInkCenteredText(
            ctx,
            '可尝试缩短关键词（忽略大小写），或使用 #p 查看全服在线名册',
            cx,
            y + 122,
        );
        ctx.restore();

        return y + h + SECTION_GAP;
    }

    private computeSharedBaseline(
        ctx: Canvas2DContext,
        midY: number,
        font: string,
    ): { y: number; useMiddle: boolean } {
        ctx.font = font;
        const m = ctx.measureText('Mg');
        if (
            typeof m.actualBoundingBoxAscent === 'number' &&
            typeof m.actualBoundingBoxDescent === 'number'
        ) {
            return {
                y:
                    midY +
                    (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) /
                        2,
                useMiddle: false,
            };
        }
        return { y: midY, useMiddle: true };
    }

    private renderGroupCards(ctx: Canvas2DContext, y: number): number {
        const cardX = CONTENT_X;
        const cardW = CONTENT_W;
        const innerW = cardW - CARD_PAD_X * 2;
        const loadBarW = getSegmentedLoadBarWidth();
        const nodeFont = buildCanvasFont(9, CANVAS_FONT.weight.bold, 'mono');
        const nameFont = buildCanvasFont(14, CANVAS_FONT.weight.bold, 'sans');
        const metaMonoFont = buildCanvasFont(
            10.5,
            CANVAS_FONT.weight.bold,
            'mono',
        );
        const metaSansFont = buildCanvasFont(
            10.5,
            CANVAS_FONT.weight.normal,
            'sans',
        );

        this.groups.forEach((group, i) => {
            const { server } = group;
            const nodeCode = this.nodeCodes[i];
            const rows = this.groupChipRows[i];
            const cardH = this.cardHeight(rows.length);
            const free = this.freeSlots(server);
            const accent = this.cardAccentColor(server);
            const innerX = cardX + CARD_PAD_X;
            const innerRight = cardX + cardW - CARD_PAD_X;

            // 切角卡片底 + 语义左竖条 + 右上细条
            renderCard(ctx, cardX, y, cardW, cardH);
            this.drawCardAccents(ctx, cardX, y, cardW, cardH, accent);

            // Row 1: 节点编号 + 服务器名 + 可选 mode 标签 | 分段占用条 + 空位标签
            const row1MidY = y + CARD_PAD_TOP + CARD_ROW1_H / 2;
            const slotTagText = free <= 0 ? 'FULL' : `剩 ${free} 空位`;
            const slotTagW = measureMiniTagWidth(ctx, slotTagText, 8.5);

            const ratio =
                server.max_players > 0
                    ? server.current_players / server.max_players
                    : 0;
            const barX = innerRight - slotTagW - 10 - loadBarW;

            // 一等公民地图铭牌(与 #p 完全统一的 3 段式头部: 服务器名 | 地图铭牌 | 负载/空位)
            const shortMapHdr = server.map_id
                ? getMapShortName(server.map_id)
                : '';
            const mapHdrLabel = shortMapHdr || server.map_name || '-';
            const mapRightX = barX - 14;
            const mapKey = `${server.address}:${server.port}`;
            const mapDuration = formatMapDuration(
                this.mapStartedAtMap.get(mapKey) ?? null,
            );
            const mapW = renderMapPlate(ctx, mapRightX, row1MidY, mapHdrLabel, {
                duration: mapDuration,
                maxW: 240,
                height: 26,
                fontPt: 12,
                align: 'right',
            });

            ctx.font = nodeFont;
            const nodeW = ctx.measureText(nodeCode).width;
            const nameX = innerX + nodeW + 8;
            const minNameW = 80;

            const rawModeText = server.mode?.trim()
                ? server.mode.trim().toUpperCase()
                : '';
            const modeMaxSpace =
                mapRightX - mapW - 14 - nameX - minNameW - 8;
            let modeText = '';
            let modeTagW = 0;
            if (rawModeText && modeMaxSpace >= 24) {
                ctx.font = buildCanvasFont(
                    8.5,
                    CANVAS_FONT.weight.bold,
                    'mono',
                );
                const candidateMode = truncate(
                    ctx,
                    rawModeText,
                    modeMaxSpace - 12,
                );
                const candidateTagW = measureMiniTagWidth(
                    ctx,
                    candidateMode,
                    8.5,
                );
                if (candidateTagW <= modeMaxSpace) {
                    modeText = candidateMode;
                    modeTagW = candidateTagW;
                }
            }
            const modeBlockW = modeTagW > 0 ? 8 + modeTagW : 0;

            const nameMaxW = Math.max(
                minNameW,
                mapRightX - mapW - 14 - nameX - modeBlockW,
            );

            ctx.save();
            ctx.textAlign = 'left';
            ctx.font = nodeFont;
            ctx.fillStyle = CANVAS_COLORS.AMBER_400;
            drawInkCenteredText(ctx, nodeCode, innerX, row1MidY);

            ctx.font = nameFont;
            ctx.fillStyle = CANVAS_COLORS.TEXT;
            const displayName = truncate(ctx, server.name, nameMaxW);
            drawInkCenteredText(ctx, displayName, nameX, row1MidY);
            const drawnNameW = ctx.measureText(displayName).width;
            ctx.restore();

            if (modeText) {
                renderMiniTag(
                    ctx,
                    nameX + drawnNameW + 8,
                    row1MidY - 9,
                    modeText,
                    CANVAS_COLORS.AMBER_500,
                    { height: 18, fontPt: 8.5, align: 'left' },
                );
            }

            drawSegmentedLoadBar(ctx, barX, row1MidY - 4.5, ratio, accent);
            renderMiniTag(ctx, innerRight, row1MidY - 9, slotTagText, accent, {
                height: 18,
                fontPt: 8.5,
                align: 'right',
            });

            // Row 2: 命中玩家目标 chip(含大小写不敏感查询词高亮)
            const chipY0 =
                y + CARD_PAD_TOP + CARD_ROW1_H + CARD_ROW1_TO_CHIPS_GAP;
            rows.forEach((row, rowIdx) => {
                const rowY = chipY0 + rowIdx * (CHIP_H + CHIP_GAP_Y);
                const chipMidY = rowY + CHIP_H / 2;
                const baseline = this.computeSharedBaseline(
                    ctx,
                    chipMidY,
                    CHIP_MATCH_FONT,
                );
                let cx = innerX;

                row.chips.forEach((chip) => {
                    ctx.save();
                    chamferRectPath(ctx, cx, rowY, chip.w, CHIP_H, CHIP_CUT);
                    ctx.fillStyle = colorWithAlpha(CANVAS_COLORS.INFO, 0.09);
                    ctx.fill();
                    ctx.lineWidth = 1;
                    ctx.strokeStyle = colorWithAlpha(CANVAS_COLORS.INFO, 0.42);
                    ctx.stroke();
                    ctx.clip();

                    // 左侧准星图标
                    ctx.textAlign = 'left';
                    ctx.font = CHIP_RETICLE_FONT;
                    ctx.fillStyle = CANVAS_COLORS.INFO;
                    drawInkCenteredText(
                        ctx,
                        CHIP_RETICLE_GLYPH,
                        cx + CHIP_PAD_LEFT,
                        chipMidY,
                    );

                    // 玩家名片段(统一基准线绘制，避免高亮片段上下抖动)
                    let tx = cx + CHIP_PAD_LEFT + chip.reticleW + CHIP_RETICLE_GAP;
                    ctx.textBaseline = baseline.useMiddle
                        ? 'middle'
                        : 'alphabetic';
                    chip.segments.forEach((seg) => {
                        ctx.font = seg.matched ? CHIP_MATCH_FONT : CHIP_TEXT_FONT;
                        if (seg.matched) {
                            ctx.fillStyle = colorWithAlpha(
                                CANVAS_COLORS.AMBER_400,
                                0.24,
                            );
                            ctx.fillRect(tx - 1, rowY + 5, seg.w + 2, CHIP_H - 10);
                            ctx.fillStyle = CANVAS_COLORS.AMBER_400;
                        } else {
                            ctx.fillStyle = CANVAS_COLORS.TEXT;
                        }
                        ctx.fillText(seg.text, tx, baseline.y);
                        tx += seg.w;
                    });
                    ctx.restore();

                    cx += chip.w + CHIP_GAP_X;
                });
            });

            // Row 3: 虚线分隔 + 元信息
            const effectiveRows = Math.max(1, rows.length);
            const chipsH =
                effectiveRows * CHIP_H + (effectiveRows - 1) * CHIP_GAP_Y;
            const dividerY = chipY0 + chipsH + CARD_CHIPS_TO_DIVIDER_GAP;
            const metaMidY =
                dividerY +
                CARD_DIVIDER_H +
                CARD_DIVIDER_TO_META_GAP +
                CARD_META_H / 2;

            ctx.save();
            ctx.beginPath();
            ctx.setLineDash([4, 4]);
            ctx.strokeStyle = CANVAS_COLORS.BORDER_WEAK;
            ctx.lineWidth = 1;
            ctx.moveTo(innerX, dividerY + 0.5);
            ctx.lineTo(innerRight, dividerY + 0.5);
            ctx.stroke();
            ctx.restore();

            const leftMetaSegments: TextSegment[] = [
                {
                    text: `匹配 ${group.users.length} 人`,
                    color: CANVAS_COLORS.TEXT_MUTED,
                    font: metaSansFont,
                },
            ];

            const pct =
                server.max_players > 0
                    ? Math.round(
                          (server.current_players / server.max_players) * 100,
                      )
                    : 0;
            const rightMetaSegments: TextSegment[] = [
                {
                    text: `${server.current_players} / ${server.max_players}`,
                    color: getCountColor(
                        server.current_players,
                        server.max_players,
                    ),
                    font: metaMonoFont,
                },
                {
                    text: ` (${pct}%)`,
                    color: CANVAS_COLORS.TEXT_MUTED,
                    font: metaMonoFont,
                },
            ];

            ctx.save();
            ctx.textBaseline = 'middle';
            drawSegments(ctx, innerX, metaMidY, leftMetaSegments, 'left');
            drawSegments(ctx, innerRight, metaMidY, rightMetaSegments, 'right');
            ctx.restore();

            y += cardH;
            if (i < this.groups.length - 1) {
                y += CARD_GAP;
            }
        });

        return y + SECTION_GAP;
    }

    protected override getFooterLeftOffset(): number {
        return CONTENT_X;
    }

    protected measure(): CanvasSize {
        this.prepare();
        return { width: this.renderWidth, height: this.renderHeight };
    }

    protected getFileName(): string {
        return this.fileName;
    }

    protected getBgColor(): string {
        return CANVAS_COLORS.BG;
    }

    protected paint(ctx: Canvas2DContext): number {
        renderTelemetryRail(
            ctx,
            this.renderHeight,
            RAIL_TOP_LABEL,
            RAIL_BOTTOM_LABEL,
        );

        let y = PAD;
        const badge = this.buildHeaderBadge();
        y = renderTacticalHeader(ctx, {
            x: CONTENT_X,
            y,
            w: CONTENT_W,
            eyebrow: EYEBROW_TEXT,
            titleSegments: this.buildTitleSegments(ctx, badge),
            subtitleSegments: this.buildSubtitleSegments(),
            badge,
            height: HEADER_H,
            sectionGap: HEADER_SECTION_GAP,
        });

        y = renderTelemetryStrip(
            ctx,
            CONTENT_X,
            y,
            CONTENT_W,
            this.buildTelemetryCells(),
        );
        y += STRIP_TO_CARDS_GAP;

        y =
            this.groups.length === 0
                ? this.renderEmptyState(ctx, y)
                : this.renderGroupCards(ctx, y);

        return y;
    }
}
