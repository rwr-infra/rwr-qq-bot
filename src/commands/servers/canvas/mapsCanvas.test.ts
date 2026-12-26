import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MapsCanvas } from './mapsCanvas';
import { OnlineServerItem, IMapDataItem } from '../types/types';

const drawnTexts: string[] = [];

// Mock canvas backend to avoid loading native renderer.
const makeCtx = () => ({
    fillStyle: '',
    strokeStyle: '',
    font: '',
    textAlign: '',
    textBaseline: '',
    fillRect: vi.fn(),
    fillText: vi.fn((text: string) => {
        drawnTexts.push(text);
    }),
    measureText: vi.fn((text: string) => ({ width: text.length * 6 })),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    rect: vi.fn(),
    strokeRect: vi.fn(),
    arc: vi.fn(),
    setLineDash: vi.fn(),
    clip: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    drawImage: vi.fn(),
});

vi.mock('../../../services/canvasBackend', () => ({
    createCanvas: vi.fn().mockImplementation(() => ({
        getContext: vi.fn().mockImplementation(() => makeCtx()),
    })),
    toPngBuffer: vi.fn().mockReturnValue(Buffer.from('test')),
    loadImageFrom: vi.fn().mockResolvedValue({ width: 200, height: 200 }),
}));

describe('MapsCanvas', () => {
    let mapsCanvas: MapsCanvas;
    const mockServers = [
        {
            name: 'Alpha',
            address: '10.0.0.1',
            port: 1234,
            map_id: 'maps/test_map',
            current_players: 10,
            max_players: 20,
        },
    ] as OnlineServerItem[];
    const mockMaps = [
        { id: 'test_map', name: 'Test Map' },
        { id: 'idle_map', name: 'Idle Map' },
    ] as IMapDataItem[];

    beforeEach(() => {
        drawnTexts.length = 0;
        mapsCanvas = new MapsCanvas(mockServers, mockMaps, 'test.png');
    });

    it('should initialize correctly', () => {
        expect(mapsCanvas).toBeInstanceOf(MapsCanvas);
        expect(mapsCanvas.serverList).toEqual(mockServers);
        expect(mapsCanvas.mapData).toEqual(mockMaps);
        expect(mapsCanvas.fileName).toBe('test.png');
    });

    it('should render without throwing and produce positive dimensions', async () => {
        const outPath = await mapsCanvas.render();
        expect(outPath).toContain('test.png');
        // 一张活跃地图卡片 + 一张空闲地图 chip → 宽高均应为正
        expect(mapsCanvas.renderWidth).toBeGreaterThan(0);
        expect(mapsCanvas.renderHeight).toBeGreaterThan(0);
    });

    it('should render with empty data without throwing', async () => {
        const empty = new MapsCanvas([], [], 'empty.png');
        await expect(empty.render()).resolves.toContain('empty.png');
    });

    it('should render rotation pool header and STANDBY rows when all maps are idle', async () => {
        const allIdle = new MapsCanvas([], mockMaps, 'all-idle.png');
        await allIdle.render();

        expect(drawnTexts).toContain('地图轮换池');
        expect(
            drawnTexts.filter((text) => text === 'STANDBY'),
        ).toHaveLength(mockMaps.length);
    });

    it('should include servers running unlisted maps in global telemetry totals', async () => {
        const servers = [
            {
                name: 'Alpha',
                address: '10.0.0.1',
                port: 1234,
                map_id: 'maps/test_map',
                current_players: 10,
                max_players: 20,
            },
            {
                name: 'Unlisted',
                address: '10.0.0.2',
                port: 1235,
                map_id: 'maps/unlisted_map',
                current_players: 8,
                max_players: 32,
            },
        ] as OnlineServerItem[];
        const canvas = new MapsCanvas(servers, [mockMaps[0]], 'unlisted.png');
        await canvas.render();

        expect(drawnTexts).toContain('18 / 52');
        expect(drawnTexts).toContain('35%');
        expect(drawnTexts).toContain('TOTAL 10 PLAYERS');
        expect(drawnTexts).toContain('01 · 10人 (100%)');
    });

    it('should exclude negative player counts from heat bar denominator', async () => {
        const servers = [
            {
                name: 'Alpha',
                address: '10.0.0.1',
                port: 1234,
                map_id: 'maps/test_map',
                current_players: 10,
                max_players: 20,
            },
            {
                name: 'Negative',
                address: '10.0.0.2',
                port: 1235,
                map_id: 'maps/idle_map',
                current_players: -5,
                max_players: 20,
            },
        ] as OnlineServerItem[];
        const canvas = new MapsCanvas(servers, mockMaps, 'negative.png');
        await canvas.render();

        expect(drawnTexts).toContain('TOTAL 10 PLAYERS');
        expect(drawnTexts).toContain('01 · 10人 (100%)');
    });
});
