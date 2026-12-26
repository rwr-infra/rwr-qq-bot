import dayjs from 'dayjs';
import { Canvas2DContext } from '../../../services/canvasBackend';
import { BaseCanvas, CanvasSize } from '../../../services/baseCanvas';
import { buildCanvasFont, CANVAS_FONT } from '../../../services/canvasFonts';
import {
    chamferRectPath,
    colorWithAlpha,
    drawDailyRange7dChart,
    drawDetailed24hChart,
    drawSegments,
    drawSegmentsAlphabeticCentered,
    RangeBarDay,
    TextSegment,
    truncate,
} from '../../../services/canvasHelpers';
import {
    CANVAS_CHAMFER,
    CANVAS_COLORS,
    CANVAS_SPACE,
} from '../../../services/canvasTheme';
import {
    CANVAS_MAX_WIDTH,
    CANVAS_RAIL_W,
    renderCard,
    renderEmptyCard,
    renderKpiCard,
    renderSectionHeader,
    renderTelemetryRail,
} from '../../../services/canvasLayout';
import {
    IAnalysisData,
    IAnalyticsViewData,
    IServerAnalyticsSummary,
} from '../types/types';

// ============================================================================
// 方案 07 布局常量 (G&K Cyber Tactical — 固定 880 宽 + 左侧 28px 遥测轨)
// ============================================================================
const WIDTH = CANVAS_MAX_WIDTH;
const CONTENT_X = CANVAS_RAIL_W + CANVAS_SPACE[5];
const CONTENT_W = WIDTH - CONTENT_X - CANVAS_SPACE[6];
const PAD_TOP = CANVAS_SPACE[6];

const HEADER_H = 88;
const SECTION_HEADER_H = 40;
const SECTION_GAP = CANVAS_SPACE[4];

const KPI_COUNT = 4;
const KPI_GAP = CANVAS_SPACE[3];
const KPI_CARD_W = (CONTENT_W - KPI_GAP * (KPI_COUNT - 1)) / KPI_COUNT;
const KPI_CARD_H = 94;

const GLOBAL_CHART_GAP = CANVAS_SPACE[3];
const GLOBAL_LEFT_W = Math.round((CONTENT_W - GLOBAL_CHART_GAP) * 0.62);
const GLOBAL_RIGHT_W = CONTENT_W - GLOBAL_CHART_GAP - GLOBAL_LEFT_W;
const GLOBAL_CHART_CARD_H = 196;

const SERVER_MAX = 10;
const SERVER_ROW_H = 120;
const SERVER_ROW_GAP = 10;
const SERVER_PAD_X = 14;
const SERVER_COL_GAP = 12;
const SERVER_LEFT_W = 176;
const SERVER_REMAIN_W =
    CONTENT_W - SERVER_PAD_X * 2 - SERVER_LEFT_W - SERVER_COL_GAP * 2;
const SERVER_MID_W = Math.round(SERVER_REMAIN_W * 0.58);
const SERVER_RIGHT_W = SERVER_REMAIN_W - SERVER_MID_W;
const SERVER_CHART_H = 92;

const EMPTY_CARD_H = 56;
const FOOTER_H = 40;

const TITLE_TEXT = '服务器统计总览';
const RAIL_TOP_LABEL = 'ANALYTICS // #a';
const RAIL_BOTTOM_LABEL = '24H + 7D TELEMETRY';

interface GlobalMetrics {
    peak24h: number | null;
    peak24hPoint: IAnalysisData | null;
    low24hPoint: IAnalysisData | null;
    avg24: number | null;
    peak7d: number | null;
    peak7dPoint: IAnalysisData | null;
    avg7: number | null;
    latest: number | null;
}

/**
 * 服务器统计总览画布 (#a) — 方案 07 G&K Cyber Tactical 布局:
 *   - 左侧 28px 竖排遥测轨
 *   - 琥珀金眉标页头 + 7D 峰值切角徽章 + 分隔线
 *   - 4 张切角 KPI 装甲卡 (24H 最高 / 24H 最低 / 24H·7D 均值 / 7D 最高峰值)
 *   - 全局双主图并列 (62% 详细 24H 逐时曲线 + 38% 近 7 日高低区间柱)
 *   - 单服 24h + 7d 同屏联合对照装甲板行 (最多 10 服，按 24H 峰值降序)
 */
export class AnalyticsCanvas extends BaseCanvas {
    view: IAnalyticsViewData;
    fileName: string;

    renderHeight = 0;

    constructor(view: IAnalyticsViewData, fileName: string) {
        super();
        this.view = view;
        this.fileName = fileName;
    }

    // ------------------------------------------------------------------
    // 数值归一化辅助 (防 fixture 缺失 peak7d 等字段导致 undefined)
    // ------------------------------------------------------------------
    private isFiniteNumber(value: number | null | undefined): value is number {
        return typeof value === 'number' && Number.isFinite(value);
    }

    private findExtremePoint(
        series: IAnalysisData[],
        mode: 'max' | 'min',
    ): IAnalysisData | null {
        if (series.length === 0) {
            return null;
        }
        let target = series[0];
        for (let i = 1; i < series.length; i++) {
            const cur = series[i];
            const replace =
                mode === 'max'
                    ? cur.count > target.count
                    : cur.count < target.count;
            if (replace) {
                target = cur;
            }
        }
        return target;
    }

    private computeAvg(series: IAnalysisData[]): number | null {
        if (series.length === 0) {
            return null;
        }
        const sum = series.reduce((acc, item) => acc + item.count, 0);
        return Math.round(sum / series.length);
    }

    private resolveSafePeak(
        declared: number | null | undefined,
        series: IAnalysisData[],
    ): number | null {
        const extreme = this.findExtremePoint(series, 'max');
        const hasDeclared = this.isFiniteNumber(declared);
        if (hasDeclared && extreme) {
            return Math.max(declared, extreme.count);
        }
        if (hasDeclared) {
            return declared;
        }
        return extreme ? extreme.count : null;
    }

    private toRangeDays(series: IAnalysisData[]): RangeBarDay[] {
        return series.map((d) => ({
            label: d.date,
            min: d.count,
            avg: d.count,
            max: d.count,
        }));
    }

    private formatNum(value: number | null): string {
        return value === null ? '—' : `${value}`;
    }

    private computeGlobalMetrics(): GlobalMetrics {
        const { trend, series7d } = this.view;
        const series24h = trend.series24h ?? [];
        const safeSeries7d = series7d ?? [];

        const peak24hPoint = this.findExtremePoint(series24h, 'max');
        const low24hPoint = this.findExtremePoint(series24h, 'min');
        const peak7dPoint = this.findExtremePoint(safeSeries7d, 'max');

        const latest = this.isFiniteNumber(trend.latest)
            ? trend.latest
            : series24h.length > 0
              ? series24h[series24h.length - 1].count
              : null;

        return {
            peak24h: this.resolveSafePeak(trend.peak24h, series24h),
            peak24hPoint,
            low24hPoint,
            avg24: this.computeAvg(series24h),
            peak7d: this.resolveSafePeak(trend.peak7d, safeSeries7d),
            peak7dPoint,
            avg7: this.computeAvg(safeSeries7d),
            latest,
        };
    }

    private getSortedServers(): IServerAnalyticsSummary[] {
        return [...this.view.servers]
            .sort((a, b) => {
                const peakA = this.resolveSafePeak(a.peak, a.series ?? []) ?? -1;
                const peakB = this.resolveSafePeak(b.peak, b.series ?? []) ?? -1;
                return peakB - peakA;
            })
            .slice(0, SERVER_MAX);
    }

    private computeHeight(): number {
        let h = PAD_TOP + HEADER_H + SECTION_GAP;
        h += KPI_CARD_H + SECTION_GAP;
        h += SECTION_HEADER_H + GLOBAL_CHART_CARD_H + SECTION_GAP;

        h += SECTION_HEADER_H;
        const shownCount = Math.min(this.view.servers.length, SERVER_MAX);
        if (shownCount > 0) {
            h +=
                shownCount * SERVER_ROW_H +
                (shownCount - 1) * SERVER_ROW_GAP +
                SECTION_GAP;
        } else {
            h += EMPTY_CARD_H + SECTION_GAP;
        }

        h += FOOTER_H;
        return h;
    }

    // ------------------------------------------------------------------
    // 段一: 眉标页头 + 切角金徽章 + 分隔线
    // ------------------------------------------------------------------
    private renderHeader(
        ctx: Canvas2DContext,
        y: number,
        metrics: GlobalMetrics,
    ): number {
        ctx.save();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';

        // 琥珀金眉标短条 + 战术标识
        ctx.fillStyle = CANVAS_COLORS.AMBER_500;
        ctx.fillRect(CONTENT_X, y + 6, 20, 2);

        ctx.font = buildCanvasFont(8.5, CANVAS_FONT.weight.bold, 'mono');
        ctx.fillStyle = CANVAS_COLORS.AMBER_500;
        ctx.fillText('G&K // TELEMETRY OVERVIEW', CONTENT_X + 26, y + 1);

        // 主标题
        ctx.font = buildCanvasFont(
            CANVAS_FONT.size['2xl'],
            CANVAS_FONT.weight.bold,
            'sans',
        );
        ctx.fillStyle = CANVAS_COLORS.TEXT;
        ctx.fillText(TITLE_TEXT, CONTENT_X, y + 16);

        // 副标题 (活跃数 + 更新时间)
        const labelFont = buildCanvasFont(
            CANVAS_FONT.size.sm,
            CANVAS_FONT.weight.normal,
            'sans',
        );
        const monoFont = buildCanvasFont(
            CANVAS_FONT.size.sm,
            CANVAS_FONT.weight.bold,
            'mono',
        );
        const updatedText = this.view.lastUpdateTime
            ? `更新于 ${dayjs(this.view.lastUpdateTime).format('YYYY-MM-DD HH:mm')}`
            : '暂无采集数据';

        drawSegmentsAlphabeticCentered(
            ctx,
            CONTENT_X,
            y + 66,
            [
                { text: '活跃 ', color: CANVAS_COLORS.TEXT_MUTED, font: labelFont },
                {
                    text: `${this.view.activeCount}`,
                    color: CANVAS_COLORS.SUCCESS,
                    font: monoFont,
                },
                {
                    text: ` / ${this.view.servers.length}`,
                    color: CANVAS_COLORS.TEXT_MUTED,
                    font: monoFont,
                },
                {
                    text: ` 服  ·  ${updatedText}`,
                    color: CANVAS_COLORS.TEXT_MUTED,
                    font: labelFont,
                },
            ],
            'left',
            labelFont,
            '活跃',
        );

        // 右侧切角琥珀金徽章 (7D 峰值 / 趋势差值)
        const badgeSegments: TextSegment[] = [
            {
                text: `${this.formatNum(metrics.peak7d)}`,
                color: CANVAS_COLORS.AMBER_500,
                font: buildCanvasFont(13, CANVAS_FONT.weight.bold, 'mono'),
            },
        ];
        if (metrics.peak7d !== null) {
            badgeSegments.push({
                text: ' 人',
                color: CANVAS_COLORS.AMBER_400,
                font: buildCanvasFont(9, CANVAS_FONT.weight.bold, 'mono'),
            });
        }
        if (metrics.peak7dPoint) {
            badgeSegments.push({
                text: `  @${metrics.peak7dPoint.date}`,
                color: CANVAS_COLORS.TEXT_MUTED,
                font: buildCanvasFont(9, CANVAS_FONT.weight.normal, 'mono'),
            });
        } else if (metrics.avg24 !== null && metrics.latest !== null) {
            const delta = metrics.latest - metrics.avg24;
            const sign = delta >= 0 ? '+' : '';
            badgeSegments.push({
                text: `  较均 ${sign}${delta}`,
                color:
                    delta >= 0 ? CANVAS_COLORS.SUCCESS : CANVAS_COLORS.INFO,
                font: buildCanvasFont(9, CANVAS_FONT.weight.bold, 'mono'),
            });
        }

        const badgeTitle = '7D 最高峰值';
        const badgeTitleFont = buildCanvasFont(
            8.5,
            CANVAS_FONT.weight.bold,
            'mono',
        );
        ctx.font = badgeTitleFont;
        const titleW = ctx.measureText(badgeTitle).width;
        const valW = badgeSegments.reduce((acc, seg) => {
            ctx.font = seg.font;
            return acc + ctx.measureText(seg.text).width;
        }, 0);

        const badgeW = Math.max(122, Math.ceil(Math.max(titleW, valW)) + 28);
        const badgeH = 44;
        const badgeX = CONTENT_X + CONTENT_W - badgeW;
        const badgeY = y + 16;

        chamferRectPath(ctx, badgeX, badgeY, badgeW, badgeH, CANVAS_CHAMFER.sm);
        ctx.fillStyle = colorWithAlpha(CANVAS_COLORS.AMBER_500, 0.12);
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = CANVAS_COLORS.BORDER_ACCENT;
        ctx.stroke();

        ctx.fillStyle = CANVAS_COLORS.AMBER_500;
        ctx.fillRect(badgeX + 10, badgeY + 9, 2, badgeH - 18);

        ctx.textBaseline = 'alphabetic';
        ctx.font = badgeTitleFont;
        ctx.fillStyle = CANVAS_COLORS.TEXT_MUTED;
        const titleMetrics = ctx.measureText(badgeTitle);
        const titleBaselineY =
            badgeY +
            13 +
            (titleMetrics.actualBoundingBoxAscent -
                titleMetrics.actualBoundingBoxDescent) /
                2;
        ctx.fillText(badgeTitle, badgeX + 18, titleBaselineY);

        // 按每段字形真实 ink 包围盒垂直居中, 消除 13pt 数字与 9pt 中文/符号混排偏低与错位
        const valMidY = badgeY + 29;
        let valCursorX = badgeX + 18;
        ctx.textAlign = 'left';
        for (const seg of badgeSegments) {
            ctx.font = seg.font;
            ctx.fillStyle = seg.color;
            const trimmed = seg.text.trim();
            const segMetrics = ctx.measureText(trimmed || seg.text);
            const segBaselineY =
                valMidY +
                (segMetrics.actualBoundingBoxAscent -
                    segMetrics.actualBoundingBoxDescent) /
                    2;
            ctx.fillText(seg.text, valCursorX, segBaselineY);
            valCursorX += ctx.measureText(seg.text).width;
        }
        ctx.textBaseline = 'top';

        // 底部分隔线 + 左侧 112px 金色高亮
        const dividerY = y + HEADER_H;
        ctx.fillStyle = CANVAS_COLORS.BORDER_WEAK;
        ctx.fillRect(CONTENT_X, dividerY, CONTENT_W, 1);
        ctx.fillStyle = CANVAS_COLORS.AMBER_500;
        ctx.fillRect(CONTENT_X, dividerY - 1, 112, 2);

        ctx.restore();
        return y + HEADER_H + SECTION_GAP;
    }

    // ------------------------------------------------------------------
    // 段二: 4 张切角 KPI 装甲卡
    // ------------------------------------------------------------------
    private renderKpiRow(
        ctx: Canvas2DContext,
        y: number,
        metrics: GlobalMetrics,
    ): number {
        const kpis = [
            {
                label: '24H 最高点',
                value: this.formatNum(metrics.peak24h),
                valueColor: CANVAS_COLORS.DANGER,
                sub:
                    metrics.peak24hPoint &&
                    metrics.peak24hPoint.count === metrics.peak24h
                        ? `▲ ${metrics.peak24hPoint.date}`
                        : metrics.peak24h !== null
                          ? '近24h峰值'
                          : '暂无24h数据',
            },
            {
                label: '24H 最低点',
                value: metrics.low24hPoint
                    ? `${metrics.low24hPoint.count}`
                    : '—',
                valueColor: CANVAS_COLORS.INFO,
                sub: metrics.low24hPoint
                    ? `▼ ${metrics.low24hPoint.date}`
                    : '暂无24h数据',
            },
            {
                label: '24H / 7D 均值',
                value: `${this.formatNum(metrics.avg24)}/${this.formatNum(metrics.avg7)}`,
                valueColor: CANVAS_COLORS.TEXT,
                sub: `在线 ${this.formatNum(metrics.latest)} 人`,
            },
            {
                label: '7D 最高峰值',
                value: this.formatNum(metrics.peak7d),
                valueColor: CANVAS_COLORS.AMBER_500,
                sub:
                    metrics.peak7dPoint &&
                    metrics.peak7dPoint.count === metrics.peak7d
                        ? `峰值日 ${metrics.peak7dPoint.date}`
                        : metrics.peak7d !== null
                          ? '近7日峰值'
                          : '暂无7日数据',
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

    // ------------------------------------------------------------------
    // 段三: 全局双主图并列 (62% 24H 逐时 + 38% 7D 区间)
    // ------------------------------------------------------------------
    private renderGlobalChartsSection(
        ctx: Canvas2DContext,
        y: number,
        metrics: GlobalMetrics,
    ): number {
        y = renderSectionHeader(
            ctx,
            y,
            '全局趋势监测',
            '24H 逐时 · 7D 峰值趋势',
            { x: CONTENT_X, rightX: CONTENT_X + CONTENT_W },
        );

        const series24h = this.view.trend.series24h ?? [];
        const series7d = this.view.series7d ?? [];

        // 左卡: 全局近 24 小时逐时趋势
        const leftX = CONTENT_X;
        renderCard(ctx, leftX, y, GLOBAL_LEFT_W, GLOBAL_CHART_CARD_H, {
            radius: CANVAS_CHAMFER.md,
        });

        ctx.save();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.font = buildCanvasFont(
            CANVAS_FONT.size.base,
            CANVAS_FONT.weight.bold,
            'sans',
        );
        ctx.fillStyle = CANVAS_COLORS.TEXT;
        ctx.fillText('全局近 24 小时逐时趋势', leftX + 14, y + 11);

        if (series24h.length > 0) {
            const sumFont = buildCanvasFont(
                9,
                CANVAS_FONT.weight.bold,
                'mono',
            );
            const mutedFont = buildCanvasFont(
                9,
                CANVAS_FONT.weight.normal,
                'mono',
            );
            const segs: TextSegment[] = [];
            if (metrics.avg24 !== null) {
                segs.push(
                    { text: '均 ', color: CANVAS_COLORS.TEXT_MUTED, font: mutedFont },
                    { text: `${metrics.avg24}`, color: CANVAS_COLORS.AMBER_400, font: sumFont },
                );
            }
            if (metrics.peak24hPoint) {
                segs.push({
                    text: `  ▲${metrics.peak24hPoint.count}`,
                    color: CANVAS_COLORS.DANGER,
                    font: sumFont,
                });
            }
            if (metrics.low24hPoint) {
                segs.push({
                    text: `  ▼${metrics.low24hPoint.count}`,
                    color: CANVAS_COLORS.INFO,
                    font: sumFont,
                });
            }
            ctx.textBaseline = 'middle';
            drawSegments(ctx, leftX + GLOBAL_LEFT_W - 14, y + 18, segs, 'right');
            ctx.textBaseline = 'top';
        }
        ctx.restore();

        drawDetailed24hChart(ctx, {
            x: leftX + 8,
            y: y + 36,
            w: GLOBAL_LEFT_W - 16,
            h: GLOBAL_CHART_CARD_H - 44,
            series: series24h.map((d) => ({ label: d.date, value: d.count })),
            lineColor: CANVAS_COLORS.AMBER_500,
            areaColor: CANVAS_COLORS.AREA_ACCENT,
            peakColor: CANVAS_COLORS.DANGER,
            lowColor: CANVAS_COLORS.INFO,
            avgColor: CANVAS_COLORS.AMBER_400,
            gridColor: CANVAS_COLORS.LINE_WEAK,
            labelBg: CANVAS_COLORS.LABEL_BG,
            mutedColor: CANVAS_COLORS.TEXT_MUTED,
            emptyText: '暂无 24H 逐时趋势数据',
        });

        // 右卡: 全局近 7 日高低区间
        const rightX = leftX + GLOBAL_LEFT_W + GLOBAL_CHART_GAP;
        renderCard(ctx, rightX, y, GLOBAL_RIGHT_W, GLOBAL_CHART_CARD_H, {
            radius: CANVAS_CHAMFER.md,
        });

        ctx.save();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.font = buildCanvasFont(
            CANVAS_FONT.size.base,
            CANVAS_FONT.weight.bold,
            'sans',
        );
        ctx.fillStyle = CANVAS_COLORS.TEXT;
        ctx.fillText('全局近 7 日峰值趋势', rightX + 14, y + 11);

        if (metrics.peak7d !== null) {
            const segs: TextSegment[] = [
                {
                    text: '峰 ',
                    color: CANVAS_COLORS.TEXT_MUTED,
                    font: buildCanvasFont(9, CANVAS_FONT.weight.normal, 'mono'),
                },
                {
                    text: `${metrics.peak7d}`,
                    color: CANVAS_COLORS.AMBER_500,
                    font: buildCanvasFont(9, CANVAS_FONT.weight.bold, 'mono'),
                },
            ];
            if (metrics.peak7dPoint) {
                segs.push({
                    text: ` @${metrics.peak7dPoint.date}`,
                    color: CANVAS_COLORS.TEXT_MUTED,
                    font: buildCanvasFont(9, CANVAS_FONT.weight.normal, 'mono'),
                });
            }
            ctx.textBaseline = 'middle';
            drawSegments(ctx, rightX + GLOBAL_RIGHT_W - 14, y + 18, segs, 'right');
            ctx.textBaseline = 'top';
        }
        ctx.restore();

        drawDailyRange7dChart(ctx, {
            x: rightX + 8,
            y: y + 36,
            w: GLOBAL_RIGHT_W - 16,
            h: GLOBAL_CHART_CARD_H - 44,
            days: this.toRangeDays(series7d),
            barColor: CANVAS_COLORS.INFO,
            peakColor: CANVAS_COLORS.AMBER_500,
            dotColor: CANVAS_COLORS.TEXT,
            dotStroke: CANVAS_COLORS.LABEL_BG,
            gridColor: CANVAS_COLORS.LINE_WEAK,
            mutedColor: CANVAS_COLORS.TEXT_MUTED,
            emptyText: '暂无 7 日趋势数据',
        });

        return y + GLOBAL_CHART_CARD_H + SECTION_GAP;
    }

    // ------------------------------------------------------------------
    // 段四: 单服 24h + 7d 同屏联合对照装甲板行
    // ------------------------------------------------------------------
    private renderCoupledServersSection(ctx: Canvas2DContext, y: number): number {
        const total = this.view.servers.length;
        const shown = this.getSortedServers();
        const note =
            total > shown.length
                ? `TOP ${shown.length} / 共 ${total} 服 · 按峰值降序`
                : total > 0
                  ? `共 ${total} 服 · 按峰值降序`
                  : '';

        y = renderSectionHeader(ctx, y, '单服 24h + 7d 同屏联合对照', note, {
            x: CONTENT_X,
            rightX: CONTENT_X + CONTENT_W,
        });

        if (shown.length === 0) {
            renderEmptyCard(
                ctx,
                CONTENT_X,
                y,
                CONTENT_W,
                EMPTY_CARD_H,
                '暂无各服务器统计数据（等待采集任务写入）',
                { radius: CANVAS_CHAMFER.sm },
            );
            return y + EMPTY_CARD_H + SECTION_GAP;
        }

        shown.forEach((server, idx) => {
            const rowY = y + idx * (SERVER_ROW_H + SERVER_ROW_GAP);
            this.renderServerArmorRow(ctx, CONTENT_X, rowY, server, idx);
        });

        return (
            y +
            shown.length * SERVER_ROW_H +
            (shown.length - 1) * SERVER_ROW_GAP +
            SECTION_GAP
        );
    }

    private renderServerArmorRow(
        ctx: Canvas2DContext,
        x: number,
        y: number,
        s: IServerAnalyticsSummary,
        idx: number,
    ): void {
        const series24h = s.series ?? [];
        const series7d = s.series7d ?? [];

        const peak24Point = this.findExtremePoint(series24h, 'max');
        const low24Point = this.findExtremePoint(series24h, 'min');
        const peak7Point = this.findExtremePoint(series7d, 'max');

        const safePeak24 = this.resolveSafePeak(s.peak, series24h);
        const safePeak7 = this.resolveSafePeak(s.peak7d, series7d);
        const safeAvg = this.isFiniteNumber(s.avg)
            ? s.avg
            : this.computeAvg(series24h);
        const safeLatest = this.isFiniteNumber(s.latest)
            ? s.latest
            : series24h.length > 0
              ? series24h[series24h.length - 1].count
              : null;

        const isTop3 = idx < 3;
        const accentColor = isTop3
            ? CANVAS_COLORS.AMBER_500
            : CANVAS_COLORS.INFO;

        renderCard(ctx, x, y, CONTENT_W, SERVER_ROW_H, {
            radius: CANVAS_CHAMFER.md,
            fillStyle: CANVAS_COLORS.BG_OVERLAY,
        });

        ctx.save();
        // 左侧战术色标竖条 (避开左上 45° 切角)
        ctx.fillStyle = accentColor;
        ctx.fillRect(x, y + 16, 3, SERVER_ROW_H - 32);

        // 左列: 编号 + 名称 + 当前/均值 + 峰/谷/7d峰
        const leftX = x + SERVER_PAD_X;
        const leftMaxW = SERVER_LEFT_W - 4;
        const codeText = `SRV-${String(idx + 1).padStart(2, '0')}`;

        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.font = buildCanvasFont(8.5, CANVAS_FONT.weight.bold, 'mono');
        ctx.fillStyle = accentColor;
        ctx.fillText(codeText, leftX, y + 10);

        const isLive = safeLatest !== null && safeLatest > 0;
        const statusDotX = leftX + ctx.measureText(codeText).width + 10;
        ctx.beginPath();
        ctx.arc(statusDotX, y + 15, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = isLive
            ? CANVAS_COLORS.SUCCESS
            : CANVAS_COLORS.TEXT_MUTED;
        ctx.fill();

        // 服务器名称
        const nameFont = buildCanvasFont(11, CANVAS_FONT.weight.bold, 'sans');
        ctx.font = nameFont;
        ctx.fillStyle = CANVAS_COLORS.TEXT;
        ctx.fillText(truncate(ctx, s.serverName, leftMaxW), leftX, y + 27);

        // 当前 X · 均 Y
        const metaLabelFont = buildCanvasFont(
            9,
            CANVAS_FONT.weight.normal,
            'mono',
        );
        const metaValFont = buildCanvasFont(9, CANVAS_FONT.weight.bold, 'mono');
        ctx.textBaseline = 'middle';
        drawSegments(
            ctx,
            leftX,
            y + 55,
            [
                { text: '当前 ', color: CANVAS_COLORS.TEXT_MUTED, font: metaLabelFont },
                {
                    text: this.formatNum(safeLatest),
                    color:
                        safeLatest !== null && safeLatest > 0
                            ? CANVAS_COLORS.TEXT
                            : CANVAS_COLORS.TEXT_MUTED,
                    font: metaValFont,
                },
                { text: '  ·  均 ', color: CANVAS_COLORS.TEXT_MUTED, font: metaLabelFont },
                {
                    text: this.formatNum(safeAvg),
                    color: CANVAS_COLORS.WARM_200,
                    font: metaValFont,
                },
            ],
            'left',
        );
        ctx.textBaseline = 'top';

        // ▲高 peak@time (仅当极值点与显示峰值一致时附时刻)
        const peak24Time =
            peak24Point && peak24Point.count === safePeak24
                ? `@${peak24Point.date}`
                : '';
        const peak24Text =
            safePeak24 !== null ? `▲高 ${safePeak24}${peak24Time}` : '▲高 —';
        ctx.font = metaValFont;
        ctx.fillStyle = CANVAS_COLORS.DANGER;
        ctx.fillText(truncate(ctx, peak24Text, leftMaxW), leftX, y + 67);

        // ▼低 low@time
        const low24Text = low24Point
            ? `▼低 ${low24Point.count}@${low24Point.date}`
            : '▼低 —';
        ctx.fillStyle = CANVAS_COLORS.INFO;
        ctx.fillText(truncate(ctx, low24Text, leftMaxW), leftX, y + 83);

        // 7d峰 Z (永不出现 undefined, 且仅当极值点一致时附日期)
        const peak7Date =
            peak7Point && peak7Point.count === safePeak7
                ? `@${peak7Point.date}`
                : '';
        const peak7Text =
            safePeak7 !== null ? `7d峰 ${safePeak7}${peak7Date}` : '7d峰 —';
        ctx.fillStyle = CANVAS_COLORS.AMBER_500;
        ctx.fillText(truncate(ctx, peak7Text, leftMaxW), leftX, y + 99);

        // 列间分隔线 1
        const div1X = leftX + SERVER_LEFT_W + SERVER_COL_GAP / 2;
        ctx.fillStyle = CANVAS_COLORS.BORDER_WEAK;
        ctx.fillRect(div1X, y + 12, 1, SERVER_ROW_H - 24);

        // 中列: 24H 逐时趋势 (compact)
        const midX = leftX + SERVER_LEFT_W + SERVER_COL_GAP;
        ctx.font = buildCanvasFont(8.5, CANVAS_FONT.weight.bold, 'mono');
        ctx.fillStyle = CANVAS_COLORS.TEXT_MUTED;
        ctx.textAlign = 'left';
        ctx.fillText('24H 逐时趋势', midX + 2, y + 9);

        if (series24h.length > 0) {
            ctx.textAlign = 'right';
            ctx.font = buildCanvasFont(8, CANVAS_FONT.weight.normal, 'mono');
            ctx.fillStyle = CANVAS_COLORS.MUTED_DIM;
            ctx.fillText(`${series24h.length} PTS`, midX + SERVER_MID_W - 2, y + 9);
            ctx.textAlign = 'left';
        }

        // 列间分隔线 2
        const div2X = midX + SERVER_MID_W + SERVER_COL_GAP / 2;
        ctx.fillStyle = CANVAS_COLORS.BORDER_WEAK;
        ctx.fillRect(div2X, y + 12, 1, SERVER_ROW_H - 24);

        // 右列: 7D 趋势 (compact)
        const rightX = midX + SERVER_MID_W + SERVER_COL_GAP;
        ctx.font = buildCanvasFont(8.5, CANVAS_FONT.weight.bold, 'mono');
        ctx.fillStyle = CANVAS_COLORS.TEXT_MUTED;
        ctx.textAlign = 'left';
        ctx.fillText('7D 趋势', rightX + 2, y + 9);

        ctx.textAlign = 'right';
        ctx.font = buildCanvasFont(8, CANVAS_FONT.weight.bold, 'mono');
        ctx.fillStyle = CANVAS_COLORS.AMBER_500;
        ctx.fillText(
            `峰 ${this.formatNum(safePeak7)}`,
            rightX + SERVER_RIGHT_W - 2,
            y + 9,
        );
        ctx.restore();

        // 中列图表
        drawDetailed24hChart(ctx, {
            x: midX,
            y: y + 22,
            w: SERVER_MID_W,
            h: SERVER_CHART_H,
            series: series24h.map((d) => ({ label: d.date, value: d.count })),
            lineColor: CANVAS_COLORS.AMBER_500,
            areaColor: CANVAS_COLORS.AREA_ACCENT,
            peakColor: CANVAS_COLORS.DANGER,
            lowColor: CANVAS_COLORS.INFO,
            avgColor: CANVAS_COLORS.AMBER_400,
            gridColor: CANVAS_COLORS.LINE_WEAK,
            labelBg: CANVAS_COLORS.LABEL_BG,
            mutedColor: CANVAS_COLORS.TEXT_MUTED,
            compact: true,
            emptyText: '暂无 24H 数据',
        });

        // 右列图表
        drawDailyRange7dChart(ctx, {
            x: rightX,
            y: y + 22,
            w: SERVER_RIGHT_W,
            h: SERVER_CHART_H,
            days: this.toRangeDays(series7d),
            barColor: CANVAS_COLORS.INFO,
            peakColor: CANVAS_COLORS.AMBER_500,
            dotColor: CANVAS_COLORS.TEXT,
            dotStroke: CANVAS_COLORS.LABEL_BG,
            gridColor: CANVAS_COLORS.LINE_WEAK,
            mutedColor: CANVAS_COLORS.TEXT_MUTED,
            compact: true,
            emptyText: '暂无 7D 数据',
        });
    }

    // ------------------------------------------------------------------
    // BaseCanvas 生命周期钩子
    // ------------------------------------------------------------------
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

    protected getRenderScene(): string {
        return 'AnalyticsCanvas';
    }

    protected getInputSummary(): string {
        return `servers=${this.view.servers.length}, active=${this.view.activeCount}, pts24=${this.view.trend.series24h.length}, pts7d=${this.view.series7d.length}`;
    }

    protected getFooterLeftOffset(): number {
        return CONTENT_X;
    }

    protected paint(ctx: Canvas2DContext): number {
        renderTelemetryRail(
            ctx,
            this.renderHeight,
            RAIL_TOP_LABEL,
            RAIL_BOTTOM_LABEL,
        );

        const metrics = this.computeGlobalMetrics();

        let y = PAD_TOP;
        y = this.renderHeader(ctx, y, metrics);
        y = this.renderKpiRow(ctx, y, metrics);
        y = this.renderGlobalChartsSection(ctx, y, metrics);
        y = this.renderCoupledServersSection(ctx, y);
        return y;
    }
}
