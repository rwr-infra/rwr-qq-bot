import { Canvas2DContext, ImageLike } from '../../../services/canvasBackend';
import { buildCanvasFont, CANVAS_FONT } from '../../../services/canvasFonts';
import {
    chamferRectPath,
    roundRectPath,
    truncate,
} from '../../../services/canvasHelpers';
import { renderEmptyCard } from '../../../services/canvasLayout';
import {
    CANVAS_CHAMFER,
    CANVAS_COLORS,
    CANVAS_SPACE,
} from '../../../services/canvasTheme';
import { ITDollSkinDataItem } from '../types/types';
import { SKIN_IMG_SIZE } from './assets';

export const SKIN_GRID_COLS = 3;
export const SKIN_CELL_W = 166; // 150 图 + 8*2 内边距
const CELL_PAD = CANVAS_SPACE[2];
const NAME_ROW_H = 24;
const ID_ROW_H = 20;
export const SKIN_CELL_H =
    CELL_PAD + SKIN_IMG_SIZE + NAME_ROW_H + ID_ROW_H + CELL_PAD; // 150 图 + 名称行 + ID 行 + 上下留白 = 210
export const SKIN_GRID_GAP = CANVAS_SPACE[3];
export const SKIN_GRID_W =
    SKIN_GRID_COLS * SKIN_CELL_W + (SKIN_GRID_COLS - 1) * SKIN_GRID_GAP; // 522

const EMPTY_HINT_H = 40;
const TAG_BADGE_H = 16;
const TAG_BADGE_PAD_X = 6;

export interface SkinGridItem {
    seq: number;
    title: string;
    value: string;
    pic?: string;
    /** 含动态立绘资源时置为 true */
    hasAnime?: boolean;
}

const resolveSkinTag = (
    item: SkinGridItem,
): { label: string; color: string } | null => {
    if (/mod/i.test(item.value) || /心智升级|改造/.test(item.title)) {
        return { label: 'MOD', color: CANVAS_COLORS.AMBER_500 };
    }
    if (item.hasAnime || /l2d|live2d|动态/i.test(item.title)) {
        return { label: 'L2D', color: CANVAS_COLORS.INFO };
    }
    return null;
};

/**
 * 从皮肤记录构建网格项(沿用旧过滤规则: image/index/title/value 必须齐全)。
 */
export const buildSkinGridItems = (
    skins: ITDollSkinDataItem | undefined,
): SkinGridItem[] => {
    if (!skins?.length) {
        return [];
    }

    return skins
        .filter((skin) =>
            Boolean(
                skin &&
                    skin.image &&
                    skin.index !== undefined &&
                    skin.title &&
                    skin.value,
            ),
        )
        .map((skin) => {
            const rawAnime = skin.image?.anime;
            const isAnime = Boolean(
                rawAnime && rawAnime !== '0' && rawAnime !== 'false',
            );
            return {
                seq: skin.index + 1,
                title: skin.title,
                value: skin.value,
                pic: skin.image?.pic,
                ...(isAnime ? { hasAnime: true } : {}),
            };
        });
};

/** 网格总高(纯算式, 可单测); 0 项返回占位行高 */
export const measureSkinGridHeight = (itemCount: number): number => {
    if (itemCount <= 0) {
        return EMPTY_HINT_H;
    }
    const rows = Math.ceil(itemCount / SKIN_GRID_COLS);
    return rows * SKIN_CELL_H + (rows - 1) * SKIN_GRID_GAP;
};

/**
 * 在 (x, y) 绘制 3 列皮肤网格, 返回网格底部 y。
 */
export const drawSkinGrid = (
    ctx: Canvas2DContext,
    x: number,
    y: number,
    items: SkinGridItem[],
    imgMap: Map<string, ImageLike>,
): number => {
    if (items.length === 0) {
        renderEmptyCard(ctx, x, y, SKIN_GRID_W, EMPTY_HINT_H, '暂无皮肤数据');
        return y + EMPTY_HINT_H;
    }

    items.forEach((item, i) => {
        const col = i % SKIN_GRID_COLS;
        const row = Math.floor(i / SKIN_GRID_COLS);
        const cellX = x + col * (SKIN_CELL_W + SKIN_GRID_GAP);
        const cellY = y + row * (SKIN_CELL_H + SKIN_GRID_GAP);

        const tag = resolveSkinTag(item);

        // 格子面板(方案 07 切角装甲板 + 钛灰描边, MOD/L2D 皮肤使用强调边框)
        ctx.save();
        chamferRectPath(
            ctx,
            cellX,
            cellY,
            SKIN_CELL_W,
            SKIN_CELL_H,
            CANVAS_CHAMFER.md,
        );
        ctx.fillStyle = CANVAS_COLORS.BG_OVERLAY;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = tag ? CANVAS_COLORS.BORDER_ACCENT : CANVAS_COLORS.BORDER;
        ctx.stroke();
        ctx.restore();

        // 皮肤图(缺图画切角占位框)
        const imgX = cellX + CELL_PAD;
        const imgY = cellY + CELL_PAD;
        const img = imgMap.get(item.value);
        if (img) {
            ctx.save();
            chamferRectPath(
                ctx,
                imgX,
                imgY,
                SKIN_IMG_SIZE,
                SKIN_IMG_SIZE,
                CANVAS_CHAMFER.sm,
            );
            ctx.clip();
            ctx.drawImage(img, imgX, imgY, SKIN_IMG_SIZE, SKIN_IMG_SIZE);
            ctx.restore();
        } else {
            ctx.save();
            chamferRectPath(
                ctx,
                imgX,
                imgY,
                SKIN_IMG_SIZE,
                SKIN_IMG_SIZE,
                CANVAS_CHAMFER.sm,
            );
            ctx.fillStyle = CANVAS_COLORS.BG_OVERLAY_WEAK;
            ctx.fill();
            ctx.lineWidth = 1;
            ctx.strokeStyle = CANVAS_COLORS.BORDER_WEAK;
            ctx.stroke();
            ctx.restore();

            ctx.font = buildCanvasFont(
                CANVAS_FONT.size.sm,
                CANVAS_FONT.weight.normal,
                'sans',
            );
            ctx.fillStyle = CANVAS_COLORS.TEXT_MUTED;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(
                '加载失败',
                imgX + SKIN_IMG_SIZE / 2,
                imgY + SKIN_IMG_SIZE / 2,
            );
        }

        // 角标徽章 pill(MOD 琥珀金 / L2D 战术青)
        if (tag) {
            ctx.font = buildCanvasFont(
                CANVAS_FONT.size.xs,
                CANVAS_FONT.weight.bold,
                'mono',
            );
            const badgeW = ctx.measureText(tag.label).width + TAG_BADGE_PAD_X * 2;
            const badgeX = imgX + SKIN_IMG_SIZE - badgeW - 5;
            const badgeY = imgY + 5;
            ctx.save();
            roundRectPath(ctx, badgeX, badgeY, badgeW, TAG_BADGE_H, 3);
            ctx.fillStyle = CANVAS_COLORS.LABEL_BG;
            ctx.fill();
            ctx.lineWidth = 1;
            ctx.strokeStyle = tag.color;
            ctx.stroke();
            ctx.restore();

            ctx.fillStyle = tag.color;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(
                tag.label,
                badgeX + badgeW / 2,
                badgeY + TAG_BADGE_H / 2 + 0.5,
            );
        }

        // 名称行: <序号>. <名称>
        const textMaxWidth = SKIN_CELL_W - CELL_PAD * 2;
        ctx.font = buildCanvasFont(
            CANVAS_FONT.size.sm,
            CANVAS_FONT.weight.bold,
            'sans',
        );
        ctx.fillStyle = CANVAS_COLORS.TEXT;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(
            truncate(ctx, `${item.seq}. ${item.title}`, textMaxWidth),
            imgX,
            cellY + CELL_PAD + SKIN_IMG_SIZE + NAME_ROW_H / 2,
        );

        // ID 行: 皮肤编号(高亮, 供玩家在游戏内/wiki 核对)
        ctx.font = buildCanvasFont(
            CANVAS_FONT.size.xs,
            CANVAS_FONT.weight.normal,
            'mono',
        );
        ctx.fillStyle = CANVAS_COLORS.VALUE;
        ctx.fillText(
            truncate(ctx, `ID: ${item.value}`, textMaxWidth),
            imgX,
            cellY + CELL_PAD + SKIN_IMG_SIZE + NAME_ROW_H + ID_ROW_H / 2,
        );
    });

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    return y + measureSkinGridHeight(items.length);
};
