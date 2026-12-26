import { Canvas2DContext } from '../../../services/canvasBackend';
import { BaseCanvas, CanvasSize } from '../../../services/baseCanvas';
import { buildCanvasFont, CANVAS_FONT } from '../../../services/canvasFonts';
import {
    CANVAS_CHAMFER,
    CANVAS_COLORS,
    CANVAS_SPACE,
} from '../../../services/canvasTheme';
import {
    chamferRectPath,
    colorWithAlpha,
    drawDetailed24hChart,
    drawFitText,
    drawSegments,
    drawSegmentsAlphabeticCentered,
    measureSegmentsWidth,
    truncate,
    TextSegment,
} from '../../../services/canvasHelpers';
import {
    CANVAS_MAX_WIDTH,
    CANVAS_RAIL_W,
    renderCard,
    renderKpiCard,
    renderSectionHeader,
    renderTelemetryRail,
} from '../../../services/canvasLayout';
import {
    HistoricalServerItem,
    IServerOverviewStats,
    ITrendSummary,
} from '../types/types';
import {
    formatMapDuration,
    getCountColor,
    getServerInfoDisplaySectionText,
} from '../utils/utils';

// ============================================================================
// 布局常量 — 方案 07 (G&K Cyber Tactical)
// ============================================================================
const WIDTH = CANVAS_MAX_WIDTH;
const PAD = CANVAS_SPACE[6];
const CONTENT_X = CANVAS_RAIL_W + CANVAS_SPACE[5];
const CONTENT_RIGHT = WIDTH - PAD;
const CONTENT_W = CONTENT_RIGHT - CONTENT_X;

const TITLE_H = 68;

const KPI_GAP = CANVAS_SPACE[3];
const KPI_COUNT = 4;
const KPI_CARD_W = (CONTENT_W - KPI_GAP * (KPI_COUNT - 1)) / KPI_COUNT;
const KPI_CARD_H = 96;

const TREND_HEADER_H = 36;
const TREND_CHART_H = 156;
const TREND_PAD_B = 12;
const TREND_CARD_H = TREND_HEADER_H + TREND_CHART_H + TREND_PAD_B;

const SECTION_HEADER_H = 38;
const DETAIL_COL_HEADER_H = 26;
const DETAIL_ROW_H = 40;
const DETAIL_ROW_GAP = 6;
const OFFLINE_ROW_H = 30;
const OFFLINE_PAD_Y = 6;
const SECTION_GAP = CANVAS_SPACE[4];

const FOOTER_H = 40;

const TITLE_TEXT = '服务器状态总览';
const EYEBROW_TEXT = 'TACTICAL SERVER OVERVIEW // LIVE';

/**
 * 服务器状态总览画布 — 方案 07 格里芬次世代战术 HUD (固定 880 宽):
 *   左侧 28px 竖排遥测轨 + 切角装甲板卡片布局
 *   段一 概览: 战术眉标/状态徽章标题 + 4 张切角 KPI 卡 + 详细 24h 峰谷趋势图
 *   段二 服务器详情: 独立切角装甲板行(语义色竖条 + 占用条 + 延迟/时长)
 *   段三 近期离线: 绯红左色条警示横幅
 */
export class ServerOverviewCanvas extends BaseCanvas {
    stats: IServerOverviewStats;
    trend: ITrendSummary;
    mapStartedAtMap: Map<string, number | null>;
    latencyMap: Map<string, number | null>;
    historicalServers: HistoricalServerItem[];
    fileName: string;

    renderHeight = 0;

    constructor(
        stats: IServerOverviewStats,
        trend: ITrendSummary,
        fileName: string,
        mapStartedAtMap: Map<string, number | null> = new Map(),
        latencyMap: Map<string, number | null> = new Map(),
        historicalServers: HistoricalServerItem[] = [],
    ) {
        super();
        this.stats = stats;
        this.trend = trend;
        this.fileName = fileName;
        this.mapStartedAtMap = mapStartedAtMap;
        this.latencyMap = latencyMap;
        this.historicalServers = historicalServers;
    }

    /** 延迟着色: 低绿 / 中琥珀 / 高红 / 无数据灰(语义色) */
    private latencyColor(ms: number | null | undefined): string {
        if (ms === null || ms === undefined) {
            return CANVAS_COLORS.TEXT_MUTED;
        }
        if (ms < 80) {
            return CANVAS_COLORS.SUCCESS;
        }
        if (ms < 180) {
            return CANVAS_COLORS.WARNING;
        }
        return CANVAS_COLORS.DANGER;
    }

    /** 行语义色: 满员琥珀金 / 空闲钛灰 / 活跃翡翠绿 */
    private serverAccentColor(players: number, maxPlayers: number): string {
        if (maxPlayers > 0 && players >= maxPlayers) {
            return CANVAS_COLORS.AMBER_500;
        }
        if (players === 0) {
            return CANVAS_COLORS.WARM_500;
        }
        return CANVAS_COLORS.SUCCESS;
    }

    private hasTrendStrip(): boolean {
        return (
            this.trend.series24h.length > 0 ||
            this.trend.peak24h !== null ||
            this.trend.peak7d !== null
        );
    }

    /** 在切角路径内裁剪绘制左侧语义竖条, 确保与 45° 切角边缘严格贴合 */
    private drawLeftAccentBar(
        ctx: Canvas2DContext,
        x: number,
        y: number,
        w: number,
        h: number,
        cut: number,
        color: string,
        barWidth = 3,
    ): void {
        ctx.save();
        chamferRectPath(ctx, x, y, w, h, cut);
        ctx.clip();
        ctx.fillStyle = color;
        ctx.fillRect(x, y, barWidth, h);
        ctx.restore();
    }

    /** 绘制右对齐小型切角状态/指标徽章, 返回徽章左边界 x */
    private drawChamferBadge(
        ctx: Canvas2DContext,
        rightX: number,
        centerY: number,
        segments: TextSegment[],
        accent: string,
        options: { height?: number; padX?: number; cut?: number; dot?: boolean } = {},
    ): number {
        const h = options.height ?? 22;
        const padX = options.padX ?? 10;
        const cut = options.cut ?? 4;
        const dotSpace = options.dot ? 10 : 0;
        const textW = measureSegmentsWidth(ctx, segments);
        const w = Math.ceil(textW + padX * 2 + dotSpace);
        const x = rightX - w;
        const y = centerY - h / 2;

        chamferRectPath(ctx, x, y, w, h, cut);
        ctx.fillStyle = colorWithAlpha(accent, 0.14);
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = colorWithAlpha(accent, 0.5);
        ctx.stroke();

        if (options.dot) {
            ctx.beginPath();
            ctx.arc(x + padX + 2.5, centerY, 2.5, 0, Math.PI * 2);
            ctx.fillStyle = accent;
            ctx.fill();
        }

        drawSegmentsAlphabeticCentered(
            ctx,
            x + padX + dotSpace,
            centerY,
            segments,
            'left',
            segments[0]?.font,
            'FULL',
        );
        ctx.textBaseline = 'top';
        return x;
    }

    /** 计算画布总高度 */
    private computeHeight(): number {
        let h = PAD + TITLE_H + KPI_CARD_H + SECTION_GAP;

        if (this.hasTrendStrip()) {
            h += TREND_CARD_H + SECTION_GAP;
        }

        const detailCount = this.stats.serverDetail.length;
        if (detailCount > 0) {
            h +=
                SECTION_HEADER_H +
                DETAIL_COL_HEADER_H +
                detailCount * DETAIL_ROW_H +
                Math.max(0, detailCount - 1) * DETAIL_ROW_GAP +
                SECTION_GAP;
        }

        if (this.historicalServers.length > 0) {
            h +=
                SECTION_HEADER_H +
                this.historicalServers.length * OFFLINE_ROW_H +
                OFFLINE_PAD_Y * 2 +
                SECTION_GAP;
        }

        h += FOOTER_H;
        return h;
    }

    // ------------------------------------------------------------------
    // 段一: 概览(战术眉标标题 + 切角 KPI 卡 + 24h 详细趋势图)
    // ------------------------------------------------------------------
    private renderTitle(ctx: Canvas2DContext, y: number): number {
        // 琥珀金眉标
        ctx.fillStyle = CANVAS_COLORS.AMBER_500;
        ctx.fillRect(CONTENT_X, y + 6, 14, 2);

        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.font = buildCanvasFont(9, CANVAS_FONT.weight.bold, 'mono');
        ctx.fillStyle = CANVAS_COLORS.TEXT_MUTED;
        ctx.fillText(EYEBROW_TEXT, CONTENT_X + 20, y + 7);

        // 主标题
        const titleTopY = y + 18;
        ctx.textBaseline = 'top';
        ctx.font = buildCanvasFont(
            CANVAS_FONT.size['2xl'],
            CANVAS_FONT.weight.bold,
            'sans',
        );
        ctx.fillStyle = CANVAS_COLORS.TEXT;
        ctx.fillText(TITLE_TEXT, CONTENT_X, titleTopY);

        // 标题右侧概览副信息(紧随标题按 alphabetic baseline 对齐)
        ctx.textBaseline = 'alphabetic';
        const titleMetrics = ctx.measureText(TITLE_TEXT);
        const titleW = titleMetrics.width;
        const baselineY = titleTopY + titleMetrics.emHeightAscent;
        const labelFont = buildCanvasFont(
            CANVAS_FONT.size.sm,
            CANVAS_FONT.weight.normal,
            'sans',
        );
        const valueFont = buildCanvasFont(
            CANVAS_FONT.size.base,
            CANVAS_FONT.weight.bold,
            'mono',
        );
        drawSegments(
            ctx,
            CONTENT_X + titleW + 14,
            baselineY,
            [
                {
                    text: `${this.stats.serverCount}`,
                    color: CANVAS_COLORS.TEXT,
                    font: valueFont,
                },
                {
                    text: ' 节点  ·  ',
                    color: CANVAS_COLORS.TEXT_MUTED,
                    font: labelFont,
                },
                {
                    text: `${this.stats.playersTotal}`,
                    color: getCountColor(
                        this.stats.playersTotal,
                        this.stats.capacityTotal,
                    ),
                    font: valueFont,
                },
                {
                    text: ' 在线',
                    color: CANVAS_COLORS.TEXT_MUTED,
                    font: labelFont,
                },
            ],
            'left',
        );

        // 右侧切角状态徽章
        const hasFull = this.stats.fullCount > 0;
        const statusColor = hasFull
            ? CANVAS_COLORS.AMBER_500
            : CANVAS_COLORS.SUCCESS;
        const statusText = hasFull
            ? `${this.stats.fullCount} FULL`
            : 'OPERATIONAL';
        this.drawChamferBadge(
            ctx,
            CONTENT_RIGHT,
            titleTopY + 13,
            [
                {
                    text: statusText,
                    color: statusColor,
                    font: buildCanvasFont(
                        CANVAS_FONT.size.xs,
                        CANVAS_FONT.weight.bold,
                        'mono',
                    ),
                },
            ],
            statusColor,
            { height: 24, padX: 11, cut: 5, dot: true },
        );

        // 底部分隔线 + 左侧琥珀金高亮段
        const dividerY = y + 60;
        ctx.fillStyle = CANVAS_COLORS.BORDER_WEAK;
        ctx.fillRect(CONTENT_X, dividerY, CONTENT_W, 1);
        ctx.fillStyle = CANVAS_COLORS.AMBER_500;
        ctx.fillRect(CONTENT_X, dividerY - 0.5, 72, 2);

        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        return y + TITLE_H;
    }

    private renderKpiRow(ctx: Canvas2DContext, y: number): number {
        const occupancyPct = `${Math.round(this.stats.occupancyRate * 100)}%`;
        const activeCount = Math.max(
            0,
            this.stats.serverCount - this.stats.emptyCount,
        );
        const playersColor = getCountColor(
            this.stats.playersTotal,
            this.stats.capacityTotal,
        );
        const avgBots =
            this.stats.serverCount > 0
                ? Math.round(this.stats.botsTotal / this.stats.serverCount)
                : 0;

        const kpis = [
            {
                label: '在线服务器',
                value: `${this.stats.serverCount}`,
                valueColor: CANVAS_COLORS.TEXT,
                sub: `活跃 ${activeCount} · 总容 ${this.stats.capacityTotal}`,
            },
            {
                label: '在线玩家 / 容量',
                value: `${this.stats.playersTotal}/${this.stats.capacityTotal}`,
                valueColor: playersColor,
                sub: `占用率 ${occupancyPct}`,
            },
            {
                label: 'AI 单位 (BOTS)',
                value: `${this.stats.botsTotal}`,
                valueColor: CANVAS_COLORS.INFO,
                sub:
                    this.stats.serverCount > 0
                        ? `均值 ${avgBots} / 服`
                        : '当前无在线节点',
            },
            {
                label: '满员 / 空闲',
                value: `${this.stats.fullCount}/${this.stats.emptyCount}`,
                valueColor:
                    this.stats.fullCount > 0
                        ? CANVAS_COLORS.AMBER_500
                        : CANVAS_COLORS.SUCCESS,
                sub:
                    this.stats.fullCount > 0
                        ? '部分节点已满载'
                        : '全部节点可用',
            },
        ];

        kpis.forEach((kpi, idx) => {
            renderKpiCard(ctx, {
                x: CONTENT_X + idx * (KPI_CARD_W + KPI_GAP),
                y,
                w: KPI_CARD_W,
                h: KPI_CARD_H,
                label: kpi.label,
                value: kpi.value,
                valueColor: kpi.valueColor,
                sub: kpi.sub,
            });
        });

        return y + KPI_CARD_H + SECTION_GAP;
    }

    private renderTrendStrip(ctx: Canvas2DContext, y: number): number {
        if (!this.hasTrendStrip()) {
            return y;
        }

        renderCard(ctx, CONTENT_X, y, CONTENT_W, TREND_CARD_H, {
            radius: CANVAS_CHAMFER.md,
        });

        const innerX = CONTENT_X + CANVAS_SPACE[4];
        const innerRight = CONTENT_RIGHT - CANVAS_SPACE[4];
        const headerMidY = y + 20;

        // 标题行: 左侧标题 + 右侧 24h/7d 峰值徽章
        ctx.fillStyle = CANVAS_COLORS.AMBER_500;
        ctx.fillRect(innerX, headerMidY - 6, 3, 12);

        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.font = buildCanvasFont(
            CANVAS_FONT.size.base,
            CANVAS_FONT.weight.bold,
            'sans',
        );
        ctx.fillStyle = CANVAS_COLORS.TEXT;
        ctx.fillText('在线趋势 · 近24小时', innerX + 9, headerMidY);

        const badgeLabelFont = buildCanvasFont(
            CANVAS_FONT.size.xs,
            CANVAS_FONT.weight.normal,
            'mono',
        );
        const badgeValueFont = buildCanvasFont(
            CANVAS_FONT.size.xs,
            CANVAS_FONT.weight.bold,
            'mono',
        );
        let badgeRight = innerRight;
        if (this.trend.peak7d !== null) {
            badgeRight =
                this.drawChamferBadge(
                    ctx,
                    badgeRight,
                    headerMidY,
                    [
                        {
                            text: '7D PEAK ',
                            color: CANVAS_COLORS.TEXT_MUTED,
                            font: badgeLabelFont,
                        },
                        {
                            text: `${this.trend.peak7d}人`,
                            color: CANVAS_COLORS.INFO,
                            font: badgeValueFont,
                        },
                    ],
                    CANVAS_COLORS.INFO,
                    { height: 20, padX: 8, cut: 4 },
                ) - 8;
        }
        if (this.trend.peak24h !== null) {
            this.drawChamferBadge(
                ctx,
                badgeRight,
                headerMidY,
                [
                    {
                        text: '24H PEAK ',
                        color: CANVAS_COLORS.TEXT_MUTED,
                        font: badgeLabelFont,
                    },
                    {
                        text: `${this.trend.peak24h}人`,
                        color: CANVAS_COLORS.AMBER_500,
                        font: badgeValueFont,
                    },
                ],
                CANVAS_COLORS.AMBER_500,
                { height: 20, padX: 8, cut: 4 },
            );
        }

        // 高可读 24h 峰谷/均线曲线图 (无数据时优雅显示空态文案, 峰值徽章仍保留)
        drawDetailed24hChart(ctx, {
            x: innerX,
            y: y + TREND_HEADER_H,
            w: CONTENT_W - CANVAS_SPACE[8],
            h: TREND_CHART_H,
            series: this.trend.series24h.map((d) => ({
                label: d.date,
                value: d.count,
            })),
            lineColor: CANVAS_COLORS.AMBER_500,
            areaColor: CANVAS_COLORS.AREA_ACCENT,
            peakColor: CANVAS_COLORS.AMBER_500,
            lowColor: CANVAS_COLORS.INFO,
            avgColor: CANVAS_COLORS.WARM_300,
            gridColor: CANVAS_COLORS.LINE_WEAK,
            labelBg: CANVAS_COLORS.LABEL_BG,
            mutedColor: CANVAS_COLORS.TEXT_MUTED,
            emptyText: '暂无24小时趋势数据',
        });

        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        return y + TREND_CARD_H + SECTION_GAP;
    }

    // ------------------------------------------------------------------
    // 段二: 服务器详情(切角装甲板行 + 语义竖条 + 占用条 + 延迟/时长)
    // ------------------------------------------------------------------
    private renderServerDetail(ctx: Canvas2DContext, y: number): number {
        const count = this.stats.serverDetail.length;
        if (count === 0) {
            return y;
        }

        y = renderSectionHeader(
            ctx,
            y,
            '服务器详情',
            `${count} ACTIVE`,
            {
                x: CONTENT_X,
                rightX: CONTENT_RIGHT,
                height: SECTION_HEADER_H,
            },
        );

        const nameX = CONTENT_X + 14;
        const mapX = CONTENT_X + 224;
        const barX = CONTENT_X + 374;
        const barW = 86;
        const barH = 6;
        const playersRight = CONTENT_X + 534;
        const botsRight = CONTENT_X + 608;
        const latencyRight = CONTENT_X + 704;
        const durationRight = CONTENT_RIGHT - 14;

        // 列标题
        ctx.textBaseline = 'middle';
        ctx.font = buildCanvasFont(
            CANVAS_FONT.size.xs,
            CANVAS_FONT.weight.bold,
            'mono',
        );
        ctx.fillStyle = CANVAS_COLORS.WARM_300;
        const headMidY = y + DETAIL_COL_HEADER_H / 2;
        ctx.textAlign = 'left';
        ctx.fillText('服务器节点', nameX, headMidY);
        ctx.fillText('当前地图', mapX, headMidY);
        ctx.fillText('负载', barX, headMidY);
        ctx.textAlign = 'right';
        ctx.fillText('玩家', playersRight, headMidY);
        ctx.fillText('BOTS', botsRight, headMidY);
        ctx.fillText('延迟', latencyRight, headMidY);
        ctx.fillText('地图时长', durationRight, headMidY);

        const bodyY = y + DETAIL_COL_HEADER_H;

        this.stats.serverDetail.forEach((d, i) => {
            const rowY = bodyY + i * (DETAIL_ROW_H + DETAIL_ROW_GAP);
            const midY = rowY + DETAIL_ROW_H / 2;
            const accent = this.serverAccentColor(d.players, d.maxPlayers);
            const countColor = getCountColor(d.players, d.maxPlayers);

            // 独立切角装甲板行
            chamferRectPath(
                ctx,
                CONTENT_X,
                rowY,
                CONTENT_W,
                DETAIL_ROW_H,
                CANVAS_CHAMFER.sm,
            );
            ctx.fillStyle = CANVAS_COLORS.BG_OVERLAY;
            ctx.fill();
            ctx.lineWidth = 1;
            ctx.strokeStyle = CANVAS_COLORS.BORDER_WEAK;
            ctx.stroke();

            // 左侧语义竖条
            this.drawLeftAccentBar(
                ctx,
                CONTENT_X,
                rowY,
                CONTENT_W,
                DETAIL_ROW_H,
                CANVAS_CHAMFER.sm,
                accent,
                3,
            );

            ctx.textBaseline = 'middle';

            // 服务器名称(字号自适应防截断)
            drawFitText(
                ctx,
                d.name,
                nameX,
                midY,
                mapX - nameX - 10,
                13,
                9,
                CANVAS_COLORS.TEXT,
                'left',
            );

            // 地图名
            ctx.textAlign = 'left';
            ctx.font = buildCanvasFont(
                CANVAS_FONT.size.sm,
                CANVAS_FONT.weight.normal,
                'sans',
            );
            ctx.fillStyle = CANVAS_COLORS.AMBER_500;
            ctx.fillText(
                truncate(ctx, d.mapName, barX - mapX - 10),
                mapX,
                midY,
            );

            // 内联迷你占用进度条
            const barY = midY - barH / 2;
            ctx.fillStyle = CANVAS_COLORS.BG_OVERLAY_WEAK;
            ctx.fillRect(barX, barY, barW, barH);
            ctx.strokeStyle = CANVAS_COLORS.LINE_WEAK;
            ctx.lineWidth = 1;
            ctx.strokeRect(barX, barY, barW, barH);

            const ratio =
                d.maxPlayers > 0
                    ? Math.min(1, Math.max(0, d.players / d.maxPlayers))
                    : 0;
            if (ratio > 0) {
                const fillW = Math.max(3, Math.round(barW * ratio));
                ctx.fillStyle = countColor;
                ctx.fillRect(barX, barY, fillW, barH);
            }

            // 玩家数 / Bots / 延迟 / 地图时长
            ctx.textAlign = 'right';
            ctx.font = buildCanvasFont(
                CANVAS_FONT.size.base,
                CANVAS_FONT.weight.bold,
                'mono',
            );
            ctx.fillStyle = countColor;
            ctx.fillText(`${d.players}/${d.maxPlayers}`, playersRight, midY);

            ctx.fillStyle =
                d.bots > 0 ? CANVAS_COLORS.INFO : CANVAS_COLORS.TEXT_MUTED;
            ctx.fillText(`${d.bots}`, botsRight, midY);

            const latency = this.latencyMap.get(d.serverKey);
            const latencyText =
                latency === null || latency === undefined
                    ? '超时'
                    : `${latency}ms`;
            ctx.fillStyle = this.latencyColor(latency);
            ctx.fillText(latencyText, latencyRight, midY);

            const durationText = formatMapDuration(
                this.mapStartedAtMap.get(d.serverKey) ?? null,
            );
            ctx.font = buildCanvasFont(
                CANVAS_FONT.size.sm,
                CANVAS_FONT.weight.normal,
                'mono',
            );
            ctx.fillStyle = CANVAS_COLORS.INFO;
            ctx.fillText(durationText, durationRight, midY);
        });

        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        return (
            bodyY +
            count * DETAIL_ROW_H +
            Math.max(0, count - 1) * DETAIL_ROW_GAP +
            SECTION_GAP
        );
    }

    // ------------------------------------------------------------------
    // 段三: 近期离线服务器(绯红左色条警示横幅)
    // ------------------------------------------------------------------
    private renderOfflineSection(ctx: Canvas2DContext, y: number): number {
        const count = this.historicalServers.length;
        if (count === 0) {
            return y;
        }

        y = renderSectionHeader(
            ctx,
            y,
            '近5分钟离线服务器',
            `${count} OFFLINE`,
            {
                x: CONTENT_X,
                rightX: CONTENT_RIGHT,
                height: SECTION_HEADER_H,
            },
        );

        const bannerH = count * OFFLINE_ROW_H + OFFLINE_PAD_Y * 2;
        chamferRectPath(
            ctx,
            CONTENT_X,
            y,
            CONTENT_W,
            bannerH,
            CANVAS_CHAMFER.sm,
        );
        ctx.fillStyle = colorWithAlpha(CANVAS_COLORS.DANGER, 0.08);
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = CANVAS_COLORS.BORDER_WEAK;
        ctx.stroke();

        this.drawLeftAccentBar(
            ctx,
            CONTENT_X,
            y,
            CONTENT_W,
            bannerH,
            CANVAS_CHAMFER.sm,
            CANVAS_COLORS.DANGER,
            3,
        );

        const nameX = CONTENT_X + 14;
        const mapX = CONTENT_X + 264;
        const playersRight = CONTENT_X + 534;
        const elapsedRight = CONTENT_RIGHT - 14;

        ctx.textBaseline = 'middle';

        this.historicalServers.forEach((s, i) => {
            const rowY = y + OFFLINE_PAD_Y + i * OFFLINE_ROW_H;
            const midY = rowY + OFFLINE_ROW_H / 2;
            const sec = getServerInfoDisplaySectionText(s);

            ctx.textAlign = 'left';
            ctx.font = buildCanvasFont(
                CANVAS_FONT.size.sm,
                CANVAS_FONT.weight.normal,
                'sans',
            );
            ctx.fillStyle = CANVAS_COLORS.TEXT_MUTED;
            ctx.fillText(
                truncate(ctx, s.name, mapX - nameX - 14),
                nameX,
                midY,
            );

            ctx.font = buildCanvasFont(
                CANVAS_FONT.size.xs,
                CANVAS_FONT.weight.normal,
                'sans',
            );
            ctx.fillStyle = CANVAS_COLORS.MUTED_DIM;
            ctx.fillText(
                truncate(ctx, sec.mapSection.trim(), playersRight - mapX - 24),
                mapX,
                midY,
            );

            ctx.textAlign = 'right';
            ctx.font = buildCanvasFont(
                CANVAS_FONT.size.sm,
                CANVAS_FONT.weight.normal,
                'mono',
            );
            ctx.fillStyle = CANVAS_COLORS.TEXT_MUTED;
            ctx.fillText(sec.playersSection, playersRight, midY);

            const elapsedMin = Math.ceil((Date.now() - s.lastSeenAt) / 60000);
            ctx.fillStyle = colorWithAlpha(CANVAS_COLORS.DANGER, 0.85);
            ctx.fillText(`${elapsedMin}分钟前`, elapsedRight, midY);
        });

        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        return y + bannerH + SECTION_GAP;
    }

    protected measure(): CanvasSize {
        this.renderHeight = this.computeHeight();
        return { width: WIDTH, height: this.renderHeight };
    }

    protected getFileName(): string {
        return this.fileName;
    }

    protected getBgColor(): string {
        return CANVAS_COLORS.BG;
    }

    protected getFooterLeftOffset(): number {
        return CONTENT_X;
    }

    protected paint(ctx: Canvas2DContext): number {
        renderTelemetryRail(
            ctx,
            this.renderHeight,
            'RWR.OPS // #o',
            'LIVE TELEMETRY',
        );

        // 段一 概览
        let y = PAD;
        y = this.renderTitle(ctx, y);
        y = this.renderKpiRow(ctx, y);
        y = this.renderTrendStrip(ctx, y);

        // 段二 服务器详情
        y = this.renderServerDetail(ctx, y);

        // 段三 近期离线
        y = this.renderOfflineSection(ctx, y);

        return y;
    }
}
