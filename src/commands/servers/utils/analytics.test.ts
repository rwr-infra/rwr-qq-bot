import { describe, expect, it, vi, beforeEach } from 'vitest';
import type {
    IServerAnalyticsFile,
    IServerAnalyticsRecord,
} from '../types/types';

const mockReadAnalyticsJson = vi.fn();
const mockWriteAnalyticsJson = vi.fn();

vi.mock('./analyticsStore', () => ({
    readAnalyticsJson: (...args: unknown[]) => mockReadAnalyticsJson(...args),
    writeAnalyticsJson: (...args: unknown[]) => mockWriteAnalyticsJson(...args),
}));

vi.mock('./overview', () => ({
    readDaysSeries: () => [],
    readTrendSummary: () => ({
        peak24h: null,
        peak7d: null,
        latest: null,
        avg24: null,
        avg7d: null,
        series24h: [],
    }),
}));

import {
    SERVER_INACTIVE_TTL_MS,
    buildAnalyticsView,
    isServerAnalyticsRecordStale,
    readServerAnalyticsSummaries,
} from './analytics';
import { AnalysticsServerTask } from '../tasks/analyticsServerTask';

describe('server analytics >7d stale filtering & pruning', () => {
    const NOW = new Date(2027, 0, 2, 12, 0, 0).getTime(); // 2027-01-02 12:00

    beforeEach(() => {
        mockReadAnalyticsJson.mockReset();
        mockWriteAnalyticsJson.mockReset();
    });

    it('uses lastSeenAt accurately against 7-day TTL boundary', () => {
        const fresh: IServerAnalyticsRecord = {
            serverKey: '1.1.1.1:1',
            serverName: 'Fresh',
            data: [{ date: '12时', count: 5 }],
            lastSeenAt: NOW - SERVER_INACTIVE_TTL_MS,
        };
        const stale: IServerAnalyticsRecord = {
            serverKey: '2.2.2.2:1',
            serverName: 'Stale',
            data: [{ date: '12时', count: 5 }],
            lastSeenAt: NOW - SERVER_INACTIVE_TTL_MS - 1,
        };

        expect(isServerAnalyticsRecordStale(fresh, NOW)).toBe(false);
        expect(isServerAnalyticsRecordStale(stale, NOW)).toBe(true);
    });

    it('falls back to daysData M/D with year wraparound for legacy records', () => {
        const recentAcrossYear: IServerAnalyticsRecord = {
            serverKey: '1.1.1.1:1',
            serverName: 'Dec27',
            data: [{ date: '12时', count: 3 }],
            daysData: [{ date: '12/27', count: 3 }],
        };
        const staleAcrossYear: IServerAnalyticsRecord = {
            serverKey: '2.2.2.2:1',
            serverName: 'Dec20',
            data: [{ date: '12时', count: 3 }],
            daysData: [{ date: '12/20', count: 3 }],
        };

        expect(isServerAnalyticsRecordStale(recentAcrossYear, NOW)).toBe(false);
        expect(isServerAnalyticsRecordStale(staleAcrossYear, NOW)).toBe(true);
    });

    it('retains legacy records with neither lastSeenAt nor daysData', () => {
        const legacy: IServerAnalyticsRecord = {
            serverKey: '3.3.3.3:1',
            serverName: 'Legacy',
            data: [{ date: '12时', count: 2 }],
        };

        expect(isServerAnalyticsRecordStale(legacy, NOW)).toBe(false);
    });

    it('filters stale servers from readServerAnalyticsSummaries and buildAnalyticsView', () => {
        const file: IServerAnalyticsFile = {
            lastUpdateTime: NOW,
            records: [
                {
                    serverKey: 'fresh:1',
                    serverName: 'Fresh',
                    data: [{ date: '12时', count: 10 }],
                    lastSeenAt: NOW - 1000,
                },
                {
                    serverKey: 'stale:1',
                    serverName: 'Stale',
                    data: [{ date: '12时', count: 20 }],
                    lastSeenAt: NOW - SERVER_INACTIVE_TTL_MS - 1000,
                },
            ],
        };
        mockReadAnalyticsJson.mockReturnValue(file);

        const summaries = readServerAnalyticsSummaries(NOW);
        expect(summaries.map((s) => s.serverKey)).toEqual(['fresh:1']);

        const view = buildAnalyticsView(NOW);
        expect(view.servers.map((s) => s.serverKey)).toEqual(['fresh:1']);
        expect(view.activeCount).toBe(1);
    });

    it('stamps lastSeenAt and prunes >7d inactive records in AnalysticsServerTask.write', () => {
        const file: IServerAnalyticsFile = {
            lastUpdateTime: NOW - 1000,
            records: [
                {
                    serverKey: 'dead:1',
                    serverName: 'Dead',
                    data: [{ date: '10时', count: 1 }],
                    lastSeenAt: NOW - SERVER_INACTIVE_TTL_MS - 5000,
                },
                {
                    serverKey: 'alive:1',
                    serverName: 'OldName',
                    data: [{ date: '11时', count: 4 }],
                    daysData: [{ date: '1/1', count: 4 }],
                },
            ],
        };
        mockReadAnalyticsJson.mockReturnValue(file);

        AnalysticsServerTask.write(
            [
                {
                    serverKey: 'alive:1',
                    serverName: 'NewName',
                    date: '12时',
                    dayDate: '1/2',
                    count: 8,
                },
            ],
            NOW,
        );

        expect(mockWriteAnalyticsJson).toHaveBeenCalledTimes(1);
        const written = mockWriteAnalyticsJson.mock
            .calls[0][1] as IServerAnalyticsFile;
        expect(written.records.map((r) => r.serverKey)).toEqual(['alive:1']);
        expect(written.records[0].serverName).toBe('NewName');
        expect(written.records[0].lastSeenAt).toBe(NOW);
    });
});
