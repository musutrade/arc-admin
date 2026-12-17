import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_BASE_URL } from '../runtime-config';
import { DashboardApiService, buildUserStatCards } from './dashboard-api.service';

describe('DashboardApiService', () => {
  let service: DashboardApiService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: '/api/v1' },
      ],
    });
    service = TestBed.inject(DashboardApiService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('maps dashboard statistics into v2 bento cards with trends and charts', async () => {
    const result = service.getDashboardSummary();
    http.expectOne('/api/v1/dashboard/stats').flush({
      totalUsers: 10,
      activeUsers: 8,
      totalRoles: 6,
      totalPermissions: 19,
      suspendedUsers: 1,
      mfaEnabledUsers: 8,
      activeUsers30d: 9,
      previousActiveUsers30d: 8,
      activeUsers30dChangePercent: 12.5,
      dailyActiveTrend: [
        { date: '2026-12-16', count: 4 },
        { date: '2026-12-17', count: 6 },
      ],
      newUsers7d: 3,
      dailyNewUsers: [
        { date: '2026-12-11', count: 0 },
        { date: '2026-12-12', count: 1 },
        { date: '2026-12-13', count: 0 },
        { date: '2026-12-14', count: 0 },
        { date: '2026-12-15', count: 2 },
        { date: '2026-12-16', count: 0 },
        { date: '2026-12-17', count: 0 },
      ],
    });

    const summary = await result;
    expect(summary.stats.mfaEnabledUsers).toBe(8);
    expect(summary.cards).toEqual([
      expect.objectContaining({
        label: '活跃成员 · 近 30 天',
        value: '9',
        trend: '↑ 12.5%',
        trendTone: 'success',
        chart: { kind: 'area', points: [4, 6] },
      }),
      expect.objectContaining({
        label: '二次验证覆盖',
        value: '80',
        unit: '%',
        subtitle: '8 / 10 人',
        chart: { kind: 'ring', ratio: 0.8 },
      }),
      expect.objectContaining({
        label: '本周新增',
        value: '3',
        chart: { kind: 'bars', points: [0, 1, 0, 0, 2, 0, 0] },
      }),
      expect.objectContaining({
        label: '已暂停成员',
        value: '1',
        chart: { kind: 'bar', ratio: 0.1 },
      }),
    ]);
  });

  it('handles zero totals, declining/flat/null trends, and exposes getUserStats', async () => {
    const declining = buildUserStatCards({
      totalUsers: 0,
      activeUsers: 0,
      totalRoles: 1,
      totalPermissions: 5,
      suspendedUsers: 0,
      mfaEnabledUsers: 0,
      activeUsers30d: 2,
      previousActiveUsers30d: 4,
      activeUsers30dChangePercent: -50,
      dailyActiveTrend: [],
      newUsers7d: 0,
      dailyNewUsers: [],
    });
    expect(declining[0].trend).toBe('↓ 50.0%');
    expect(declining[0].trendTone).toBe('danger');
    expect(declining[0].subtitle).toBe('日均 0 人登录');
    expect(declining[1].value).toBe('0');
    expect(declining[3].ratio).toBeUndefined();

    const flat = buildUserStatCards({
      totalUsers: 2,
      activeUsers: 2,
      totalRoles: 1,
      totalPermissions: 5,
      suspendedUsers: 0,
      mfaEnabledUsers: 1,
      activeUsers30d: 2,
      previousActiveUsers30d: 2,
      activeUsers30dChangePercent: 0,
      dailyActiveTrend: [
        { date: '2026-12-16', count: 1 },
        { date: '2026-12-17', count: 2 },
      ],
      newUsers7d: 1,
      dailyNewUsers: [{ date: '2026-12-17', count: 1 }],
    });
    expect(flat[0].trend).toBe('持平 0.0%');
    expect(flat[0].trendTone).toBeUndefined();
    expect(flat[0].subtitle).toBe('日均 1.5 人登录');

    const cardsPromise = service.getUserStats();
    http.expectOne('/api/v1/dashboard/stats').flush({
      totalUsers: 1,
      activeUsers: 1,
      totalRoles: 1,
      totalPermissions: 1,
      suspendedUsers: 0,
      mfaEnabledUsers: 0,
      activeUsers30d: 1,
      previousActiveUsers30d: 0,
      activeUsers30dChangePercent: null,
      dailyActiveTrend: [{ date: '2026-12-17', count: 12 }],
      newUsers7d: 0,
      dailyNewUsers: [],
    });
    const cards = await cardsPromise;
    expect(cards[0].trend).toBeUndefined();
    expect(cards[0].subtitle).toBe('日均 12 人登录');
  });
});
