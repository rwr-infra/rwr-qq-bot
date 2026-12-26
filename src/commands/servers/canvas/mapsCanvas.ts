import { createCanvas, Canvas2DContext } from '../../../services/canvasBackend';
import { IMapDataItem, OnlineServerItem } from '../types/types';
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
    roundRectPath,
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
    drawInkCenteredText,
    drawSegmentedLoadBar,
    getSegmentedLoadBarWidth,
    renderCard,
    renderEmptyCard,
    renderMiniTag,
    renderSectionHeader,
    renderTacticalHeader,
    renderTelemetryRail,
    renderTelemetryStrip,
    TELEMETRY_STRIP_H,
} from '../../../services/canvasLayout';

// ============================================================================
// 布局常量 — Iteration 02 Plan A (Dual-zone Sector Matrix)
// ============================================================================
const PAD = CANVAS_SPACE[6]; // 上/右/下外边距 24
const CONTENT_X = CANVAS_RAIL_W + CANVAS_SPACE[5]; // 28 + 20 = 48
const CONTENT_W = CANVAS_MAX_WIDTH - CONTENT_X - PAD; // 880 - 48 - 24 = 808
const CONTENT_RIGHT = CONTENT_X + CONTENT_W; // 856

const TACTICAL_HEADER_H = 88;
const SECTION_GAP = CANVAS_SPACE[4]; // 16
const SECTION_HEADER_H = 36;
const SECTION_HEADER_TO_BODY_GAP = 4;

const CARD_PAD_X = CANVAS_SPACE[4]; // 16

// 热度分布带状条卡片
const HEAT_CARD_PAD_Y = 14;
const HEAT_HEADER_H = 20;
const HEAT_HEADER_TO_BAR_GAP = 8;
const HEAT_BAR_H = 16;
const HEAT_BAR_TO_LEGEND_GAP = 10;
const HEAT_LEGEND_LINE_H = 18;
const HEAT_LEGEND_LINE_GAP = 4;
const HEAT_LEGEND_ITEM_GAP_X = 14;
const HEAT_LEGEND_SWATCH_SIZE = 8;
const HEAT_LEGEND_SWATCH_GAP = 5;
const HEAT_LABEL_MIN_W = 96;

// 运行中战区卡片
const ACTIVE_CARD_GAP = 10;
const ACTIVE_CARD_PAD_Y = 12;
const ACTIVE_HEADER_H = 28;
const ACTIVE_HEADER_TO_ROW_GAP = 8;
const ACTIVE_HEADER_BADGE_GAP = 16;
const ORDER_PILL_H = 20;
const ORDER_PILL_PAD_X = 7;
const ORDER_FONT_PT = 10.5;
const SERVER_ROW_H = 30;
const SERVER_ROW_GAP = 4;

// 服务器子行右侧定宽列(右对齐 -> 所有卡片纵向严格对齐)
const ROW_INNER_PAD_LEFT = 12;
const ROW_INNER_PAD_RIGHT = 10;
const COL_TAG_W = 58;
const COL_DUR_W = 58;
const COL_BOT_W = 58;
const COL_COUNT_W = 58;
const COL_GAP = 10;
const COL_BAR_GAP = 12;
const COL_NAME_TO_BAR_GAP = 14;
const LOAD_BAR_OPTIONS = {
    segments: 10,
    segW: 7,
    segH: 9,
    gap: 2,
    skew: 2.2,
} as const;
const LOAD_BAR_W = getSegmentedLoadBarWidth(LOAD_BAR_OPTIONS);

// 空闲待命地图 3 列 chip 网格
const IDLE_COLS = 3;
const IDLE_CHIP_H = 34;
const IDLE_GAP = CANVAS_SPACE[2]; // 8
const IDLE_CHIP_W = (CONTENT_W - IDLE_GAP * (IDLE_COLS - 1)) / IDLE_COLS; // 264
const IDLE_ORDER_H = 18;
const IDLE_ORDER_PAD_X = 6;

const EMPTY_CARD_H = 88;
const FOOTER_H = 40;

const HEAT_PALETTE: readonly string[] = [
    CANVAS_COLORS.INFO,
    CANVAS_COLORS.AMBER_500,
    CANVAS_COLORS.SUCCESS,
    CANVAS_COLORS.DANGER,
    CANVAS_COLORS.AMBER_400,
];

const EYEBROW_TEXT = 'SECTOR DISTRIBUTION // MAP ROTATION';
const TITLE_TEXT = '战区地图分布';

interface MapEntry {
    map: IMapDataItem;
    order: string; // 已补零的序号文本(如 "01")
    servers: OnlineServerItem[]; // 该地图下的服务器(按玩家数降序), 空数组为空闲地图
    playersTotal: number;
    capacityTotal: number;
}

interface HeatEntry extends MapEntry {
    color: string;
    ratio: number;
}

interface LegendChip {
    text: string;
    color: string;
    muted: boolean;
    width: number;
}

/**
 * 地图分布画布 — Iteration 02 Plan A (Dual-zone Sector Matrix):
 *   左侧 28px 竖排遥测轨 + 统一眉标页头 + 4 格遥测摘要条 +
 *   全服玩家地图热度占比带状条 + 运行中战区装甲板卡片(含对齐子行) +
 *   空闲待命地图 3 列紧凑 chip 网格 + 战术页脚。
 * 画布宽度固定为 CANVAS_MAX_WIDTH (880)。
 */
export class MapsCanvas extends BaseCanvas {
    serverList: OnlineServerItem[];
    mapData: IMapDataItem[];
    fileName: string;
    mapStartedAtMap: Map<string, number | null>;

    // render params data
    renderWidth = 0;
    renderHeight = 0;

    private entries: MapEntry[] = [];
    private activeEntries: MapEntry[] = [];
    private idleEntries: MapEntry[] = [];
    private heatEntries: HeatEntry[] = [];
    private heatLegendLines: LegendChip[][] = [];
    private totalPlayers = 0;
    private totalCap = 0;
    private runningNodeCount = 0;
    private orderPillW = 28;
    private idleOrderW = 26;

    constructor(
        serverList: OnlineServerItem[],
        mapData: IMapDataItem[],
        fileName: string,
        mapStartedAtMap: Map<string, number | null> = new Map(),
    ) {
        super();
        this.serverList = serverList;
        this.mapData = mapData;
        this.fileName = fileName;
        this.mapStartedAtMap = mapStartedAtMap;
    }

    protected override getFooterLeftOffset(): number {
        return CONTENT_X;
    }

    private serverKey(server: OnlineServerItem): string {
        return `${server.address}:${server.port}`;
    }

    /** 按 mapData 原始顺序构造条目, 内部服务器按玩家数降序, 再拆分为运行中/空闲两区 */
    private buildEntries(): void {
        const serversByMap = new Map<string, OnlineServerItem[]>();
        for (const server of this.serverList) {
            const id = getMapShortName(server.map_id);
            const arr = serversByMap.get(id);
            if (arr) {
                arr.push(server);
            } else {
                serversByMap.set(id, [server]);
            }
        }

        const digits = Math.max(2, String(this.mapData.length).length);

        this.entries = this.mapData.map((m, i) => {
            const servers = [...(serversByMap.get(m.id) ?? [])].sort(
                (a, b) => b.current_players - a.current_players,
            );
            return {
                map: m,
                order: String(i + 1).padStart(digits, '0'),
                servers,
                playersTotal: servers.reduce(
                    (acc, s) => acc + s.current_players,
                    0,
                ),
                capacityTotal: servers.reduce(
                    (acc, s) => acc + s.max_players,
                    0,
                ),
            };
        });

        this.activeEntries = this.entries.filter((e) => e.servers.length > 0);
        this.idleEntries = this.entries.filter((e) => e.servers.length === 0);

        this.totalPlayers = this.activeEntries.reduce(
            (acc, e) => acc + e.playersTotal,
            0,
        );
        this.totalCap = this.activeEntries.reduce(
            (acc, e) => acc + e.capacityTotal,
            0,
        );
        this.runningNodeCount = this.activeEntries.reduce(
            (acc, e) => acc + e.servers.length,
            0,
        );

        if (this.totalPlayers > 0) {
            const nonZero = this.activeEntries.filter(
                (e) => e.playersTotal > 0,
            );
            this.heatEntries = nonZero.map((entry, idx) => ({
                ...entry,
                color: HEAT_PALETTE[idx % HEAT_PALETTE.length],
                ratio: entry.playersTotal / this.totalPlayers,
            }));
        } else {
            this.heatEntries = [];
        }
    }

    /** 预计算热度条下方图例折行, 保证 prepare() 与 paint() 高度完全一致 */
    private buildHeatLegendLines(ctx: Canvas2DContext): void {
        this.heatLegendLines = [];
        if (this.heatEntries.length === 0) {
            return;
        }

        const maxLineW = CONTENT_W - CARD_PAD_X * 2;
        const legendFont = buildCanvasFont(
            9,
            CANVAS_FONT.weight.normal,
            'mono',
        );
        ctx.font = legendFont;

        const chips: LegendChip[] = this.heatEntries.map((entry) => {
            const text = `${entry.order} ${getMapShortName(entry.map.id)} (${entry.servers.length}服 · ${entry.playersTotal}/${entry.capacityTotal})`;
            const textW = Math.ceil(ctx.measureText(text).width);
            return {
                text,
                color: entry.color,
                muted: false,
                width: HEAT_LEGEND_SWATCH_SIZE + HEAT_LEGEND_SWATCH_GAP + textW,
            };
        });

        if (this.idleEntries.length > 0) {
            const idleText = `其余 ${this.idleEntries.length} 张空闲待命`;
            const textW = Math.ceil(ctx.measureText(idleText).width);
            chips.push({
                text: idleText,
                color: CANVAS_COLORS.WARM_500,
                muted: true,
                width: HEAT_LEGEND_SWATCH_SIZE + HEAT_LEGEND_SWATCH_GAP + textW,
            });
        }

        let currentLine: LegendChip[] = [];
        let currentW = 0;
        for (const chip of chips) {
            const nextW =
                currentLine.length === 0
                    ? chip.width
                    : currentW + HEAT_LEGEND_ITEM_GAP_X + chip.width;
            if (currentLine.length > 0 && nextW > maxLineW) {
                this.heatLegendLines.push(currentLine);
                currentLine = [chip];
                currentW = chip.width;
            } else {
                currentLine.push(chip);
                currentW = nextW;
            }
        }
        if (currentLine.length > 0) {
            this.heatLegendLines.push(currentLine);
        }
    }

    private heatCardHeight(): number {
        const lineCount = this.heatLegendLines.length;
        const legendH =
            lineCount > 0
                ? HEAT_BAR_TO_LEGEND_GAP +
                  lineCount * HEAT_LEGEND_LINE_H +
                  Math.max(0, lineCount - 1) * HEAT_LEGEND_LINE_GAP
                : 0;
        return (
            HEAT_CARD_PAD_Y +
            HEAT_HEADER_H +
            HEAT_HEADER_TO_BAR_GAP +
            HEAT_BAR_H +
            legendH +
            HEAT_CARD_PAD_Y
        );
    }

    private activeCardHeight(entry: MapEntry): number {
        const rowCount = entry.servers.length;
        const rowsH =
            rowCount > 0
                ? ACTIVE_HEADER_TO_ROW_GAP +
                  rowCount * SERVER_ROW_H +
                  Math.max(0, rowCount - 1) * SERVER_ROW_GAP
                : 0;
        return ACTIVE_CARD_PAD_Y + ACTIVE_HEADER_H + rowsH + ACTIVE_CARD_PAD_Y;
    }

    private idleGridHeight(): number {
        if (this.idleEntries.length === 0) {
            return 0;
        }
        const rows = Math.ceil(this.idleEntries.length / IDLE_COLS);
        return rows * IDLE_CHIP_H + Math.max(0, rows - 1) * IDLE_GAP;
    }

    private prepare(): void {
        this.buildEntries();

        const tmp = createCanvas(1, 1);
        const ctx = tmp.getContext('2d');

        // 活跃序号徽章宽
        ctx.font = buildCanvasFont(
            ORDER_FONT_PT,
            CANVAS_FONT.weight.bold,
            'mono',
        );
        this.orderPillW = Math.max(
            28,
            this.activeEntries.reduce(
                (maxW, e) =>
                    Math.max(
                        maxW,
                        Math.ceil(ctx.measureText(e.order).width) +
                            ORDER_PILL_PAD_X * 2,
                    ),
                0,
            ),
        );

        // 空闲序号标签宽
        ctx.font = buildCanvasFont(9, CANVAS_FONT.weight.bold, 'mono');
        this.idleOrderW = Math.max(
            26,
            this.idleEntries.reduce(
                (maxW, e) =>
                    Math.max(
                        maxW,
                        Math.ceil(ctx.measureText(e.order).width) +
                            IDLE_ORDER_PAD_X * 2,
                    ),
                0,
            ),
        );

        this.buildHeatLegendLines(ctx);

        this.renderWidth = CANVAS_MAX_WIDTH;
        this.renderHeight = this.computeHeight();
    }

    private computeHeight(): number {
        let y = PAD;
        y += TACTICAL_HEADER_H + SECTION_GAP;
        y += TELEMETRY_STRIP_H + SECTION_GAP;

        if (this.entries.length === 0) {
            y += EMPTY_CARD_H + SECTION_GAP;
        } else {
            if (this.totalPlayers > 0 && this.heatEntries.length > 0) {
                y += this.heatCardHeight() + SECTION_GAP;
            }
            if (this.activeEntries.length > 0) {
                y += SECTION_HEADER_H + SECTION_HEADER_TO_BODY_GAP;
                this.activeEntries.forEach((entry, idx) => {
                    y += this.activeCardHeight(entry);
                    if (idx < this.activeEntries.length - 1) {
                        y += ACTIVE_CARD_GAP;
                    }
                });
                y += SECTION_GAP;
            }
            if (this.idleEntries.length > 0) {
                y += SECTION_HEADER_H + SECTION_HEADER_TO_BODY_GAP;
                y += this.idleGridHeight();
                y += SECTION_GAP;
            }
        }

        return Math.ceil(y + FOOTER_H);
    }

    private renderHeader(ctx: Canvas2DContext, y: number): number {
        const subSans = buildCanvasFont(
            CANVAS_FONT.size.sm,
            CANVAS_FONT.weight.normal,
            'sans',
        );
        const subMono = buildCanvasFont(
            CANVAS_FONT.size.sm,
            CANVAS_FONT.weight.bold,
            'mono',
        );
        const subtitleSegments: TextSegment[] = [
            { text: '共 ', color: CANVAS_COLORS.TEXT_MUTED, font: subSans },
            {
                text: `${this.mapData.length}`,
                color: CANVAS_COLORS.TEXT,
                font: subMono,
            },
            {
                text: ' 张地图  ·  ',
                color: CANVAS_COLORS.TEXT_MUTED,
                font: subSans,
            },
            {
                text: `${this.activeEntries.length}`,
                color: CANVAS_COLORS.SUCCESS,
                font: subMono,
            },
            {
                text: ' 张运行中  ·  ',
                color: CANVAS_COLORS.TEXT_MUTED,
                font: subSans,
            },
            {
                text: `${this.serverList.length}`,
                color: CANVAS_COLORS.AMBER_500,
                font: subMono,
            },
            {
                text: ' 台关联节点',
                color: CANVAS_COLORS.TEXT_MUTED,
                font: subSans,
            },
        ];

        return renderTacticalHeader(ctx, {
            x: CONTENT_X,
            y,
            w: CONTENT_W,
            eyebrow: EYEBROW_TEXT,
            titleSegments: [
                {
                    text: TITLE_TEXT,
                    color: CANVAS_COLORS.TEXT,
                    font: buildCanvasFont(
                        CANVAS_FONT.size['2xl'],
                        CANVAS_FONT.weight.bold,
                        'sans',
                    ),
                },
            ],
            subtitleSegments,
            badge: {
                title: 'ACTIVE SECTORS',
                valueSegments: [
                    {
                        text: `${this.activeEntries.length} / ${this.mapData.length} RUN`,
                        color: CANVAS_COLORS.AMBER_500,
                        font: buildCanvasFont(
                            CANVAS_FONT.size.sm,
                            CANVAS_FONT.weight.bold,
                            'mono',
                        ),
                    },
                ],
                accentColor: CANVAS_COLORS.AMBER_500,
            },
            height: TACTICAL_HEADER_H,
            sectionGap: SECTION_GAP,
        });
    }

    private renderHeatStrip(ctx: Canvas2DContext, y: number): number {
        if (this.totalPlayers <= 0 || this.heatEntries.length === 0) {
            return y;
        }

        const cardH = this.heatCardHeight();
        renderCard(ctx, CONTENT_X, y, CONTENT_W, cardH, {
            radius: CANVAS_CHAMFER.md,
        });

        const innerX = CONTENT_X + CARD_PAD_X;
        const innerW = CONTENT_W - CARD_PAD_X * 2;

        // 卡片标题行
        const headerMidY = y + HEAT_CARD_PAD_Y + HEAT_HEADER_H / 2;
        ctx.textAlign = 'left';
        ctx.font = buildCanvasFont(
            CANVAS_FONT.size.sm,
            CANVAS_FONT.weight.bold,
            'sans',
        );
        ctx.fillStyle = CANVAS_COLORS.TEXT;
        drawInkCenteredText(ctx, '全服玩家地图热度占比', innerX, headerMidY);

        ctx.textAlign = 'right';
        ctx.font = buildCanvasFont(9, CANVAS_FONT.weight.bold, 'mono');
        ctx.fillStyle = CANVAS_COLORS.TEXT_MUTED;
        drawInkCenteredText(
            ctx,
            `TOTAL ${this.totalPlayers} PLAYERS`,
            innerX + innerW,
            headerMidY,
        );
        ctx.textAlign = 'left';

        // 16px 堆叠热度条(微切角裁剪 + 1px 段间分隔)
        const barY = y + HEAT_CARD_PAD_Y + HEAT_HEADER_H + HEAT_HEADER_TO_BAR_GAP;
        ctx.save();
        chamferRectPath(ctx, innerX, barY, innerW, HEAT_BAR_H, 4);
        ctx.fillStyle = CANVAS_COLORS.BG_OVERLAY_WEAK;
        ctx.fill();
        ctx.clip();

        let cursorX = innerX;
        this.heatEntries.forEach((entry, idx) => {
            const isLast = idx === this.heatEntries.length - 1;
            const segW = isLast
                ? innerX + innerW - cursorX
                : Math.max(0, innerW * entry.ratio);

            if (segW > 0) {
                ctx.fillStyle = entry.color;
                ctx.fillRect(cursorX, barY, segW, HEAT_BAR_H);

                if (idx > 0) {
                    ctx.fillStyle = CANVAS_COLORS.BG;
                    ctx.fillRect(cursorX, barY, 1, HEAT_BAR_H);
                }

                if (segW >= HEAT_LABEL_MIN_W) {
                    const pct = Math.round(entry.ratio * 100);
                    const label = `${entry.order} · ${entry.playersTotal}人 (${pct}%)`;
                    ctx.font = buildCanvasFont(
                        9,
                        CANVAS_FONT.weight.bold,
                        'mono',
                    );
                    ctx.fillStyle = CANVAS_COLORS.BG;
                    ctx.textAlign = 'center';
                    drawInkCenteredText(
                        ctx,
                        truncate(ctx, label, segW - 8),
                        cursorX + segW / 2,
                        barY + HEAT_BAR_H / 2,
                    );
                    ctx.textAlign = 'left';
                }
                cursorX += segW;
            }
        });
        ctx.restore();

        // 折行图例 chip
        const legendFont = buildCanvasFont(
            9,
            CANVAS_FONT.weight.normal,
            'mono',
        );
        let lineY = barY + HEAT_BAR_H + HEAT_BAR_TO_LEGEND_GAP;
        ctx.font = legendFont;
        ctx.textAlign = 'left';
        for (const line of this.heatLegendLines) {
            let chipX = innerX;
            const midY = lineY + HEAT_LEGEND_LINE_H / 2;
            for (const chip of line) {
                ctx.fillStyle = chip.muted
                    ? colorWithAlpha(chip.color, 0.5)
                    : chip.color;
                ctx.fillRect(
                    chipX,
                    midY - HEAT_LEGEND_SWATCH_SIZE / 2,
                    HEAT_LEGEND_SWATCH_SIZE,
                    HEAT_LEGEND_SWATCH_SIZE,
                );
                ctx.fillStyle = chip.muted
                    ? CANVAS_COLORS.MUTED_DIMMER
                    : CANVAS_COLORS.TEXT_MUTED;
                drawInkCenteredText(
                    ctx,
                    chip.text,
                    chipX + HEAT_LEGEND_SWATCH_SIZE + HEAT_LEGEND_SWATCH_GAP,
                    midY,
                );
                chipX += chip.width + HEAT_LEGEND_ITEM_GAP_X;
            }
            lineY += HEAT_LEGEND_LINE_H + HEAT_LEGEND_LINE_GAP;
        }

        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        return y + cardH + SECTION_GAP;
    }

    private renderActiveSection(ctx: Canvas2DContext, y: number): number {
        if (this.activeEntries.length === 0) {
            return y;
        }

        y = renderSectionHeader(
            ctx,
            y,
            '运行中战区',
            `${this.activeEntries.length} SECTORS · ${this.runningNodeCount} NODES`,
            {
                x: CONTENT_X,
                rightX: CONTENT_RIGHT,
                height: SECTION_HEADER_H,
            },
        );
        y += SECTION_HEADER_TO_BODY_GAP;

        const innerW = CONTENT_W - CARD_PAD_X * 2;
        const innerLeft = CONTENT_X + CARD_PAD_X;
        const innerRight = CONTENT_X + CONTENT_W - CARD_PAD_X;

        const labelFont = buildCanvasFont(
            CANVAS_FONT.size.xs,
            CANVAS_FONT.weight.normal,
            'sans',
        );
        const valueFont = buildCanvasFont(
            CANVAS_FONT.size.sm,
            CANVAS_FONT.weight.bold,
            'mono',
        );
        const mapIdFont = buildCanvasFont(
            13.5,
            CANVAS_FONT.weight.bold,
            'mono',
        );
        const mapNameFont = buildCanvasFont(
            12,
            CANVAS_FONT.weight.normal,
            'sans',
        );

        this.activeEntries.forEach((entry, idx) => {
            const cardH = this.activeCardHeight(entry);
            const mapLoadColor = getCountColor(
                entry.playersTotal,
                entry.capacityTotal,
            );
            const mapRatio =
                entry.capacityTotal > 0
                    ? entry.playersTotal / entry.capacityTotal
                    : 0;

            renderCard(ctx, CONTENT_X, y, CONTENT_W, cardH, {
                radius: CANVAS_CHAMFER.md,
            });

            // 左侧 4px 语义竖条(随切角卡片裁剪)
            ctx.save();
            chamferRectPath(
                ctx,
                CONTENT_X,
                y,
                CONTENT_W,
                cardH,
                CANVAS_CHAMFER.md,
            );
            ctx.clip();
            ctx.fillStyle = mapLoadColor;
            ctx.fillRect(CONTENT_X, y, 4, cardH);
            ctx.restore();

            // 卡片头部
            const headerMidY = y + ACTIVE_CARD_PAD_Y + ACTIVE_HEADER_H / 2;

            // 补零琥珀序号 pill
            ctx.fillStyle = CANVAS_COLORS.AMBER_500;
            roundRectPath(
                ctx,
                innerLeft,
                headerMidY - ORDER_PILL_H / 2,
                this.orderPillW,
                ORDER_PILL_H,
                4,
            );
            ctx.fill();

            ctx.font = buildCanvasFont(
                ORDER_FONT_PT,
                CANVAS_FONT.weight.bold,
                'mono',
            );
            ctx.fillStyle = CANVAS_COLORS.BG;
            ctx.textAlign = 'center';
            drawInkCenteredText(
                ctx,
                entry.order,
                innerLeft + this.orderPillW / 2,
                headerMidY,
            );

            // 右侧汇总分段 + 10 格占用条
            const barX = innerRight - LOAD_BAR_W;
            drawSegmentedLoadBar(
                ctx,
                barX,
                headerMidY - LOAD_BAR_OPTIONS.segH / 2,
                mapRatio,
                mapLoadColor,
                LOAD_BAR_OPTIONS,
            );

            const summarySegments: TextSegment[] = [
                {
                    text: `${entry.servers.length}`,
                    color: CANVAS_COLORS.TEXT,
                    font: valueFont,
                },
                {
                    text: ' 服  ·  ',
                    color: CANVAS_COLORS.TEXT_MUTED,
                    font: labelFont,
                },
                {
                    text: `${entry.playersTotal}/${entry.capacityTotal}`,
                    color: mapLoadColor,
                    font: valueFont,
                },
                {
                    text: ' 人',
                    color: CANVAS_COLORS.TEXT_MUTED,
                    font: labelFont,
                },
            ];
            const summaryW = measureSegmentsWidth(ctx, summarySegments);
            const summaryRightX = barX - COL_BAR_GAP;
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'right';
            drawSegments(ctx, summaryRightX, headerMidY, summarySegments, 'right');

            // 左侧 map.id + map.name(按剩余可用宽度安全截断, 绝不与右侧碰撞)
            const idX = innerLeft + this.orderPillW + 10;
            const maxLeftW = Math.max(
                60,
                summaryRightX - summaryW - ACTIVE_HEADER_BADGE_GAP - idX,
            );
            ctx.textAlign = 'left';
            ctx.font = mapIdFont;
            ctx.fillStyle = CANVAS_COLORS.TEXT;
            const renderedId = truncate(ctx, entry.map.id, maxLeftW);
            drawInkCenteredText(ctx, renderedId, idX, headerMidY);
            const idW = ctx.measureText(renderedId).width;

            const nameX = idX + idW + 10;
            const nameMaxW = idX + maxLeftW - nameX;
            if (nameMaxW >= 28 && entry.map.name) {
                ctx.font = mapNameFont;
                ctx.fillStyle = CANVAS_COLORS.TEXT_MUTED;
                drawInkCenteredText(
                    ctx,
                    truncate(ctx, entry.map.name, nameMaxW),
                    nameX,
                    headerMidY,
                );
            }

            // 服务器子行(暗色嵌套条 + 2px 左语义条 + 严格列对齐)
            let rowY =
                y +
                ACTIVE_CARD_PAD_Y +
                ACTIVE_HEADER_H +
                ACTIVE_HEADER_TO_ROW_GAP;
            for (const server of entry.servers) {
                this.renderServerSubRow(ctx, innerLeft, rowY, innerW, server);
                rowY += SERVER_ROW_H + SERVER_ROW_GAP;
            }

            y += cardH;
            if (idx < this.activeEntries.length - 1) {
                y += ACTIVE_CARD_GAP;
            }
        });

        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        return y + SECTION_GAP;
    }

    private renderServerSubRow(
        ctx: Canvas2DContext,
        x: number,
        y: number,
        w: number,
        server: OnlineServerItem,
    ): void {
        const serverColor = getCountColor(
            server.current_players,
            server.max_players,
        );
        const ratio =
            server.max_players > 0
                ? server.current_players / server.max_players
                : 0;
        const rowMidY = y + SERVER_ROW_H / 2;

        // 暗色嵌套条底 + 左侧 2px 语义条
        ctx.fillStyle = CANVAS_COLORS.BG_OVERLAY_WEAK;
        ctx.fillRect(x, y, w, SERVER_ROW_H);
        ctx.fillStyle = serverColor;
        ctx.fillRect(x, y, 2, SERVER_ROW_H);

        // 右起定宽列布局
        const tagRightX = x + w - ROW_INNER_PAD_RIGHT;
        const durRightX = tagRightX - COL_TAG_W - COL_GAP;
        const botRightX = durRightX - COL_DUR_W - COL_GAP;
        const countRightX = botRightX - COL_BOT_W - COL_GAP;
        const barX = countRightX - COL_COUNT_W - COL_BAR_GAP - LOAD_BAR_W;
        const nameX = x + ROW_INNER_PAD_LEFT;
        const nameMaxW = Math.max(60, barX - COL_NAME_TO_BAR_GAP - nameX);

        // 服务器名
        ctx.textAlign = 'left';
        ctx.font = buildCanvasFont(
            11.5,
            CANVAS_FONT.weight.bold,
            'sans',
        );
        ctx.fillStyle = CANVAS_COLORS.TEXT;
        drawInkCenteredText(
            ctx,
            truncate(ctx, server.name, nameMaxW),
            nameX,
            rowMidY,
        );

        // 10 格占用条
        drawSegmentedLoadBar(
            ctx,
            barX,
            rowMidY - LOAD_BAR_OPTIONS.segH / 2,
            ratio,
            serverColor,
            LOAD_BAR_OPTIONS,
        );

        // 人数比
        ctx.textAlign = 'right';
        ctx.font = buildCanvasFont(11, CANVAS_FONT.weight.bold, 'mono');
        ctx.fillStyle = serverColor;
        drawInkCenteredText(
            ctx,
            `${server.current_players}/${server.max_players}`,
            countRightX,
            rowMidY,
        );

        // BOT 数量(战术青)
        ctx.font = buildCanvasFont(9.5, CANVAS_FONT.weight.bold, 'mono');
        ctx.fillStyle = CANVAS_COLORS.INFO;
        drawInkCenteredText(ctx, `BOT ${server.bots ?? 0}`, botRightX, rowMidY);

        // 地图运行时长
        const duration = formatMapDuration(
            this.mapStartedAtMap.get(this.serverKey(server)) ?? null,
        );
        ctx.font = buildCanvasFont(9.5, CANVAS_FONT.weight.normal, 'mono');
        ctx.fillStyle = CANVAS_COLORS.TEXT_MUTED;
        drawInkCenteredText(ctx, duration, durRightX, rowMidY);

        // 右侧状态微标签
        const free = server.max_players - server.current_players;
        let tagText: string;
        let tagColor: string;
        if (server.current_players >= server.max_players) {
            tagText = 'FULL';
            tagColor = CANVAS_COLORS.DANGER;
        } else if (free <= 3) {
            tagText = `剩${free}`;
            tagColor = CANVAS_COLORS.AMBER_500;
        } else {
            tagText = `剩${free}`;
            tagColor = CANVAS_COLORS.SUCCESS;
        }
        renderMiniTag(ctx, tagRightX, rowMidY - 9, tagText, tagColor, {
            height: 18,
            fontPt: 8.5,
            align: 'right',
        });
    }

    private renderIdleSection(ctx: Canvas2DContext, y: number): number {
        if (this.idleEntries.length === 0) {
            return y;
        }

        y = renderSectionHeader(
            ctx,
            y,
            '空闲待命地图',
            `${this.idleEntries.length} STANDBY · COMPACTED`,
            {
                x: CONTENT_X,
                rightX: CONTENT_RIGHT,
                height: SECTION_HEADER_H,
            },
        );
        y += SECTION_HEADER_TO_BODY_GAP;

        const gridStartY = y;
        this.idleEntries.forEach((entry, idx) => {
            const col = idx % IDLE_COLS;
            const row = Math.floor(idx / IDLE_COLS);
            const cx = CONTENT_X + col * (IDLE_CHIP_W + IDLE_GAP);
            const cy = gridStartY + row * (IDLE_CHIP_H + IDLE_GAP);
            const midY = cy + IDLE_CHIP_H / 2;

            chamferRectPath(
                ctx,
                cx,
                cy,
                IDLE_CHIP_W,
                IDLE_CHIP_H,
                CANVAS_CHAMFER.sm,
            );
            ctx.fillStyle = CANVAS_COLORS.BG_OVERLAY_WEAK;
            ctx.fill();
            ctx.lineWidth = 1;
            ctx.strokeStyle = CANVAS_COLORS.BORDER_WEAK;
            ctx.stroke();

            // 弱化序号标签
            const tagX = cx + 8;
            ctx.fillStyle = colorWithAlpha(CANVAS_COLORS.WARM_500, 0.25);
            ctx.fillRect(
                tagX,
                midY - IDLE_ORDER_H / 2,
                this.idleOrderW,
                IDLE_ORDER_H,
            );
            ctx.font = buildCanvasFont(9, CANVAS_FONT.weight.bold, 'mono');
            ctx.fillStyle = CANVAS_COLORS.TEXT_MUTED;
            ctx.textAlign = 'center';
            drawInkCenteredText(
                ctx,
                entry.order,
                tagX + this.idleOrderW / 2,
                midY,
            );

            // 右侧 IDLE 标记
            const idleLabelX = cx + IDLE_CHIP_W - 10;
            ctx.font = buildCanvasFont(8.5, CANVAS_FONT.weight.bold, 'mono');
            ctx.fillStyle = CANVAS_COLORS.MUTED_DIMMER;
            ctx.textAlign = 'right';
            drawInkCenteredText(ctx, 'IDLE', idleLabelX, midY);
            const idleLabelW = ctx.measureText('IDLE').width;

            // 中间地图 ID(截断)
            const idX = tagX + this.idleOrderW + 8;
            const idMaxW = Math.max(24, idleLabelX - idleLabelW - 8 - idX);
            ctx.font = buildCanvasFont(10.5, CANVAS_FONT.weight.normal, 'mono');
            ctx.fillStyle = CANVAS_COLORS.TEXT_MUTED;
            ctx.textAlign = 'left';
            drawInkCenteredText(
                ctx,
                truncate(ctx, entry.map.id, idMaxW),
                idX,
                midY,
            );
        });

        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        return gridStartY + this.idleGridHeight() + SECTION_GAP;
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

    protected paint(ctx: Canvas2DContext, size: CanvasSize): number {
        renderTelemetryRail(ctx, size.height, 'RWR.MAPS // #m', 'SECTOR MATRIX');

        let y = PAD;
        y = this.renderHeader(ctx, y);

        const occupancyPct =
            this.totalCap > 0
                ? Math.round((this.totalPlayers * 100) / this.totalCap)
                : 0;
        y = renderTelemetryStrip(ctx, CONTENT_X, y, CONTENT_W, [
            { label: '总地图', value: `${this.mapData.length}` },
            {
                label: '运行中',
                value: `${this.activeEntries.length}`,
                valueColor: CANVAS_COLORS.SUCCESS,
            },
            {
                label: '总玩家',
                value: `${this.totalPlayers} / ${this.totalCap}`,
                valueColor: CANVAS_COLORS.AMBER_500,
            },
            {
                label: '全服占用',
                value: `${occupancyPct}%`,
                valueColor: CANVAS_COLORS.INFO,
            },
        ]);
        y += SECTION_GAP;

        if (this.entries.length === 0) {
            renderEmptyCard(
                ctx,
                CONTENT_X,
                y,
                CONTENT_W,
                EMPTY_CARD_H,
                '暂无地图数据',
            );
            y += EMPTY_CARD_H + SECTION_GAP;
            return y;
        }

        y = this.renderHeatStrip(ctx, y);
        y = this.renderActiveSection(ctx, y);
        y = this.renderIdleSection(ctx, y);
        return y;
    }
}
