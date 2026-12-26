import { createCanvas, Canvas2DContext } from '../../../services/canvasBackend';
import { HistoricalServerItem, OnlineServerItem } from '../types/types';
import {
    formatMapDuration,
    getCountColor,
    getMapShortName,
    getPlayersInServer,
} from '../utils/utils';
import { BaseCanvas, CanvasSize } from '../../../services/baseCanvas';
import { buildCanvasFont, CANVAS_FONT } from '../../../services/canvasFonts';
import {
    chamferRectPath,
    colorWithAlpha,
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
    drawInkCenteredText,
    drawSegmentedLoadBar,
    getSegmentedLoadBarWidth,
    measureMiniTagWidth,
    renderCard,
    renderEmptyCard,
    renderMapPlate,
    renderMiniTag,
    renderOfflineAlertBar,
    renderSectionHeader,
    renderTacticalHeader,
    renderTelemetryRail,
    renderTelemetryStrip,
    TELEMETRY_STRIP_H,
} from '../../../services/canvasLayout';

const MODERATOR_BADGE_DEFAULT = '⭐';

// ============================================================================
// 布局常量 — Iteration 02 Personnel Roster HUD (G&K Cyber Tactical v2)
// ============================================================================
const PAD = CANVAS_SPACE[6]; // 24
const CONTENT_X = CANVAS_RAIL_W + CANVAS_SPACE[5]; // 28 + 20 = 48
const CONTENT_W = CANVAS_MAX_WIDTH - CONTENT_X - PAD; // 880 - 48 - 24 = 808

const TACTICAL_HEADER_H = 88;
const HEADER_SECTION_GAP = CANVAS_SPACE[4]; // 16
const STRIP_TO_BODY_GAP = CANVAS_SPACE[4]; // 16
const SECTION_GAP = CANVAS_SPACE[4]; // 16
const SECTION_HEADER_H = 34;

const CARD_GAP = CANVAS_SPACE[3]; // 12
const CARD_PAD_X = CANVAS_SPACE[4]; // 16
const CARD_PAD_Y = 13;
const CARD_HEADER_H = 30;
const HEADER_TO_GRID_GAP = 11;
const CARD_ACCENT_BAR_W = 4;

const ROSTER_COLS = 4;
const ROSTER_GAP_X = 6;
const ROSTER_GAP_Y = 6;
const ROSTER_TAG_H = 26;
const ROSTER_CUT = 4;
const MOD_BADGE_W = 30;
const MOD_BADGE_H = 15;
const PLATE_PAD_L = 9;
const PLATE_PAD_R = 9;
const MOD_BADGE_GAP = 6;
const MOD_BADGE_PAD_R = 6;

const NORMAL_PLAYER_FONT = buildCanvasFont(
    CANVAS_FONT.size.sm,
    CANVAS_FONT.weight.normal,
    'mono',
);
const MOD_PLAYER_FONT = buildCanvasFont(
    CANVAS_FONT.size.sm,
    CANVAS_FONT.weight.bold,
    'mono',
);

const STANDBY_ROW_H = 34;
const STANDBY_ROW_GAP = 6;

const OFFLINE_ROW_H = 30;
const OFFLINE_ROW_GAP = 6;

const EMPTY_CARD_H = 64;
const FOOTER_H = 40;

const RAIL_TOP_LABEL = 'RWR.SQUAD // #p';
const RAIL_BOTTOM_LABEL = 'ROSTER LIVE';
const EYEBROW_TEXT = 'ONLINE PERSONNEL // ROSTER';
const TITLE_TEXT = '在线玩家分布';
const STANDBY_SECTION_TITLE = '空闲待命节点';
const HISTORY_SECTION_TITLE = '近5分钟离线服务器';
const EMPTY_SERVER_TEXT = '暂无在线服务器';

interface RosterPlate {
    name: string;
    isMod: boolean;
    col: number;
    span: number;
}

interface RosterEntry {
    nodeCode: string;
    server: OnlineServerItem;
    players: string[];
    plateRows: RosterPlate[][];
    modCount: number;
    mapShort: string;
    duration: string;
}

interface StandbyEntry {
    nodeCode: string;
    server: OnlineServerItem;
    mapShort: string;
}


/**
 * 玩家分布画布 — Iteration 02 Personnel Roster HUD (880px 固定宽):
 *   左侧 28px 竖排遥测轨 + 战术眉标页头 + 4 格单行微遥测摘要条 +
 *   活跃服务器 4 列等宽铭牌花名册卡 + 空服待命紧凑流式芯片 + 绯红左色标离线警示条
 */
export class PlayersCanvas extends BaseCanvas {
    serverList: OnlineServerItem[];
    historicalServers: HistoricalServerItem[];
    fileName: string;
    moderators: string[];
    moderatorBadge: string;
    mapStartedAtMap: Map<string, number | null>;

    // render params data
    renderWidth = 0;
    renderHeight = 0;
    totalFooter = '';

    private occupiedEntries: RosterEntry[] = [];
    private standbyEntries: StandbyEntry[] = [];
    private totalPlayers = 0;
    private totalCap = 0;
    private totalMods = 0;

    constructor(
        serverList: OnlineServerItem[],
        historicalServers: HistoricalServerItem[],
        fileName: string,
        mapStartedAtMap: Map<string, number | null> = new Map(),
        moderators?: string[],
        moderatorBadge?: string,
    ) {
        super();
        this.serverList = serverList;
        this.historicalServers = historicalServers;
        this.fileName = fileName;
        this.mapStartedAtMap = mapStartedAtMap;
        this.moderators = moderators ?? [];
        this.moderatorBadge = moderatorBadge ?? MODERATOR_BADGE_DEFAULT;
    }

    protected override getFooterLeftOffset(): number {
        return CONTENT_X;
    }

    private isModerator(playerName: string): boolean {
        return this.moderators.some(
            (m) => m.toUpperCase() === playerName.toUpperCase(),
        );
    }

    private serverKey(server: OnlineServerItem): string {
        return `${server.address}:${server.port}`;
    }

    private formatAgo(lastSeenAt: number): string {
        const elapsedMin = Math.max(
            0,
            Math.ceil((Date.now() - lastSeenAt) / 60000),
        );
        return `${elapsedMin}分钟前`;
    }


    /**
     * 自适应 4 轨跨列排版: 短 ID 保持 1 轨(4列)，长 ID 自动跨 2/3/4 轨避免被过早截断。
     */
    private layoutRosterPlates(
        ctx: Canvas2DContext,
        players: string[],
    ): RosterPlate[][] {
        const cardInnerW = CONTENT_W - CARD_PAD_X * 2;
        const trackW =
            (cardInnerW - ROSTER_GAP_X * (ROSTER_COLS - 1)) / ROSTER_COLS;
        const rows: RosterPlate[][] = [];
        let curRow: RosterPlate[] = [];
        let curCol = 0;

        for (const name of players) {
            const isMod = this.isModerator(name);
            const display = isMod ? `${this.moderatorBadge} ${name}` : name;
            const chromeW = isMod
                ? PLATE_PAD_L + MOD_BADGE_GAP + MOD_BADGE_W + MOD_BADGE_PAD_R
                : PLATE_PAD_L + PLATE_PAD_R;
            ctx.font = isMod ? MOD_PLAYER_FONT : NORMAL_PLAYER_FONT;
            const neededW = ctx.measureText(display).width + chromeW;

            let span = 1;
            while (
                span < ROSTER_COLS &&
                span * trackW + (span - 1) * ROSTER_GAP_X < neededW
            ) {
                span++;
            }

            if (curRow.length > 0 && curCol + span > ROSTER_COLS) {
                rows.push(curRow);
                curRow = [];
                curCol = 0;
            }

            curRow.push({ name, isMod, col: curCol, span });
            curCol += span;
            if (curCol >= ROSTER_COLS) {
                rows.push(curRow);
                curRow = [];
                curCol = 0;
            }
        }
        if (curRow.length > 0) {
            rows.push(curRow);
        }
        return rows;
    }

    private rosterCardHeight(rowCount: number): number {
        const effectiveRows = Math.max(1, rowCount);
        const gridH =
            effectiveRows * ROSTER_TAG_H + (effectiveRows - 1) * ROSTER_GAP_Y;
        return (
            CARD_PAD_Y +
            CARD_HEADER_H +
            HEADER_TO_GRID_GAP +
            gridH +
            CARD_PAD_Y
        );
    }

    private drawClippedLeftBar(
        ctx: Canvas2DContext,
        x: number,
        y: number,
        w: number,
        h: number,
        cut: number,
        color: string,
        barW: number,
    ): void {
        ctx.save();
        chamferRectPath(ctx, x, y, w, h, cut);
        ctx.clip();
        ctx.fillStyle = color;
        ctx.fillRect(x, y, barW, h);
        ctx.restore();
    }


    /**
     * 测量阶段: 分类活跃/待命节点、汇总人数与管理员、预计算待命芯片换行及画布尺寸。
     * measure 与 paint 复用同一状态缓存, 保证高度逐像素精确一致。
     */
    private prepare(): void {
        const tmp = createCanvas(1, 1);
        const ctx = tmp.getContext('2d');

        const occupied: RosterEntry[] = [];
        const standby: StandbyEntry[] = [];
        let totalPlayers = 0;
        let totalCap = 0;
        let totalMods = 0;

        this.serverList.forEach((server, idx) => {
            const nodeCode = `SRV-${String(idx + 1).padStart(2, '0')}`;
            const mapShort = getMapShortName(server.map_id);
            const players = getPlayersInServer(server);
            totalPlayers += server.current_players;
            totalCap += server.max_players;

            if (server.current_players > 0 || players.length > 0) {
                const modCount = players.reduce(
                    (acc, name) => acc + (this.isModerator(name) ? 1 : 0),
                    0,
                );
                totalMods += modCount;
                const duration = formatMapDuration(
                    this.mapStartedAtMap.get(this.serverKey(server)) ?? null,
                );
                occupied.push({
                    nodeCode,
                    server,
                    players,
                    plateRows:
                        players.length > 0
                            ? this.layoutRosterPlates(ctx, players)
                            : [],
                    modCount,
                    mapShort,
                    duration,
                });
            } else {
                standby.push({
                    nodeCode,
                    server,
                    mapShort,
                });
            }
        });

        this.occupiedEntries = occupied;
        this.standbyEntries = standby;
        this.totalPlayers = totalPlayers;
        this.totalCap = totalCap;
        this.totalMods = totalMods;

        const footerW = this.estimateFooterWidth(ctx);
        this.renderWidth = Math.max(CANVAS_MAX_WIDTH, footerW);
        this.renderHeight = this.computeHeight();
    }

    private computeHeight(): number {
        let y = PAD;
        y += TACTICAL_HEADER_H + HEADER_SECTION_GAP;
        y += TELEMETRY_STRIP_H + STRIP_TO_BODY_GAP;

        if (this.serverList.length === 0) {
            y += EMPTY_CARD_H + SECTION_GAP;
        } else {
            if (this.occupiedEntries.length > 0) {
                this.occupiedEntries.forEach((entry, i) => {
                    y += this.rosterCardHeight(entry.plateRows.length);
                    if (i < this.occupiedEntries.length - 1) {
                        y += CARD_GAP;
                    }
                });
                y += SECTION_GAP;
            }

            if (this.standbyEntries.length > 0) {
                const count = this.standbyEntries.length;
                y += SECTION_HEADER_H;
                y += count * STANDBY_ROW_H + (count - 1) * STANDBY_ROW_GAP;
                y += SECTION_GAP;
            }
        }

        if (this.historicalServers.length > 0) {
            const count = this.historicalServers.length;
            y += SECTION_HEADER_H;
            y += count * OFFLINE_ROW_H + (count - 1) * OFFLINE_ROW_GAP;
            y += SECTION_GAP;
        }

        return Math.ceil(y + FOOTER_H);
    }

    private renderHeader(ctx: Canvas2DContext, y: number): number {
        const subLabelFont = buildCanvasFont(
            CANVAS_FONT.size.sm,
            CANVAS_FONT.weight.normal,
            'sans',
        );
        const subValueFont = buildCanvasFont(
            CANVAS_FONT.size.sm,
            CANVAS_FONT.weight.bold,
            'mono',
        );
        const statusColor =
            this.totalPlayers > 0
                ? CANVAS_COLORS.SUCCESS
                : CANVAS_COLORS.TEXT_MUTED;

        const subtitleSegments: TextSegment[] = [
            { text: '活跃 ', color: CANVAS_COLORS.TEXT_MUTED, font: subLabelFont },
            {
                text: `${this.occupiedEntries.length} / ${this.serverList.length}`,
                color: CANVAS_COLORS.TEXT,
                font: subValueFont,
            },
            {
                text: ' 节点  ·  在线 ',
                color: CANVAS_COLORS.TEXT_MUTED,
                font: subLabelFont,
            },
            {
                text: `${this.totalPlayers} / ${this.totalCap}`,
                color: statusColor,
                font: subValueFont,
            },
            {
                text: '  ·  在场管理 ',
                color: CANVAS_COLORS.TEXT_MUTED,
                font: subLabelFont,
            },
            {
                text: `${this.totalMods}`,
                color:
                    this.totalMods > 0
                        ? CANVAS_COLORS.AMBER_400
                        : CANVAS_COLORS.TEXT_MUTED,
                font: subValueFont,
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
                title: 'LIVE ROSTER',
                valueSegments: [
                    {
                        text: `● ${this.totalPlayers} ONLINE`,
                        color: statusColor,
                        font: buildCanvasFont(
                            CANVAS_FONT.size.sm,
                            CANVAS_FONT.weight.bold,
                            'mono',
                        ),
                    },
                ],
                accentColor: statusColor,
            },
            height: TACTICAL_HEADER_H,
            sectionGap: HEADER_SECTION_GAP,
        });
    }

    private renderSummaryStrip(ctx: Canvas2DContext, y: number): number {
        const nextY = renderTelemetryStrip(ctx, CONTENT_X, y, CONTENT_W, [
            {
                label: '在线节点',
                value: `${this.serverList.length}`,
                valueColor: CANVAS_COLORS.TEXT,
            },
            {
                label: '在场玩家',
                value: `${this.totalPlayers} / ${this.totalCap}`,
                valueColor:
                    this.totalPlayers > 0
                        ? CANVAS_COLORS.SUCCESS
                        : CANVAS_COLORS.TEXT_MUTED,
            },
            {
                label: '管理员',
                value: `${this.moderatorBadge} ${this.totalMods}`,
                valueColor: CANVAS_COLORS.AMBER_500,
            },
            {
                label: '空服待命',
                value: `${this.standbyEntries.length}`,
                valueColor:
                    this.standbyEntries.length > 0
                        ? CANVAS_COLORS.WARM_200
                        : CANVAS_COLORS.TEXT_MUTED,
            },
        ]);
        return nextY + STRIP_TO_BODY_GAP;
    }

    private renderPlayerPlate(
        ctx: Canvas2DContext,
        x: number,
        y: number,
        w: number,
        h: number,
        playerName: string,
    ): void {
        const isMod = this.isModerator(playerName);
        const accentColor = isMod
            ? CANVAS_COLORS.AMBER_500
            : CANVAS_COLORS.INFO;
        const bgColor = isMod
            ? colorWithAlpha(CANVAS_COLORS.AMBER_500, 0.14)
            : colorWithAlpha(CANVAS_COLORS.INFO, 0.08);
        const borderColor = isMod
            ? colorWithAlpha(CANVAS_COLORS.AMBER_500, 0.55)
            : colorWithAlpha(CANVAS_COLORS.INFO, 0.22);

        ctx.save();
        chamferRectPath(ctx, x, y, w, h, ROSTER_CUT);
        ctx.fillStyle = bgColor;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = borderColor;
        ctx.stroke();

        // 左侧 2px 语义竖条(裁剪至切角路径)
        this.drawClippedLeftBar(ctx, x, y, w, h, ROSTER_CUT, accentColor, 2);

        const midY = y + h / 2;
        const textX = x + PLATE_PAD_L;

        if (isMod) {
            const badgeX = x + w - MOD_BADGE_W - MOD_BADGE_PAD_R;
            const badgeY = y + (h - MOD_BADGE_H) / 2;
            const maxNameW = Math.max(24, badgeX - textX - MOD_BADGE_GAP);

            ctx.font = MOD_PLAYER_FONT;
            ctx.fillStyle = CANVAS_COLORS.AMBER_400;
            ctx.textAlign = 'left';
            drawInkCenteredText(
                ctx,
                truncate(ctx, `${this.moderatorBadge} ${playerName}`, maxNameW),
                textX,
                midY,
            );

            // 右侧实心琥珀金 MOD 微徽章
            ctx.fillStyle = CANVAS_COLORS.AMBER_500;
            ctx.fillRect(badgeX, badgeY, MOD_BADGE_W, MOD_BADGE_H);
            ctx.font = buildCanvasFont(7.5, CANVAS_FONT.weight.bold, 'mono');
            ctx.fillStyle = CANVAS_COLORS.BG;
            ctx.textAlign = 'center';
            drawInkCenteredText(
                ctx,
                'MOD',
                badgeX + MOD_BADGE_W / 2,
                badgeY + MOD_BADGE_H / 2,
            );
        } else {
            const maxNameW = Math.max(24, w - PLATE_PAD_L - PLATE_PAD_R);
            ctx.font = NORMAL_PLAYER_FONT;
            ctx.fillStyle = CANVAS_COLORS.TEXT;
            ctx.textAlign = 'left';
            drawInkCenteredText(
                ctx,
                truncate(ctx, playerName, maxNameW),
                textX,
                midY,
            );
        }
        ctx.restore();
    }

    private renderRosterCardHeader(
        ctx: Canvas2DContext,
        cardX: number,
        headerY: number,
        cardW: number,
        entry: RosterEntry,
        countColor: string,
    ): void {
        const innerLeft = cardX + CARD_PAD_X;
        const innerRight = cardX + cardW - CARD_PAD_X;
        const midY = headerY + CARD_HEADER_H / 2;

        // 三段一等公民对齐: 服务器名 | 地图铭牌 | 负载/空位
        const free = Math.max(
            0,
            entry.server.max_players - entry.server.current_players,
        );
        const slotText = free <= 0 ? 'FULL' : `剩 ${free} 空位`;
        const slotColor =
            free <= 0
                ? CANVAS_COLORS.DANGER
                : free <= 3
                  ? CANVAS_COLORS.AMBER_500
                  : CANVAS_COLORS.SUCCESS;
        const tagH = 18;
        const slotW = renderMiniTag(
            ctx,
            innerRight,
            midY - tagH / 2,
            slotText,
            slotColor,
            { height: tagH, fontPt: 8.5, align: 'right' },
        );

        const countRightX = innerRight - slotW - 10;
        const countText = `${entry.server.current_players}/${entry.server.max_players}`;
        ctx.font = buildCanvasFont(12, CANVAS_FONT.weight.bold, 'mono');
        const countW = ctx.measureText(countText).width;
        ctx.fillStyle = countColor;
        ctx.textAlign = 'right';
        drawInkCenteredText(ctx, countText, countRightX, midY);

        const barW = getSegmentedLoadBarWidth();
        const barH = 9;
        const barX = countRightX - countW - 10 - barW;
        const ratio =
            entry.server.max_players > 0
                ? entry.server.current_players / entry.server.max_players
                : 0;
        drawSegmentedLoadBar(ctx, barX, midY - barH / 2, ratio, countColor, {
            segH: barH,
        });

        // 一等公民地图铭牌(右对齐至负载区前, 与服务器名和负载同级)
        const mapRightX = barX - 14;
        const mapW = renderMapPlate(ctx, mapRightX, midY, entry.mapShort || '-', {
            duration: entry.duration,
            maxW: 220,
            height: 26,
            fontPt: 12,
            align: 'right',
        });

        // 左侧: 节点编号 + 服务器名 + 可选 MOD 徽章
        const leftMaxX = mapRightX - mapW - 14;
        let cursorX = innerLeft;

        ctx.font = buildCanvasFont(9, CANVAS_FONT.weight.bold, 'mono');
        ctx.fillStyle = CANVAS_COLORS.AMBER_500;
        ctx.textAlign = 'left';
        drawInkCenteredText(ctx, entry.nodeCode, cursorX, midY);
        cursorX += ctx.measureText(entry.nodeCode).width + 8;

        const modText =
            entry.modCount > 0
                ? `${this.moderatorBadge} ${entry.modCount} MOD`
                : '';
        const modTotalW = modText
            ? 10 + measureMiniTagWidth(ctx, modText, 8.5)
            : 0;
        const nameBudget = Math.max(48, leftMaxX - cursorX - modTotalW);
        ctx.font = buildCanvasFont(14, CANVAS_FONT.weight.bold, 'sans');
        const truncatedName = truncate(ctx, entry.server.name, nameBudget);
        ctx.fillStyle = CANVAS_COLORS.TEXT;
        ctx.textAlign = 'left';
        drawInkCenteredText(ctx, truncatedName, cursorX, midY);
        cursorX += ctx.measureText(truncatedName).width + 10;

        if (modText && cursorX + measureMiniTagWidth(ctx, modText, 8.5) <= leftMaxX) {
            renderMiniTag(ctx, cursorX, midY - tagH / 2, modText, CANVAS_COLORS.AMBER_500, {
                height: tagH,
                fontPt: 8.5,
            });
        }
    }

    private renderOccupiedRoster(ctx: Canvas2DContext, y: number): number {
        if (this.occupiedEntries.length === 0) {
            return y;
        }

        const cardInnerW = CONTENT_W - CARD_PAD_X * 2;
        const plateW =
            (cardInnerW - ROSTER_GAP_X * (ROSTER_COLS - 1)) / ROSTER_COLS;

        this.occupiedEntries.forEach((entry, i) => {
            const cardH = this.rosterCardHeight(entry.plateRows.length);
            const countColor = getCountColor(
                entry.server.current_players,
                entry.server.max_players,
            );

            renderCard(ctx, CONTENT_X, y, CONTENT_W, cardH);
            this.drawClippedLeftBar(
                ctx,
                CONTENT_X,
                y,
                CONTENT_W,
                cardH,
                CANVAS_CHAMFER.md,
                countColor,
                CARD_ACCENT_BAR_W,
            );

            this.renderRosterCardHeader(
                ctx,
                CONTENT_X,
                y + CARD_PAD_Y,
                CONTENT_W,
                entry,
                countColor,
            );

            // 4 轨自适应跨列铭牌网格(短 ID 4 列齐排，长 ID 自动跨列完整显示)
            const gridX0 = CONTENT_X + CARD_PAD_X;
            const gridY0 = y + CARD_PAD_Y + CARD_HEADER_H + HEADER_TO_GRID_GAP;

            if (entry.plateRows.length === 0) {
                ctx.save();
                chamferRectPath(
                    ctx,
                    gridX0,
                    gridY0,
                    cardInnerW,
                    ROSTER_TAG_H,
                    ROSTER_CUT,
                );
                ctx.fillStyle = CANVAS_COLORS.BG_OVERLAY_WEAK;
                ctx.fill();
                ctx.lineWidth = 1;
                ctx.strokeStyle = CANVAS_COLORS.BORDER_WEAK;
                ctx.stroke();
                ctx.font = buildCanvasFont(
                    CANVAS_FONT.size.sm,
                    CANVAS_FONT.weight.normal,
                    'sans',
                );
                ctx.fillStyle = CANVAS_COLORS.TEXT_MUTED;
                ctx.textAlign = 'center';
                drawInkCenteredText(
                    ctx,
                    `玩家名单暂不可用（共 ${entry.server.current_players} 人在线）`,
                    gridX0 + cardInnerW / 2,
                    gridY0 + ROSTER_TAG_H / 2,
                );
                ctx.restore();
            } else {
                entry.plateRows.forEach((rowPlates, rowIdx) => {
                    const py = gridY0 + rowIdx * (ROSTER_TAG_H + ROSTER_GAP_Y);
                    for (const plate of rowPlates) {
                        const px = gridX0 + plate.col * (plateW + ROSTER_GAP_X);
                        const pw =
                            plate.span * plateW + (plate.span - 1) * ROSTER_GAP_X;
                        this.renderPlayerPlate(
                            ctx,
                            px,
                            py,
                            pw,
                            ROSTER_TAG_H,
                            plate.name,
                        );
                    }
                });
            }

            y += cardH;
            if (i < this.occupiedEntries.length - 1) {
                y += CARD_GAP;
            }
        });

        return y + SECTION_GAP;
    }

    private renderStandbySection(ctx: Canvas2DContext, y: number): number {
        if (this.standbyEntries.length === 0) {
            return y;
        }

        y = renderSectionHeader(
            ctx,
            y,
            STANDBY_SECTION_TITLE,
            `${this.standbyEntries.length} STANDBY`,
            {
                x: CONTENT_X,
                rightX: CONTENT_X + CONTENT_W,
                height: SECTION_HEADER_H,
            },
        );

        const codeFont = buildCanvasFont(9, CANVAS_FONT.weight.bold, 'mono');
        const nameFont = buildCanvasFont(12, CANVAS_FONT.weight.bold, 'sans');
        const countFont = buildCanvasFont(11, CANVAS_FONT.weight.bold, 'mono');
        const statusFont = buildCanvasFont(8.5, CANVAS_FONT.weight.bold, 'mono');

        this.standbyEntries.forEach((entry, idx) => {
            const midY = y + STANDBY_ROW_H / 2;

            ctx.save();
            chamferRectPath(
                ctx,
                CONTENT_X,
                y,
                CONTENT_W,
                STANDBY_ROW_H,
                CANVAS_CHAMFER.sm,
            );
            ctx.fillStyle = CANVAS_COLORS.BG_OVERLAY_WEAK;
            ctx.fill();
            ctx.lineWidth = 1;
            ctx.strokeStyle = CANVAS_COLORS.BORDER_WEAK;
            ctx.stroke();

            this.drawClippedLeftBar(
                ctx,
                CONTENT_X,
                y,
                CONTENT_W,
                STANDBY_ROW_H,
                CANVAS_CHAMFER.sm,
                CANVAS_COLORS.WARM_500,
                3,
            );

            // 右起列对齐: IDLE | 0/16 | 地图名(突出)
            const innerRight = CONTENT_X + CONTENT_W - CARD_PAD_X;
            ctx.textAlign = 'right';
            ctx.font = statusFont;
            ctx.fillStyle = CANVAS_COLORS.MUTED_DIMMER;
            drawInkCenteredText(ctx, 'IDLE', innerRight, midY);

            const countRightX = innerRight - 56;
            const countText = `${entry.server.current_players}/${entry.server.max_players}`;
            ctx.font = countFont;
            ctx.fillStyle = CANVAS_COLORS.WARM_300;
            drawInkCenteredText(ctx, countText, countRightX, midY);

            const mapRightX = countRightX - 72;
            const mapW = renderMapPlate(ctx, mapRightX, midY, entry.mapShort || '-', {
                maxW: 200,
                height: 22,
                fontPt: 11,
                align: 'right',
            });

            // 左侧: SRV-XX + 服务器名
            let tx = CONTENT_X + CARD_PAD_X;
            ctx.textAlign = 'left';
            ctx.font = codeFont;
            ctx.fillStyle = CANVAS_COLORS.AMBER_500;
            drawInkCenteredText(ctx, entry.nodeCode, tx, midY);
            tx += ctx.measureText(entry.nodeCode).width + 10;

            const nameMaxW = Math.max(80, mapRightX - mapW - 18 - tx);
            ctx.font = nameFont;
            ctx.fillStyle = CANVAS_COLORS.TEXT;
            drawInkCenteredText(
                ctx,
                truncate(ctx, entry.server.name, nameMaxW),
                tx,
                midY,
            );

            ctx.restore();

            y += STANDBY_ROW_H;
            if (idx < this.standbyEntries.length - 1) {
                y += STANDBY_ROW_GAP;
            }
        });

        return y + SECTION_GAP;
    }

    private renderOfflineSection(ctx: Canvas2DContext, y: number): number {
        if (this.historicalServers.length === 0) {
            return y;
        }

        y = renderSectionHeader(
            ctx,
            y,
            HISTORY_SECTION_TITLE,
            `${this.historicalServers.length} OFFLINE`,
            {
                x: CONTENT_X,
                rightX: CONTENT_X + CONTENT_W,
                height: SECTION_HEADER_H,
            },
        );

        this.historicalServers.forEach((server, idx) => {
            const mapShort = getMapShortName(server.map_id);
            renderOfflineAlertBar(
                ctx,
                CONTENT_X,
                y,
                CONTENT_W,
                OFFLINE_ROW_H,
                server.name,
                `${server.current_players}/${server.max_players} · (${mapShort})`,
                this.formatAgo(server.lastSeenAt),
            );
            y += OFFLINE_ROW_H;
            if (idx < this.historicalServers.length - 1) {
                y += OFFLINE_ROW_GAP;
            }
        });

        return y + SECTION_GAP;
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
        renderTelemetryRail(ctx, size.height, RAIL_TOP_LABEL, RAIL_BOTTOM_LABEL);

        let y = PAD;
        y = this.renderHeader(ctx, y);
        y = this.renderSummaryStrip(ctx, y);

        if (this.serverList.length === 0) {
            renderEmptyCard(
                ctx,
                CONTENT_X,
                y,
                CONTENT_W,
                EMPTY_CARD_H,
                EMPTY_SERVER_TEXT,
            );
            y += EMPTY_CARD_H + SECTION_GAP;
        } else {
            y = this.renderOccupiedRoster(ctx, y);
            y = this.renderStandbySection(ctx, y);
        }

        y = this.renderOfflineSection(ctx, y);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        return y;
    }
}
