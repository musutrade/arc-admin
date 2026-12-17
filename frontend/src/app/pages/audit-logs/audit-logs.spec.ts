import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AuditLogApiService } from '../../core/api/audit-log-api.service';
import { PageAuditLog } from '../../generated/api/models/page-audit-log';

import { AuditLogs } from './audit-logs';

describe('AuditLogs', () => {
  let component: AuditLogs;
  let fixture: ComponentFixture<AuditLogs>;
  const auditPage = (id = 1): PageAuditLog => ({
    items: [
      {
        id,
        actorUserId: 1,
        actorUsername: 'admin',
        action: 'user.roles.update',
        targetType: 'user',
        targetId: 7,
        details: { roleIds: [2] },
        traceId: `audit-trace-${id}`,
        createdAt: '2026-08-08T00:00:00Z',
      },
    ],
    total: 1,
    page: 1,
    pageSize: 20,
  });
  const getAuditLogs = vi.fn(() => Promise.resolve(auditPage()));

  beforeEach(async () => {
    getAuditLogs.mockReset().mockImplementation(() => Promise.resolve(auditPage()));
    await TestBed.configureTestingModule({
      imports: [AuditLogs],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: AuditLogApiService,
          useValue: {
            getAuditLogs,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AuditLogs);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('renders localized audit event information', () => {
    expect(fixture.nativeElement.textContent).toContain('变更用户角色');
    expect(fixture.nativeElement.textContent).toContain('admin');
    expect(fixture.nativeElement.textContent).toContain('用户 #7');
    expect(fixture.nativeElement.textContent).toContain('audit-trace-1');
    expect(component.actionLabel('auth.session.revoked')).toBe('撤销认证会话');
    expect(component.actionLabel('department.create')).toBe('创建部门');
    expect(component.targetLabel({ ...auditPage().items[0], targetType: 'department' })).toBe(
      '部门 #7',
    );
    expect(component.targetLabel({ ...auditPage().items[0], targetId: null })).toBe('用户');
    expect(component.detailText({})).toBe('无附加信息');
  });

  it('filters by an action chosen from the menu and returns to the first page', async () => {
    component.page.set(2);
    const element: HTMLElement = fixture.nativeElement;
    element.querySelector<HTMLButtonElement>('.action-filter')!.click();
    await fixture.whenStable();
    const actions = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    actions.find((action) => action.textContent?.includes('创建部门'))!.click();
    await fixture.whenStable();
    expect(getAuditLogs).toHaveBeenLastCalledWith(1, 20, '', 'department.create', undefined);
    expect(element.querySelector('.action-filter')?.textContent).toContain('创建部门');
  });

  it('copies the trace id through CodeBadgeComponent', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const button = fixture.nativeElement.querySelector(
      'app-code-badge .copy-btn',
    ) as HTMLButtonElement;
    button.click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('audit-trace-1'));
    await fixture.whenStable();
    expect(button.getAttribute('aria-label')).toBe('已复制');
  });

  it('toggles expandable JSON details for audit rows', async () => {
    expect(component.isDetailsExpanded(1)).toBe(false);
    expect(fixture.nativeElement.querySelector('.details-json')).toBeNull();

    const toggleButton = fixture.nativeElement.querySelector(
      '.details-toggle',
    ) as HTMLButtonElement;
    toggleButton.click();
    await fixture.whenStable();

    expect(component.isDetailsExpanded(1)).toBe(true);
    const expanded = fixture.nativeElement.querySelector('.details-json') as HTMLPreElement;
    expect(expanded.textContent).toContain('"roleIds"');

    component.toggleDetails(1);
    await fixture.whenStable();
    expect(component.isDetailsExpanded(1)).toBe(false);
  });

  it('debounces search input and resets active filters', async () => {
    vi.useFakeTimers();
    getAuditLogs.mockClear();
    expect(component.hasActiveFilters()).toBe(false);

    const input = fixture.nativeElement.querySelector('app-search-input input') as HTMLInputElement;
    input.value = 'trace-1';
    input.dispatchEvent(new Event('input'));
    expect(getAuditLogs).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(300);
    expect(getAuditLogs).toHaveBeenLastCalledWith(1, 20, 'trace-1', '', undefined);
    expect(component.hasActiveFilters()).toBe(true);

    component.resetFilters();
    expect(component.keyword()).toBe('');
    expect(component.action()).toBe('');
    expect(component.hasActiveFilters()).toBe(false);
    expect(getAuditLogs).toHaveBeenLastCalledWith(1, 20, '', '', undefined);

    vi.useRealTimers();
  });

  it('ignores a stale response after a newer filter request completes', async () => {
    let resolveOlder!: (page: PageAuditLog) => void;
    let resolveNewer!: (page: PageAuditLog) => void;
    getAuditLogs
      .mockImplementationOnce(() => new Promise((resolve) => (resolveOlder = resolve)))
      .mockImplementationOnce(() => new Promise((resolve) => (resolveNewer = resolve)));

    component.search('旧条件');
    component.filterAction('user.update');
    resolveNewer(auditPage(2));
    await vi.waitFor(() => expect(component.logs()[0]?.id).toBe(2));
    resolveOlder(auditPage(3));
    await Promise.resolve();
    expect(component.logs()[0]?.id).toBe(2);
    expect(component.loading()).toBe(false);
  });

  it('handles load errors, retry, and cursor pagination', async () => {
    getAuditLogs.mockRejectedValueOnce(new Error('network'));
    component.retry();
    await vi.waitFor(() => expect(component.error()).toBe('审计日志加载失败，请稍后重试'));

    getAuditLogs.mockResolvedValueOnce(auditPage(1));
    component.retry();
    await vi.waitFor(() => expect(component.error()).toBeNull());

    component.total.set(40);
    component.nextCursor.set('1723075200000000.1');

    component.goToPage(2);
    await vi.waitFor(() =>
      expect(getAuditLogs).toHaveBeenLastCalledWith(2, 20, '', '', '1723075200000000.1'),
    );

    getAuditLogs.mockResolvedValueOnce({
      ...auditPage(200001),
      total: 200001,
      page: 1,
      nextCursor: null,
    });
    component.total.set(200001);
    component.page.set(10000);
    component.nextCursor.set('1723075200000000.200000');
    await fixture.whenStable();

    const nextButton = fixture.nativeElement.querySelector(
      'button[aria-label="下一页"]',
    ) as HTMLButtonElement;
    nextButton.click();
    await vi.waitFor(() =>
      expect(getAuditLogs).toHaveBeenLastCalledWith(10001, 20, '', '', '1723075200000000.200000'),
    );
    await fixture.whenStable();
    expect(component.page()).toBe(10001);
    expect(component.logs()[0]?.id).toBe(200001);

    getAuditLogs.mockResolvedValueOnce({
      ...auditPage(200000),
      total: 200001,
      page: 10000,
      nextCursor: '1723075200000000.200000',
    });
    const prevButton = fixture.nativeElement.querySelector(
      'button[aria-label="上一页"]',
    ) as HTMLButtonElement;
    prevButton.click();
    await vi.waitFor(() => expect(component.page()).toBe(10000));
    await vi.waitFor(() => expect(component.logs()[0]?.id).toBe(200000));
  });

  it('cancels pending debounced search when reset filters is clicked within 300ms', async () => {
    vi.useFakeTimers();
    try {
      getAuditLogs.mockClear();
      const input = fixture.nativeElement.querySelector(
        'app-search-input input',
      ) as HTMLInputElement;
      input.value = 'sally';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();

      const resetButton = fixture.nativeElement.querySelector(
        'button[aria-label="重置审计日志筛选条件"]',
      ) as HTMLButtonElement;
      expect(resetButton.disabled).toBe(false);
      resetButton.click();
      fixture.detectChanges();

      expect(input.value).toBe('');
      expect(component.keyword()).toBe('');

      await vi.advanceTimersByTimeAsync(400);
      fixture.detectChanges();

      expect(input.value).toBe('');
      expect(component.keyword()).toBe('');
      expect(getAuditLogs).toHaveBeenCalledTimes(1);
      expect(getAuditLogs).toHaveBeenLastCalledWith(1, 20, '', '', undefined);
    } finally {
      vi.useRealTimers();
    }
  });
});
