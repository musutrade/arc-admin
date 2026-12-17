import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_BASE_URL } from '../runtime-config';
import { DashboardApiService } from './dashboard-api.service';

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
});
