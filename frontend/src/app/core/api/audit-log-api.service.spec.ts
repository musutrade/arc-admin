import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_BASE_URL } from '../runtime-config';
import { AuditLogApiService } from './audit-log-api.service';

describe('AuditLogApiService', () => {
  let service: AuditLogApiService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: '/api/v1' },
      ],
    });
    service = TestBed.inject(AuditLogApiService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('loads filtered audit logs in page mode without cursor or target', async () => {
    const result = service.getAuditLogs(1, 20, ' admin ', 'user.update');
    const request = http.expectOne(
      (candidate) =>
        candidate.url === '/api/v1/audit-logs' &&
        candidate.params.get('page') === '1' &&
        candidate.params.get('pageSize') === '20' &&
        candidate.params.get('keyword') === 'admin' &&
        candidate.params.get('action') === 'user.update' &&
        !candidate.params.has('cursor') &&
        !candidate.params.has('targetType') &&
        !candidate.params.has('targetId'),
    );
    request.flush({ items: [], total: 0, page: 1, pageSize: 20 });
    await expect(result).resolves.toEqual({ items: [], total: 0, page: 1, pageSize: 20 });
  });

  it('omits page when loading audit logs in cursor mode with blank targetType', async () => {
    const result = service.getAuditLogs(10001, 20, ' ', '', 'cursor-token', { targetType: '  ' });
    const request = http.expectOne(
      (candidate) =>
        candidate.url === '/api/v1/audit-logs' &&
        !candidate.params.has('page') &&
        candidate.params.get('pageSize') === '20' &&
        !candidate.params.has('keyword') &&
        !candidate.params.has('action') &&
        !candidate.params.has('targetType') &&
        !candidate.params.has('targetId') &&
        candidate.params.get('cursor') === 'cursor-token',
    );
    request.flush({ items: [], total: 200001, page: 1, pageSize: 20, nextCursor: null });
    await expect(result).resolves.toEqual({
      items: [],
      total: 200001,
      page: 1,
      pageSize: 20,
      nextCursor: null,
    });
  });

  it('passes targetType, targetId, and cursor together when filtering by audit target', async () => {
    const result = service.getAuditLogs(1, 3, '', '', 'cursor-2', {
      targetType: ' user ',
      targetId: 42,
    });
    const request = http.expectOne(
      (candidate) =>
        candidate.url === '/api/v1/audit-logs' &&
        !candidate.params.has('page') &&
        candidate.params.get('pageSize') === '3' &&
        candidate.params.get('cursor') === 'cursor-2' &&
        candidate.params.get('targetType') === 'user' &&
        candidate.params.get('targetId') === '42',
    );
    request.flush({ items: [], total: 0, page: 1, pageSize: 3 });
    await expect(result).resolves.toEqual({ items: [], total: 0, page: 1, pageSize: 3 });
  });
});
