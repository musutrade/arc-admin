import { Service, inject } from '@angular/core';
import { Api } from '../../generated/api/api';
import { getDashboardStats } from '../../generated/api/fn/dashboard/get-dashboard-stats';
import { DashboardStats } from '../../generated/api/models/dashboard-stats';
import { StatCard } from '../models';

export interface DashboardSummary {
  stats: DashboardStats;
  cards: StatCard[];
}

@Service()
export class DashboardApiService {
  private readonly api = inject(Api);

  async getDashboardSummary(): Promise<DashboardSummary> {
    const stats = await this.api.invoke(getDashboardStats);
    return { stats, cards: buildUserStatCards(stats) };
  }

  async getUserStats(): Promise<StatCard[]> {
    const { cards } = await this.getDashboardSummary();
    return cards;
  }
}

export function buildUserStatCards(stats: DashboardStats): StatCard[] {
  const activePoints = (stats.dailyActiveTrend ?? []).map((point) => point.count);
  const newUserPoints = (stats.dailyNewUsers ?? []).map((point) => point.count);
  const mfaRatio = safeRatio(stats.mfaEnabledUsers ?? 0, stats.totalUsers);
  const suspendedRatio = safeRatio(stats.suspendedUsers, stats.totalUsers);
  const trend = formatChangeTrend(stats.activeUsers30dChangePercent ?? null);

  return [
    {
      label: '活跃成员 · 近 30 天',
      value: String(stats.activeUsers30d ?? stats.activeUsers),
      subtitle: `日均 ${averageDaily(activePoints)} 人登录`,
      trend: trend?.label,
      trendTone: trend?.tone,
      chart: { kind: 'area', points: activePoints },
    },
    {
      label: '二次验证覆盖',
      value: String(Math.round(mfaRatio * 100)),
      unit: '%',
      subtitle: `${stats.mfaEnabledUsers ?? 0} / ${stats.totalUsers} 人`,
      chart: { kind: 'ring', ratio: mfaRatio },
    },
    {
      label: '本周新增',
      value: String(stats.newUsers7d ?? 0),
      subtitle: '近 7 天新增成员',
      chart: { kind: 'bars', points: newUserPoints },
    },
    {
      label: '已暂停成员',
      value: String(stats.suspendedUsers),
      subtitle: `共 ${stats.totalUsers} 人 · 启用 ${stats.activeUsers} 人`,
      ratio: stats.totalUsers ? suspendedRatio : undefined,
      icon: 'person_off',
      chart: { kind: 'bar', ratio: suspendedRatio },
    },
  ];
}

function safeRatio(part: number, total: number): number {
  return total > 0 ? Math.min(1, Math.max(0, part / total)) : 0;
}

function averageDaily(points: readonly number[]): string {
  if (points.length === 0) {
    return '0';
  }
  const avg = points.reduce((sum, value) => sum + value, 0) / points.length;
  return avg >= 10 || Number.isInteger(avg) ? String(Math.round(avg)) : avg.toFixed(1);
}

function formatChangeTrend(
  percent: number | null,
): { label: string; tone: 'success' | 'danger' } | null {
  if (percent === null || Number.isNaN(percent)) {
    return null;
  }
  if (percent < 0) {
    return { label: `↓ ${Math.abs(percent).toFixed(1)}%`, tone: 'danger' };
  }
  return { label: `↑ ${percent.toFixed(1)}%`, tone: 'success' };
}
