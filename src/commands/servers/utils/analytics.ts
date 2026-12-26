import {
    IAnalyticsViewData,
    IServerAnalyticsFile,
    IServerAnalyticsRecord,
    IServerAnalyticsSummary,
} from '../types/types';
import { ANALYSIS_SERVER_DATA_FILE } from '../types/constants';
import { readDaysSeries, readTrendSummary } from './overview';
import { readAnalyticsJson } from './analyticsStore';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
export const SERVER_INACTIVE_TTL_MS = 7 * ONE_DAY_MS;

const DAY_LABEL_REGEX = /^(\d{1,2})\/(\d{1,2})$/;

/**
 * 将近 7 日标签("M/D")解析为该日结束时刻(23:59:59.999 本地时间)。
 * 处理跨年回卷(如 1 月初解析 12 月下旬日期)。
 */
const parseDayLabelEndMs = (label: string, nowMs: number): number | null => {
    const match = DAY_LABEL_REGEX.exec(label.trim());
    if (!match) {
        return null;
    }
    const month = Number(match[1]);
    const day = Number(match[2]);
    if (month < 1 || month > 12 || day < 1 || day > 31) {
        return null;
    }

    const nowDate = new Date(nowMs);
    const nowYear = nowDate.getFullYear();
    const nowMonth = nowDate.getMonth() + 1;
    const nowDay = nowDate.getDate();
    let targetYear =
        month > nowMonth || (month === nowMonth && day > nowDay)
            ? nowYear - 1
            : nowYear;
    if (month === 2 && day === 29) {
        // 回退至最近的有效闰年(如 2025-03-01 解析 '2/29' -> 2024-02-29)
        while (
            new Date(targetYear, 1, 29).getMonth() !== 1 &&
            nowYear - targetYear <= 8
        ) {
            targetYear--;
        }
    }
    const candidate = new Date(
        targetYear,
        month - 1,
        day,
        23,
        59,
        59,
        999,
    );
    if (
        candidate.getFullYear() !== targetYear ||
        candidate.getMonth() !== month - 1 ||
        candidate.getDate() !== day
    ) {
        return null;
    }
    return candidate.getTime();
};

/**
 * 判断服务器统计记录是否已超过 7 天不活跃(脏数据)。
 * 优先使用精确 lastSeenAt；旧记录无该字段时回退到 daysData 中最新的有效日期；二者皆缺时不误删。
 */
export const isServerAnalyticsRecordStale = (
    record: IServerAnalyticsRecord,
    now = Date.now(),
): boolean => {
    if (
        typeof record.lastSeenAt === 'number' &&
        Number.isFinite(record.lastSeenAt)
    ) {
        return now - record.lastSeenAt > SERVER_INACTIVE_TTL_MS;
    }

    const daysData = record.daysData;
    if (Array.isArray(daysData) && daysData.length > 0) {
        let latestDayEndMs: number | null = null;
        for (const entry of daysData) {
            if (!entry || typeof entry.date !== 'string') {
                continue;
            }
            const parsed = parseDayLabelEndMs(entry.date, now);
            if (
                parsed !== null &&
                (latestDayEndMs === null || parsed > latestDayEndMs)
            ) {
                latestDayEndMs = parsed;
            }
        }
        if (latestDayEndMs !== null) {
            return now - latestDayEndMs > SERVER_INACTIVE_TTL_MS;
        }
    }

    return false;
};

/**
 * 读取各服务器 24h 统计文件(analysis_server.json)
 * 文件缺失 / 解析失败 / 结构异常时返回空配置
 */
const readServerAnalyticsFile = (): IServerAnalyticsFile => {
    const empty: IServerAnalyticsFile = { lastUpdateTime: 0, records: [] };
    const parsed = readAnalyticsJson<IServerAnalyticsFile>(
        ANALYSIS_SERVER_DATA_FILE,
    );

    if (!parsed || !Array.isArray(parsed.records)) {
        return empty;
    }

    return {
        lastUpdateTime: parsed.lastUpdateTime ?? 0,
        records: parsed.records,
    };
};

/**
 * 把单条服务器记录转为时序摘要(peak / latest / avg)
 */
const toSummary = (
    record: IServerAnalyticsRecord,
): IServerAnalyticsSummary => {
    const series = record.data ?? [];
    const series7d = record.daysData ?? [];
    const counts = series.map((d) => d.count);
    const peak = counts.reduce((acc, cur) => Math.max(acc, cur), 0);
    const peak7d = series7d.reduce((acc, cur) => Math.max(acc, cur.count), 0);
    const latest = series.length > 0 ? series[series.length - 1].count : null;
    const avg =
        counts.length > 0
            ? Math.round(counts.reduce((a, b) => a + b, 0) / counts.length)
            : 0;

    return {
        serverKey: record.serverKey,
        serverName: record.serverName,
        series,
        series7d,
        peak,
        peak7d,
        latest,
        avg,
    };
};

/**
 * 读取并聚合各服务器 24h 时序摘要, 过滤空数据及超过 7 天不活跃的脏记录, 按 peak 降序
 */
export const readServerAnalyticsSummaries = (
    now = Date.now(),
): IServerAnalyticsSummary[] => {
    const { records } = readServerAnalyticsFile();

    return records
        .filter(
            (r) =>
                Array.isArray(r.data) &&
                r.data.length > 0 &&
                !isServerAnalyticsRecordStale(r, now),
        )
        .map(toSummary)
        .sort((a, b) => b.peak - a.peak);
};

/**
 * 统计「活跃服务器数」: 以最新时刻(任一服务器序列末值对应的时刻)仍有记录的服务器数。
 * 各服务器 date 标签一致(同由 AnalysticsServerTask 写入), 取出现频次最高的末时刻作为基准。
 */
const countActiveServers = (
    summaries: IServerAnalyticsSummary[],
): number => {
    if (summaries.length === 0) {
        return 0;
    }

    const tallies = new Map<string, number>();
    for (const s of summaries) {
        const last = s.series[s.series.length - 1];
        if (!last) {
            continue;
        }
        tallies.set(last.date, (tallies.get(last.date) ?? 0) + 1);
    }

    let activeCount = 0;
    for (const count of tallies.values()) {
        activeCount = Math.max(activeCount, count);
    }
    return activeCount;
};

/**
 * 组装统计总览画布视图数据
 */
export const buildAnalyticsView = (now = Date.now()): IAnalyticsViewData => {
    const { lastUpdateTime } = readServerAnalyticsFile();
    const servers = readServerAnalyticsSummaries(now);

    return {
        trend: readTrendSummary(),
        series7d: readDaysSeries(),
        servers,
        lastUpdateTime: lastUpdateTime || null,
        activeCount: countActiveServers(servers),
    };
};
