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

    it('resolves leap-day 2/29 against the inferred prior year instead of rejecting it', () => {
        const jan2NonLeap = new Date(2025, 0, 2, 12, 0, 0).getTime();
        const leapRecord: IServerAnalyticsRecord = {
            serverKey: 'leap:1',
            serverName: 'LeapDay',
            data: [{ date: '12时', count: 3 }],
            daysData: [{ date: '2/29', count: 3 }],
        };

        expect(isServerAnalyticsRecordStale(leapRecord, jan2NonLeap)).toBe(true);
    });

    it('keeps same-day observations fresh using calendar date comparison on DST fall-back days', () => {
        const dstStartOfDay = new Date(2026, 10, 1, 0, 0, 0, 0).getTime();
        const sameDay: IServerAnalyticsRecord = {
            serverKey: 'dst:1',
            serverName: 'DstSameDay',
            data: [{ date: '0时', count: 4 }],
            daysData: [{ date: '11/1', count: 4 }],
        };

        expect(isServerAnalyticsRecordStale(sameDay, dstStartOfDay)).toBe(false);
    });

    it('guards malformed legacy daysData entries without throwing', () => {
        const malformedOnly = {
            serverKey: 'bad:1',
            serverName: 'Malformed',
            data: [{ date: '12时', count: 2 }],
            daysData: [{ count: 3 }, { date: null }, { date: 123 }],
        } as unknown as IServerAnalyticsRecord;

        expect(() =>
            isServerAnalyticsRecordStale(malformedOnly, NOW),
        ).not.toThrow();
        expect(isServerAnalyticsRecordStale(malformedOnly, NOW)).toBe(false);

        const malformedWithStale = {
            serverKey: 'bad:2',
            serverName: 'MalformedWithStale',
            data: [{ date: '12时', count: 2 }],
            daysData: [{ date: '12/20', count: 1 }, { date: null }, { count: 3 }],
        } as unknown as IServerAnalyticsRecord;

        expect(isServerAnalyticsRecordStale(malformedWithStale, NOW)).toBe(true);
    });

    it('uses the newest valid date across unsorted daysData entries', () => {
        const unsorted: IServerAnalyticsRecord = {
            serverKey: 'unsorted:1',
            serverName: 'Unsorted',
            data: [{ date: '12时', count: 5 }],
            daysData: [
                { date: '1/1', count: 5 },
                { date: '12/20', count: 2 },
            ],
        };

        expect(isServerAnalyticsRecordStale(unsorted, NOW)).toBe(false);
    });

    it('prunes only stale records when AnalysticsServerTask.write receives an empty list', () => {
        const file: IServerAnalyticsFile = {
            lastUpdateTime: NOW - 1000,
            records: [
                {
                    serverKey: 'stale:1',
                    serverName: 'Stale',
                    data: [{ date: '10时', count: 1 }],
                    lastSeenAt: NOW - SERVER_INACTIVE_TTL_MS - 1,
                },
                {
                    serverKey: 'fresh:1',
                    serverName: 'Fresh',
                    data: [{ date: '11时', count: 4 }],
                    lastSeenAt: NOW - 1000,
                },
            ],
        };
        mockReadAnalyticsJson.mockReturnValue(file);

        AnalysticsServerTask.write([], NOW);

        expect(mockWriteAnalyticsJson).toHaveBeenCalledTimes(1);
        const written = mockWriteAnalyticsJson.mock
            .calls[0][1] as IServerAnalyticsFile;
        expect(written.records.map((r) => r.serverKey)).toEqual(['fresh:1']);
    });

    it('treats lastSeenAt: 0 as stale instead of ignoring it as falsy', () => {
        const epoch: IServerAnalyticsRecord = {
            serverKey: 'epoch:1',
            serverName: 'Epoch',
            data: [{ date: '12时', count: 1 }],
            lastSeenAt: 0,
            daysData: [{ date: '1/2', count: 1 }],
        };

        expect(isServerAnalyticsRecordStale(epoch, NOW)).toBe(true);
    });

    it('resolves legacy leap-day 2/29 to the most recent leap year on non-leap dates like 2025-03-01', () => {
        const marchFirst2025 = new Date(2025, 2, 1, 12, 0, 0).getTime();
        const leapRecord: IServerAnalyticsRecord = {
            serverKey: 'leap:1',
            serverName: 'LeapLegacy',
            data: [{ date: '12时', count: 3 }],
            daysData: [{ date: '2/29', count: 3 }],
        };

        expect(isServerAnalyticsRecordStale(leapRecord, marchFirst2025)).toBe(
            true,
        );
    });

    it('resets stale history when a server returns after >7d downtime', () => {
        const file: IServerAnalyticsFile = {
            lastUpdateTime: NOW - SERVER_INACTIVE_TTL_MS - 10000,
            records: [
                {
                    serverKey: 'back:1',
                    serverName: 'Returning',
                    data: [{ date: '10时', count: 99 }],
                    daysData: [{ date: '12/15', count: 99 }],
                    lastSeenAt: NOW - SERVER_INACTIVE_TTL_MS - 10000,
                },
            ],
        };
        mockReadAnalyticsJson.mockReturnValue(file);

        AnalysticsServerTask.write(
            [
                {
                    serverKey: 'back:1',
                    serverName: 'Returning',
                    date: '12时',
                    dayDate: '1/2',
                    count: 5,
                },
            ],
            NOW,
        );

        expect(mockWriteAnalyticsJson).toHaveBeenCalledTimes(1);
        const written = mockWriteAnalyticsJson.mock
            .calls[0][1] as IServerAnalyticsFile;
        expect(written.records).toHaveLength(1);
        expect(written.records[0].data).toEqual([{ date: '12时', count: 5 }]);
        expect(written.records[0].daysData).toEqual([
            { date: '1/2', count: 5 },
        ]);
        expect(written.records[0].lastSeenAt).toBe(NOW);
    });
});
