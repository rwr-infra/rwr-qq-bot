import * as fs from 'fs';
import * as path from 'path';
import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { GlobalEnv } from '../types';
import { CanvasImgService } from './canvasImg.service';
import {
    Canvas2DContext,
    CanvasLike,
    createCanvas,
    toPngBuffer,
} from './canvasBackend';
import { buildCanvasFont } from './canvasFonts';
import { CANVAS_COLORS } from './canvasTheme';
import { asImageRenderError } from './imageRenderErrors';
import { logImageRenderError } from './imageRenderLogger';

const getFooterText = (cost: number, endTime: dayjs.Dayjs) => {
    return (
        'RWR QQ Bot' +
        `(cost=${cost}ms, render time=${endTime.format('YYYY-MM-DD HH:mm:ss.SSS')})`
    );
};

const getFixedFooterTime = () => {
    const fixed = process.env.CANVAS_FOOTER_FIXED_TIME;
    if (!fixed) {
        return null;
    }
    const parsed = dayjs(fixed);
    if (!parsed.isValid()) {
        return null;
    }
    return parsed;
};

const OUTPUT_FOLDER = 'out';

export const CN_REGEX = new RegExp('[一-龥]');

/** 画布尺寸——由子类的 measure() 计算返回 */
export interface CanvasSize {
    width: number;
    height: number;
}

/**
 * 文件写出接口——把 fs 写盘从画布逻辑中分离出来的接缝(seam)。
 * 生产用 {@link defaultCanvasFileWriter}(真实 fs)，测试可注入假实现以避免触盘。
 */
export interface CanvasFileWriter {
    write(canvas: CanvasLike, fileName: string): string;
}

/** 默认实现: 编码为 PNG 并写入 out/ 目录，带结构化错误包装 */
class FsCanvasFileWriter implements CanvasFileWriter {
    write(canvas: CanvasLike, fileName: string): string {
        let buffer: Buffer;
        try {
            buffer = toPngBuffer(canvas);
        } catch (err) {
            const wrapped = asImageRenderError(err, {
                code: 'IMAGE_ENCODE_FAILED',
                message: 'Failed to encode canvas to PNG',
                context: { scene: 'baseCanvas:encode', fileName },
            });
            logImageRenderError(wrapped);
            throw wrapped;
        }

        // recursive: 幂等建目录，并发渲染时不会因 EEXIST 抛错
        fs.mkdirSync(OUTPUT_FOLDER, { recursive: true });

        const outputPath = path.join(
            process.cwd(),
            OUTPUT_FOLDER,
            `./${fileName}`,
        );

        try {
            fs.writeFileSync(outputPath, buffer);
        } catch (err) {
            const wrapped = asImageRenderError(err, {
                code: 'IMAGE_WRITE_FAILED',
                message: 'Failed to write PNG output',
                context: { scene: 'baseCanvas:write', fileName },
            });
            logImageRenderError(wrapped);
            throw wrapped;
        }

        return outputPath;
    }
}

export const defaultCanvasFileWriter: CanvasFileWriter = new FsCanvasFileWriter();

export abstract class BaseCanvas {
    startTime?: Dayjs;

    totalFooter = '';
    renderStartY = 0;

    protected readonly fileWriter: CanvasFileWriter;

    constructor(deps?: { fileWriter?: CanvasFileWriter }) {
        this.fileWriter = deps?.fileWriter ?? defaultCanvasFileWriter;
    }

    // ------------------------------------------------------------------
    // 子类钩子(模板方法模式)
    // ------------------------------------------------------------------

    /** 计算画布宽高；可为异步(如需先加载图片素材，可在此 await 并存入实例字段) */
    protected abstract measure(): CanvasSize | Promise<CanvasSize>;

    /** 绘制内容；返回 footer 的起始 Y 坐标(即 renderStartY) */
    protected abstract paint(
        ctx: Canvas2DContext,
        size: CanvasSize,
    ): number | Promise<number>;

    /** 输出文件名 */
    protected abstract getFileName(): string;

    /** 背景填充色(renderBgImg 之前)。默认暖棕底，子类可覆盖 */
    protected getBgColor(): string {
        return CANVAS_COLORS.BG;
    }

    /** 错误上下文中的 scene 标识，默认类名 */
    protected getRenderScene(): string {
        return this.constructor.name;
    }

    /** 错误上下文中的输入摘要(可选) */
    protected getInputSummary(): string | undefined {
        return undefined;
    }

    /** 页脚左侧起始偏移(含左侧竖排遥测轨的画布覆写以对齐正文左边界) */
    protected getFooterLeftOffset(): number {
        return 24;
    }

    /** 页脚右侧留白 */
    protected getFooterRightPadding(): number {
        return 24;
    }

    /**
     * 统一的渲染生命周期(模板方法):
     * record → measure → 建画布 → 填底 + 背景图 → paint → footer → 写文件。
     * 所有子类共享此骨架，异常统一包装为 IMAGE_RENDER_FAILED。
     */
    async render(): Promise<string> {
        try {
            this.record();

            const size = await this.measure();

            const canvas = createCanvas(size.width, size.height);
            const ctx = canvas.getContext('2d');

            ctx.fillStyle = this.getBgColor();
            ctx.fillRect(0, 0, size.width, size.height);
            this.renderBgImg(ctx, size.width, size.height);

            const footerY = await this.paint(ctx, size);
            this.renderStartY = footerY;
            this.renderFooter(ctx, size.width);

            return this.writeFile(canvas, this.getFileName());
        } catch (err) {
            const wrapped = asImageRenderError(err, {
                code: 'IMAGE_RENDER_FAILED',
                message: `${this.getRenderScene()} canvas render failed`,
                context: {
                    scene: this.getRenderScene(),
                    fileName: this.getFileName(),
                    inputSummary: this.getInputSummary(),
                },
            });
            logImageRenderError(wrapped);
            throw wrapped;
        }
    }

    calcCanvasTextWidth(text: string, base: number): number {
        let countWidth = 0;
        for (let i = 0; i < text.length; ++i) {
            if (CN_REGEX.test(text[i])) {
                countWidth += base * 2;
            } else {
                countWidth += base;
            }
        }

        return countWidth;
    }

    renderBgImg(ctx: Canvas2DContext, width: number, height: number) {
        const path = (process.env as unknown as GlobalEnv).OUTPUT_BG_IMG;
        if (!path) {
            return;
        }
        const img = CanvasImgService.getInstance().getImg(path);
        if (!img) {
            return;
        }
        const imgWidth = img.width;
        const imgHeight = img.height;

        const widthRatio = width / imgWidth;
        const heightRatio = height / imgHeight;
        // 使用 cover 策略铺满整张画布, 消除黑边
        const scale = Math.max(widthRatio, heightRatio);

        const scaledWidth = imgWidth * scale;
        const scaledHeight = imgHeight * scale;
        const x = (width - scaledWidth) / 2;
        const y = (height - scaledHeight) / 2;

        ctx.drawImage(img, x, y, scaledWidth, scaledHeight);

        // 径向暗角蒙层: 中心约 46% 通透展现背景图, 边缘压暗保构图
        const cx = width / 2;
        const cy = height * 0.42;
        const outerR = Math.hypot(width, height) * 0.62;
        const hasGradient = typeof ctx.createRadialGradient === 'function';
        if (hasGradient) {
            const grad = ctx.createRadialGradient(cx, cy, Math.min(width, height) * 0.08, cx, cy, outerR);
            grad.addColorStop(0, CANVAS_COLORS.BG_IMG_OVERLAY);
            grad.addColorStop(1, CANVAS_COLORS.BG_IMG_VIGNETTE);
            ctx.fillStyle = grad;
        } else {
            ctx.fillStyle = CANVAS_COLORS.BG_IMG_OVERLAY;
        }
        ctx.fillRect(0, 0, width, height);

        // 方案 07 微弱冷曜石/琥珀金角落氛围光
        if (hasGradient) {
            const g1 = ctx.createRadialGradient(0, 0, 0, 0, 0, Math.min(width, height) * 0.72);
            g1.addColorStop(0, CANVAS_COLORS.GLOW_GOLD);
            g1.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = g1;
            ctx.fillRect(0, 0, width, height);

            const g2 = ctx.createRadialGradient(width, height, 0, width, height, Math.min(width, height) * 0.65);
            g2.addColorStop(0, CANVAS_COLORS.GLOW_CYAN);
            g2.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = g2;
            ctx.fillRect(0, 0, width, height);
        }
    }

    /** 纯估算新版战术页脚最小宽度(不产生绘制副作用, 供 measure 阶段使用) */
    protected estimateFooterWidth(context: Canvas2DContext): number {
        if (process.env.CANVAS_FOOTER_DISABLE === '1') {
            return 0;
        }
        const prevFont = context.font;
        context.font = buildCanvasFont(9, 'bold', 'mono');
        const brandW = context.measureText('RWR QQ BOT').width;
        context.font = buildCanvasFont(9, 'normal', 'mono');
        const restW = context.measureText('  //  999ms    2026-12-26 21:14:00').width;
        context.font = prevFont;
        return Math.ceil(
            this.getFooterLeftOffset() + 10 + brandW + restW + this.getFooterRightPadding(),
        );
    }

    renderFooter(context: Canvas2DContext, canvasWidth?: number) {
        if (process.env.CANVAS_FOOTER_DISABLE === '1') {
            return;
        }

        const fixedTime = getFixedFooterTime();
        const endTime = fixedTime ?? dayjs();
        const calcCost =
            fixedTime || !this.startTime
                ? 0
                : Math.max(0, endTime.diff(this.startTime));

        // 保留 totalFooter 语义供宽度估算与单元测试断言
        this.totalFooter = getFooterText(calcCost, endTime);

        const leftX = this.getFooterLeftOffset();
        const rightPad = this.getFooterRightPadding();
        const hasWidth = typeof canvasWidth === 'number' && canvasWidth > leftX + rightPad + 120;
        const lineY = this.renderStartY + 6;
        const midY = this.renderStartY + 22;

        // 顶部分隔细线
        if (hasWidth) {
            context.fillStyle = CANVAS_COLORS.BORDER_WEAK;
            context.fillRect(leftX, lineY, canvasWidth - leftX - rightPad, 1);
            context.fillStyle = CANVAS_COLORS.AMBER_500;
            context.fillRect(leftX, lineY, 24, 1);
        }

        const prevBaseline = context.textBaseline;
        context.textBaseline = 'middle';

        // 左侧: 金色小方标 + RWR QQ BOT // <cost>ms
        const brandText = 'RWR QQ BOT';
        const costText = `  //  ${calcCost}ms`;
        const timeText = endTime.format('YYYY-MM-DD HH:mm:ss');

        context.fillStyle = CANVAS_COLORS.AMBER_500;
        context.fillRect(leftX, midY - 2, 4, 4);

        const textStartX = leftX + 10;
        context.textAlign = 'left';
        context.font = buildCanvasFont(9, 'bold', 'mono');
        context.fillStyle = CANVAS_COLORS.TEXT_MUTED;
        context.fillText(brandText, textStartX, midY);
        const brandW = context.measureText(brandText).width;

        context.font = buildCanvasFont(9, 'normal', 'mono');
        context.fillStyle = CANVAS_COLORS.WARM_400;
        context.fillText(costText, textStartX + brandW, midY);

        // 右侧: 等宽时间戳(无冗余 .000); 无宽度参数时紧随左侧绘制以兼容单测
        if (hasWidth) {
            context.textAlign = 'right';
            context.fillStyle = CANVAS_COLORS.WARM_400;
            context.fillText(timeText, canvasWidth - rightPad, midY);
            context.textAlign = 'left';
        } else {
            const costW = context.measureText(costText).width;
            context.fillStyle = CANVAS_COLORS.WARM_400;
            context.fillText(`  ·  ${timeText}`, textStartX + brandW + costW, midY);
        }

        context.textBaseline = prevBaseline;
    }

    record() {
        this.startTime = dayjs();
    }

    writeFile(canvas: CanvasLike, fileName: string): string {
        return this.fileWriter.write(canvas, fileName);
    }
}
