import { describe, expect, it, vi } from 'vitest';
import type { GlobalEnv } from '../../../types';
import type * as ServerUtils from '../utils/utils';
import serversFixture from '../../../services/imageRegression/fixtures/servers/servers.json';
import {
    ANALYSIS_DATA_FILE,
    ANALYSIS_HOURS_DATA_FILE,
    ANALYSIS_SERVER_DATA_FILE,
} from '../types/constants';
import type {
    IAnalysisData,
    IServerAnalyticsFile,
    OnlineServerItem,
} from '../types/types';

let currentPlayers = 16;
const mockReadAnalyticsJson = vi.fn(() => null);
const mockWriteAnalyticsJson = vi.fn();

vi.mock('../utils/utils', async (importOriginal) => {
    const actual = await importOriginal<typeof ServerUtils>();
    return {
        ...actual,
        queryAllServers: vi.fn(async () => [
            {
                ...(serversFixture.serverList[0] as OnlineServerItem),
                current_players: currentPlayers,
            },
        ]),
    };
});

vi.mock('../utils/analyticsStore', () => ({
    readAnalyticsJson: (...args: unknown[]) => mockReadAnalyticsJson(...args),
    writeAnalyticsJson: (...args: unknown[]) => mockWriteAnalyticsJson(...args),
}));

import { AnalysticsTask } from './analysticsTask';
import { AnalysticsHoursTask } from './analyticsHoursTask';
import { AnalysticsServerTask } from './analyticsServerTask';

function getSnapshots(file: string): unknown[] {
    return mockWriteAnalyticsJson.mock.calls
        .filter((call) => call[0] === file)
        .map((call) => call[1]);
}

function getLastCount(file: string): number {
    const snapshots = getSnapshots(file);
    const latest = snapshots[snapshots.length - 1];
    if (file === ANALYSIS_SERVER_DATA_FILE) {
        const serverFile = latest as IServerAnalyticsFile;
        const record = serverFile.records[0];
        expect(record.serverKey).toBe('10.0.0.1:1234');
        return record.data[record.data.length - 1].count;
    }
    const list = latest as IAnalysisData[];
    return list[list.length - 1].count;
}

describe('analytics cron scheduling', () => {
    it('deduplicates repeated starts and fires cron ticks without deprecation warnings', async () => {
        const warnSpy = vi.spyOn(console, 'warn');
        const env = {} as GlobalEnv;
        const tasks = [
            AnalysticsTask,
            AnalysticsHoursTask,
            AnalysticsServerTask,
        ];

        try {
            vi.useFakeTimers();
            vi.setSystemTime(new Date('2026-01-01T12:01:59+08:00'));

            currentPlayers = 16;
            mockReadAnalyticsJson.mockClear();
            mockWriteAnalyticsJson.mockClear();

            for (let round = 0; round < 2; round++) {
                for (const task of tasks) {
                    task.start(env);
                }
                await vi.advanceTimersByTimeAsync(0);
            }

            expect(getSnapshots(ANALYSIS_DATA_FILE)).toHaveLength(1);
            expect(getSnapshots(ANALYSIS_HOURS_DATA_FILE)).toHaveLength(1);
            expect(getSnapshots(ANALYSIS_SERVER_DATA_FILE)).toHaveLength(1);
            expect(getLastCount(ANALYSIS_DATA_FILE)).toBe(16);
            expect(getLastCount(ANALYSIS_HOURS_DATA_FILE)).toBe(16);
            expect(getLastCount(ANALYSIS_SERVER_DATA_FILE)).toBe(16);

            currentPlayers = 17;
            await vi.advanceTimersByTimeAsync(1000);

            expect(getSnapshots(ANALYSIS_DATA_FILE)).toHaveLength(1);
            expect(getSnapshots(ANALYSIS_HOURS_DATA_FILE)).toHaveLength(2);
            expect(getSnapshots(ANALYSIS_SERVER_DATA_FILE)).toHaveLength(2);
            expect(getLastCount(ANALYSIS_DATA_FILE)).toBe(16);
            expect(getLastCount(ANALYSIS_HOURS_DATA_FILE)).toBe(17);
            expect(getLastCount(ANALYSIS_SERVER_DATA_FILE)).toBe(17);

            currentPlayers = 18;
            await vi.advanceTimersByTimeAsync(480000);

            expect(getSnapshots(ANALYSIS_DATA_FILE)).toHaveLength(2);
            expect(getSnapshots(ANALYSIS_HOURS_DATA_FILE)).toHaveLength(6);
            expect(getSnapshots(ANALYSIS_SERVER_DATA_FILE)).toHaveLength(6);
            expect(getLastCount(ANALYSIS_DATA_FILE)).toBe(18);
            expect(getLastCount(ANALYSIS_HOURS_DATA_FILE)).toBe(18);
            expect(getLastCount(ANALYSIS_SERVER_DATA_FILE)).toBe(18);

            const deprecationWarnings = warnSpy.mock.calls.filter((args) =>
                args.join(' ').toLowerCase().includes('deprecat'),
            );
            expect(deprecationWarnings).toEqual([]);
        } finally {
            for (const task of tasks) {
                task.job?.stop();
                task.job = null;
                task.isRunning = false;
                task.isUpdating = false;
            }
            warnSpy.mockRestore();
            vi.useRealTimers();
        }
    });
});
