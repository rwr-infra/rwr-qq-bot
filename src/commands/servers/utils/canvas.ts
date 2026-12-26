import * as fs from 'fs';
import {
    HistoricalServerItem,
    IAnalyticsViewData,
    IMapDataItem,
    IServerOverviewStats,
    ITrendSummary,
    IUserMatchedServerItem,
    OnlineServerItem,
} from '../types/types';
import { serverHistoryCache } from '../../../services/serverHistoryCache.service';
import { ServersCanvas } from '../canvas/serversCanvas';
import { PlayersCanvas } from '../canvas/playersCanvas';
import { WhereisCanvas } from '../canvas/whereisCanvas';
import { MapsCanvas } from '../canvas/mapsCanvas';
import { MapDetailCanvas } from '../canvas/mapDetailCanvas';
import { ServerOverviewCanvas } from '../canvas/serverOverviewCanvas';
import { AnalyticsCanvas } from '../canvas/analyticsCanvas';

const OUTPUT_FOLDER = 'out';

/**
 * Print servers output png
 * @param serverList server list
 * @param fileName output file name
 */
export const printServerListPng = async (
    serverList: OnlineServerItem[],
    historicalServers: HistoricalServerItem[],
    fileName: string,
): Promise<string> => {
    if (!fs.existsSync(OUTPUT_FOLDER)) {
        fs.mkdirSync(OUTPUT_FOLDER);
    }

    const mapStartedAtMap = buildMapStartedAtMap(serverList);
    const outputPath = await new ServersCanvas(
        serverList,
        historicalServers,
        fileName,
        mapStartedAtMap,
    ).render();

    return outputPath;
};

/**
 * Print players output png
 * @param serverList server list
 * @param fileName output file name
 * @param moderators moderator player names
 * @param moderatorBadge badge string for moderators
 */
export const printPlayersPng = async (
    serverList: OnlineServerItem[],
    historicalServers: HistoricalServerItem[],
    fileName: string,
    moderators?: string[],
    moderatorBadge?: string,
): Promise<string> => {
    if (!fs.existsSync(OUTPUT_FOLDER)) {
        fs.mkdirSync(OUTPUT_FOLDER);
    }

    const mapStartedAtMap = buildMapStartedAtMap(serverList);
    const outputPath = await new PlayersCanvas(
        serverList,
        historicalServers,
        fileName,
        mapStartedAtMap,
        moderators,
        moderatorBadge,
    ).render();

    return outputPath;
};

/**
 * Print whereis output png
 * @param matchList user in server list(matched)
 * @param query query user name
 * @param count total matched count
 * @param fileName output file name
 */
export const printUserInServerListPng = async (
    matchList: IUserMatchedServerItem[],
    query: string,
    count: number,
    fileName: string,
): Promise<string> => {
    if (!fs.existsSync(OUTPUT_FOLDER)) {
        fs.mkdirSync(OUTPUT_FOLDER);
    }

    const mapStartedAtMap = buildMapStartedAtMap(
        matchList.map((m) => m.server),
    );
    const outputPath = await new WhereisCanvas(
        matchList,
        query,
        count,
        fileName,
        mapStartedAtMap,
    ).render();

    return outputPath;
};

function buildMapStartedAtMap(serverList: OnlineServerItem[]): Map<string, number | null> {
    return new Map(
        serverList.map((s) => [
            `${s.address}:${s.port}`,
            serverHistoryCache.getMapStartedAt(s.address, s.port, s.map_id),
        ]),
    );
}

export const printMapPng = async (
    serverList: OnlineServerItem[],
    mapData: IMapDataItem[],
    fileName: string,
): Promise<string> => {
    if (!fs.existsSync(OUTPUT_FOLDER)) {
        fs.mkdirSync(OUTPUT_FOLDER);
    }

    const mapStartedAtMap = buildMapStartedAtMap(serverList);
    const outputPath = await new MapsCanvas(serverList, mapData, fileName, mapStartedAtMap).render();

    return outputPath;
};

/**
 * Print server overview(status report) output png
 * @param stats 实时快照聚合统计
 * @param trend 历史趋势峰值摘要
 * @param historicalServers 近期离线服务器
 * @param fileName 输出文件名
 */
export const printServerOverviewPng = async (
    stats: IServerOverviewStats,
    trend: ITrendSummary,
    serverList: OnlineServerItem[],
    latencyMap: Map<string, number | null>,
    fileName: string,
    historicalServers: HistoricalServerItem[] = [],
): Promise<string> => {
    if (!fs.existsSync(OUTPUT_FOLDER)) {
        fs.mkdirSync(OUTPUT_FOLDER);
    }

    const mapStartedAtMap = buildMapStartedAtMap(serverList);
    const outputPath = await new ServerOverviewCanvas(
        stats,
        trend,
        fileName,
        mapStartedAtMap,
        latencyMap,
        historicalServers,
    ).render();

    return outputPath;
};

/**
 * Print analytics(统计总览) output png
 * @param view 统计总览视图数据(全局趋势 + 各服务器维度摘要)
 * @param fileName 输出文件名
 */
export const printAnalyticsPng = async (
    view: IAnalyticsViewData,
    fileName: string,
): Promise<string> => {
    if (!fs.existsSync(OUTPUT_FOLDER)) {
        fs.mkdirSync(OUTPUT_FOLDER);
    }

    const outputPath = await new AnalyticsCanvas(view, fileName).render();

    return outputPath;
};

export const printMapDetailPng = async (
    map: IMapDataItem,
    servers: OnlineServerItem[],
    fileName: string,
): Promise<string> => {
    if (!fs.existsSync(OUTPUT_FOLDER)) {
        fs.mkdirSync(OUTPUT_FOLDER);
    }

    const mapStartedAtMap = buildMapStartedAtMap(servers);
    const outputPath = await new MapDetailCanvas(
        map,
        servers,
        fileName,
        mapStartedAtMap,
    ).render();

    return outputPath;
};
