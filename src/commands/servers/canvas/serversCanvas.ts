import { createCanvas, Canvas2DContext } from '../../../services/canvasBackend';
import { HistoricalServerItem, OnlineServerItem } from '../types/types';
import {
    getServerInfoDisplaySectionText,
    getCountColor,
    getMapShortName,
    formatMapDuration,
} from '../utils/utils';
import { BaseCanvas, CanvasSize } from '../../../services/baseCanvas';
import { buildCanvasFont, CANVAS_FONT } from '../../../services/canvasFonts';
import {
    chamferRectPath,
    colorWithAlpha,
    drawSegments,
    drawSegmentsAlphabeticCentered,
    measureSegmentsWidth,
    truncate,
    TextSegment,
} from '../../../services/canvasHelpers';
import { CANVAS_CHAMFER, CANVAS_COLORS, CANVAS_SPACE } from '../../../services/canvasTheme';
import {
    CANVAS_RAIL_W,
    clampCanvasWidth,
    renderCard,
    renderSectionHeader,
    renderTelemetryRail,
} from '../../../services/canvasLayout';

// ============================================================================
// 布局常量 — 方案 07 (G&K Cyber Tactical)
// ============================================================================
const PAD = CANVAS_SPACE[6]; // 上/右/下外边距 24
const CONTENT_X = CANVAS_RAIL_W + CANVAS_SPACE[5]; // 左侧遥测轨 28 + 20 = 48
const TITLE_H = 74;
const SECTION_GAP = CANVAS_SPACE[4];

const CARD_GAP = CANVAS_SPACE[3]; // 卡片垂直间距 12
const CARD_PAD_X = CANVAS_SPACE[4]; // 卡片左右内边距 16
const CARD_PAD_Y = 14; // 卡片上下内边距
const NAME_H = 26; // 卡片第一行(服务器名)行高
const NAME_TO_META_GAP = 8; // 名称行与元信息行之间的间距
const META_H = 22; // 卡片第二行(元信息)行高
const OCC_BAR_W = 104; // 右侧内联占用条宽度
const OCC_BAR_H = 6; // 右侧内联占用条高度
const META_BAR_GAP = 16; // 元信息与占用条最小间距

const SECTION_HEADER_H = 38;
const OFFLINE_ROW_H = 28;
const OFFLINE_PAD_Y = 6;

const FOOTER_H = 40;

const TITLE_TEXT = '在线服务器';
const EYEBROW_TEXT = 'ACTIVE SERVER NODES // LIST';
const HISTORY_SECTION_TITLE = '近5分钟离线服务器';
const TITLE_GAP = 40; // 标题左侧文字与右侧统计之间的最小间距

/**
 * 服务器列表画布 — 方案 07 格里芬次世代战术 HUD:
 *   左侧 28px 竖排遥测轨 + 切角装甲板卡片(语义左竖条 + 占用进度条) + 绯红左色条离线警示
 * 画布宽度 clamp 到 [560, 880]。
 */
export class ServersCanvas extends BaseCanvas {
    serverList: OnlineServerItem[];
    historicalServers: HistoricalServerItem[];
    fileName: string;
    mapStartedAtMap: Map<string, number | null>;

    // render params data
    renderWidth = 0;
    renderHeight = 0;
    totalFooter = '';

    constructor(
        serverList: OnlineServerItem[],
        historicalServers: HistoricalServerItem[],
        fileName: string,
        mapStartedAtMap: Map<string, number | null> = new Map(),
    ) {
        super();
        this.serverList = serverList;
        this.historicalServers = historicalServers;
        this.fileName = fileName;
        this.mapStartedAtMap = mapStartedAtMap;
    }

    private serverKey(server: OnlineServerItem): string {
        return `${server.address}:${server.port}`;
    }

    /** 节点语义色: 满员琥珀金 / 空闲钛灰 / 活跃翡翠绿 */
    private serverAccentColor(server: OnlineServerItem): string {
        if (
            server.max_players > 0 &&
            server.current_players >= server.max_players
        ) {
            return CANVAS_COLORS.AMBER_500;
        }
        if (server.current_players === 0) {
            return CANVAS_COLORS.WARM_500;
        }
        return CANVAS_COLORS.SUCCESS;
    }

    /** 在切角路径内裁剪绘制左侧语义竖条 */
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

    /** 右上角语义状态/占用率标签 */
    private getStatusBadge(server: OnlineServerItem): {
        text: string;
        color: string;
    } {
        if (
            server.max_players > 0 &&
            server.current_players >= server.max_players
        ) {
            return { text: 'FULL', color: CANVAS_COLORS.AMBER_500 };
        }
        if (server.current_players === 0) {
            return { text: 'IDLE', color: CANVAS_COLORS.WARM_300 };
        }
        const pct =
            server.max_players > 0
                ? Math.round(
                      (server.current_players / server.max_players) * 100,
                  )
                : 0;
        return {
            text: `${pct}%`,
            color: getCountColor(server.current_players, server.max_players),
        };
    }

    /** 卡片元信息行分段(人数 + 地图 + 时长) */
    private buildMetaSegments(server: OnlineServerItem): TextSegment[] {
        const sec = getServerInfoDisplaySectionText(server);
        const mapName = getMapShortName(server.map_id);
        const duration = formatMapDuration(
            this.mapStartedAtMap.get(this.serverKey(server)) ?? null,
        );
        return [
            {
                text: sec.playersSection,
                color: getCountColor(
                    server.current_players,
                    server.max_players,
                ),
                font: buildCanvasFont(
                    CANVAS_FONT.size.lg,
                    CANVAS_FONT.weight.bold,
                    'mono',
                ),
            },
            {
                text: ' 玩家  ·  ',
                color: CANVAS_COLORS.TEXT_MUTED,
                font: buildCanvasFont(
                    CANVAS_FONT.size.base,
                    CANVAS_FONT.weight.normal,
                    'sans',
                ),
            },
            {
                text: mapName,
                color: CANVAS_COLORS.AMBER_500,
                font: buildCanvasFont(
                    CANVAS_FONT.size.base,
                    CANVAS_FONT.weight.bold,
                    'sans',
                ),
            },
            {
                text: '  ·  ',
                color: CANVAS_COLORS.TEXT_MUTED,
                font: buildCanvasFont(
                    CANVAS_FONT.size.base,
                    CANVAS_FONT.weight.normal,
                    'sans',
                ),
            },
            {
                text: duration,
                color: CANVAS_COLORS.INFO,
                font: buildCanvasFont(
                    CANVAS_FONT.size.sm,
                    CANVAS_FONT.weight.normal,
                    'mono',
                ),
            },
        ];
    }

    /** 组装离线服务器行的分段(弱化配色) */
    private buildOfflineSegments(server: HistoricalServerItem): TextSegment[] {
        const sec = getServerInfoDisplaySectionText(server);
        const elapsedMin = Math.ceil((Date.now() - server.lastSeenAt) / 60000);
        return [
            {
                text: sec.serverSection,
                color: CANVAS_COLORS.TEXT_MUTED,
                font: buildCanvasFont(
                    CANVAS_FONT.size.sm,
                    CANVAS_FONT.weight.normal,
                    'sans',
                ),
            },
            {
                text: sec.playersSection,
                color: CANVAS_COLORS.TEXT_MUTED,
                font: buildCanvasFont(
                    CANVAS_FONT.size.sm,
                    CANVAS_FONT.weight.normal,
                    'mono',
                ),
            },
            {
                text: sec.mapSection,
                color: CANVAS_COLORS.MUTED_DIM,
                font: buildCanvasFont(
                    CANVAS_FONT.size.sm,
                    CANVAS_FONT.weight.normal,
                    'sans',
                ),
            },
            {
                text: `  ${elapsedMin}分钟前`,
                color: colorWithAlpha(CANVAS_COLORS.DANGER, 0.85),
                font: buildCanvasFont(
                    CANVAS_FONT.size.sm,
                    CANVAS_FONT.weight.normal,
                    'mono',
                ),
            },
        ];
    }

    /** 标题右侧的概览统计分段 */
    private buildTitleStatSegments(): TextSegment[] {
        const totalPlayers = this.serverList.reduce(
            (acc, s) => acc + s.current_players,
            0,
        );
        const totalCapacity = this.serverList.reduce(
            (acc, s) => acc + s.max_players,
            0,
        );
        const labelFont = buildCanvasFont(
            CANVAS_FONT.size.base,
            CANVAS_FONT.weight.normal,
            'sans',
        );
        const valueFont = buildCanvasFont(
            CANVAS_FONT.size.base,
            CANVAS_FONT.weight.bold,
            'mono',
        );
        return [
            {
                text: `${this.serverList.length}`,
                color: CANVAS_COLORS.TEXT,
                font: valueFont,
            },
            {
                text: ' 节点  ·  ',
                color: CANVAS_COLORS.TEXT_MUTED,
                font: labelFont,
            },
            {
                text: `${totalPlayers}/${totalCapacity}`,
                color: getCountColor(totalPlayers, totalCapacity),
                font: valueFont,
            },
            {
                text: ' 在线',
                color: CANVAS_COLORS.TEXT_MUTED,
                font: labelFont,
            },
        ];
    }

    private cardHeight(): number {
        return CARD_PAD_Y + NAME_H + NAME_TO_META_GAP + META_H + CARD_PAD_Y;
    }

    /**
     * 测量阶段: 计算画布宽高(含左侧遥测轨宽度, clamp 到 [560, 880])。
     */
    private prepare() {
        const tmp = createCanvas(1, 1);
        const ctx = tmp.getContext('2d');

        // (1) 卡片内容最大宽(名称行 + 状态标签 / 元信息行 + 内联占用条)
        let cardContentW = 0;
        const badgeFont = buildCanvasFont(
            CANVAS_FONT.size.xs,
            CANVAS_FONT.weight.bold,
            'mono',
        );
        this.serverList.forEach((s) => {
            ctx.font = buildCanvasFont(CANVAS_FONT.size.lg, 'bold', 'sans');
            const nameW = ctx.measureText(s.name).width;
            ctx.font = badgeFont;
            const badgeW = ctx.measureText(this.getStatusBadge(s).text).width;
            cardContentW = Math.max(cardContentW, nameW + 24 + badgeW + 16);

            const metaW = measureSegmentsWidth(ctx, this.buildMetaSegments(s));
            cardContentW = Math.max(
                cardContentW,
                metaW + META_BAR_GAP + OCC_BAR_W,
            );
        });

        // (2) 估算 footer 宽(renderFooter 写入 this.totalFooter; 禁用时为空)
        this.renderFooter(ctx);
        ctx.font = buildCanvasFont(CANVAS_FONT.size.xs);
        const footerW = this.totalFooter
            ? ctx.measureText(this.totalFooter).width
            : 0;

        // (3) 标题宽 / 离线区块宽
        const titleStatW = measureSegmentsWidth(
            ctx,
            this.buildTitleStatSegments(),
        );
        ctx.font = buildCanvasFont(CANVAS_FONT.size['2xl'], 'bold', 'sans');
        const titleLeftW = ctx.measureText(TITLE_TEXT).width;
        ctx.font = buildCanvasFont(9, CANVAS_FONT.weight.bold, 'mono');
        const eyebrowW = 20 + ctx.measureText(EYEBROW_TEXT).width;
        const titleW = Math.max(eyebrowW, titleLeftW + TITLE_GAP + titleStatW);

        let offlineW = 0;
        if (this.historicalServers.length > 0) {
            ctx.font = buildCanvasFont(CANVAS_FONT.size.lg, 'bold', 'sans');
            offlineW = ctx.measureText(HISTORY_SECTION_TITLE).width + 110;
            this.historicalServers.forEach((s) => {
                offlineW = Math.max(
                    offlineW,
                    measureSegmentsWidth(ctx, this.buildOfflineSegments(s)) +
                        28,
                );
            });
        }

        // (4) 整图宽高(计入左侧遥测轨 CONTENT_X 与右边距 PAD)
        const naturalW = Math.max(
            CONTENT_X + titleW + PAD,
            CONTENT_X + cardContentW + CARD_PAD_X * 2 + PAD,
            CONTENT_X + offlineW + PAD,
            20 + footerW,
        );
        this.renderWidth = clampCanvasWidth(naturalW);
        this.renderHeight = this.computeHeight();
    }

    private computeHeight(): number {
        let h = PAD + TITLE_H;

        this.serverList.forEach((_, i) => {
            h += this.cardHeight();
            if (i < this.serverList.length - 1) {
                h += CARD_GAP;
            }
        });

        if (this.serverList.length > 0) {
            h += SECTION_GAP;
        }

        if (this.historicalServers.length > 0) {
            h +=
                SECTION_HEADER_H +
                this.historicalServers.length * OFFLINE_ROW_H +
                OFFLINE_PAD_Y * 2 +
                SECTION_GAP;
        }

        h += FOOTER_H;
        return Math.ceil(h);
    }

    private renderTitle(ctx: Canvas2DContext, y: number): number {
        const areaW = this.renderWidth - CONTENT_X - PAD;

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

        // 右侧统计分段(与主标题按 alphabetic baseline 对齐)
        ctx.textBaseline = 'alphabetic';
        const titleMetrics = ctx.measureText(TITLE_TEXT);
        const titleBaselineY = titleTopY + titleMetrics.emHeightAscent;
        drawSegments(
            ctx,
            this.renderWidth - PAD,
            titleBaselineY,
            this.buildTitleStatSegments(),
            'right',
        );

        // 底部分隔线 + 左侧琥珀金高亮段
        const dividerY = y + 60;
        ctx.fillStyle = CANVAS_COLORS.BORDER_WEAK;
        ctx.fillRect(CONTENT_X, dividerY, areaW, 1);
        ctx.fillStyle = CANVAS_COLORS.AMBER_500;
        ctx.fillRect(CONTENT_X, dividerY - 0.5, 64, 2);

        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        return y + TITLE_H;
    }

    private renderServerCards(ctx: Canvas2DContext, y: number): number {
        const cardX = CONTENT_X;
        const cardW = this.renderWidth - CONTENT_X - PAD;
        const contentW = cardW - CARD_PAD_X * 2;
        const cardH = this.cardHeight();
        const badgeFont = buildCanvasFont(
            CANVAS_FONT.size.xs,
            CANVAS_FONT.weight.bold,
            'mono',
        );

        this.serverList.forEach((server, i) => {
            const accent = this.serverAccentColor(server);
            const countColor = getCountColor(
                server.current_players,
                server.max_players,
            );

            // 切角装甲板卡片 + 钛灰描边 + 阴影
            renderCard(ctx, cardX, y, cardW, cardH, {
                radius: CANVAS_CHAMFER.sm,
            });
            this.drawLeftAccentBar(
                ctx,
                cardX,
                y,
                cardW,
                cardH,
                CANVAS_CHAMFER.sm,
                accent,
                3,
            );

            // 右上角切角状态标签
            const badge = this.getStatusBadge(server);
            ctx.font = badgeFont;
            const badgeTextW = ctx.measureText(badge.text).width;
            const badgeW = Math.ceil(badgeTextW + 16);
            const badgeH = 20;
            const badgeX = cardX + cardW - CARD_PAD_X - badgeW;
            const nameMidY = y + CARD_PAD_Y + NAME_H / 2;
            const badgeY = nameMidY - badgeH / 2;

            chamferRectPath(ctx, badgeX, badgeY, badgeW, badgeH, 4);
            ctx.fillStyle = colorWithAlpha(badge.color, 0.14);
            ctx.fill();
            ctx.lineWidth = 1;
            ctx.strokeStyle = colorWithAlpha(badge.color, 0.45);
            ctx.stroke();

            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = badge.color;
            ctx.fillText(badge.text, badgeX + badgeW / 2, nameMidY);

            // 名称行(避让右上角标签)
            const nameMaxW = Math.max(80, contentW - badgeW - 12);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.font = buildCanvasFont(CANVAS_FONT.size.lg, 'bold', 'sans');
            ctx.fillStyle = CANVAS_COLORS.TEXT;
            ctx.fillText(
                truncate(ctx, server.name, nameMaxW),
                cardX + CARD_PAD_X,
                nameMidY,
            );

            // 元信息行 + 右侧内联占用进度条
            const metaMidY =
                y + CARD_PAD_Y + NAME_H + NAME_TO_META_GAP + META_H / 2;
            const metaSegments = this.buildMetaSegments(server);
            const metaW = measureSegmentsWidth(ctx, metaSegments);

            drawSegmentsAlphabeticCentered(
                ctx,
                cardX + CARD_PAD_X,
                metaMidY,
                metaSegments,
                'left',
                buildCanvasFont(
                    CANVAS_FONT.size.lg,
                    CANVAS_FONT.weight.bold,
                    'mono',
                ),
                '0/20',
            );

            if (metaW + META_BAR_GAP + OCC_BAR_W <= contentW) {
                const barX = cardX + cardW - CARD_PAD_X - OCC_BAR_W;
                const barY = metaMidY - OCC_BAR_H / 2;

                ctx.fillStyle = CANVAS_COLORS.BG_OVERLAY_WEAK;
                ctx.fillRect(barX, barY, OCC_BAR_W, OCC_BAR_H);
                ctx.strokeStyle = CANVAS_COLORS.LINE_WEAK;
                ctx.lineWidth = 1;
                ctx.strokeRect(barX, barY, OCC_BAR_W, OCC_BAR_H);

                const ratio =
                    server.max_players > 0
                        ? Math.min(
                              1,
                              Math.max(
                                  0,
                                  server.current_players / server.max_players,
                              ),
                          )
                        : 0;
                if (ratio > 0) {
                    const fillW = Math.max(3, Math.round(OCC_BAR_W * ratio));
                    ctx.fillStyle = countColor;
                    ctx.fillRect(barX, barY, fillW, OCC_BAR_H);
                }
            }

            y += cardH;
            if (i < this.serverList.length - 1) {
                y += CARD_GAP;
            }
        });

        if (this.serverList.length > 0) {
            y += SECTION_GAP;
        }
        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        return y;
    }

    private renderOfflineSection(ctx: Canvas2DContext, y: number): number {
        const count = this.historicalServers.length;
        if (count === 0) {
            return y;
        }

        const areaW = this.renderWidth - CONTENT_X - PAD;

        y = renderSectionHeader(
            ctx,
            y,
            HISTORY_SECTION_TITLE,
            `${count} OFFLINE`,
            {
                x: CONTENT_X,
                rightX: this.renderWidth - PAD,
                height: SECTION_HEADER_H,
            },
        );

        const bannerH = count * OFFLINE_ROW_H + OFFLINE_PAD_Y * 2;
        chamferRectPath(
            ctx,
            CONTENT_X,
            y,
            areaW,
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
            areaW,
            bannerH,
            CANVAS_CHAMFER.sm,
            CANVAS_COLORS.DANGER,
            3,
        );

        ctx.save();
        ctx.beginPath();
        ctx.rect(CONTENT_X, y, Math.max(0, areaW - 12), bannerH);
        ctx.clip();
        ctx.textBaseline = 'middle';
        this.historicalServers.forEach((server, i) => {
            const rowY = y + OFFLINE_PAD_Y + i * OFFLINE_ROW_H;
            const midY = rowY + OFFLINE_ROW_H / 2;
            drawSegments(
                ctx,
                CONTENT_X + 14,
                midY,
                this.buildOfflineSegments(server),
                'left',
            );
        });
        ctx.restore();

        y += bannerH + SECTION_GAP;
        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        return y;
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

    protected getFooterLeftOffset(): number {
        return CONTENT_X;
    }

    protected paint(ctx: Canvas2DContext): number {
        renderTelemetryRail(
            ctx,
            this.renderHeight,
            'RWR.LIST // #s',
            'ACTIVE NODES',
        );

        let y = PAD;
        y = this.renderTitle(ctx, y);
        y = this.renderServerCards(ctx, y);
        y = this.renderOfflineSection(ctx, y);
        return y;
    }
}
