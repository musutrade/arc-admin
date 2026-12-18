import { HttpErrorResponse } from '@angular/common/http';
import { BreakpointObserver, BreakpointState } from '@angular/cdk/layout';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { provideRouter, Router } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { AuditLogApiService } from '../../core/api/audit-log-api.service';
import { DashboardApiService } from '../../core/api/dashboard-api.service';
import { DepartmentApiService } from '../../features/departments/data-access/department-api.service';
import { DEPARTMENT_PERMISSIONS } from '../../features/departments/departments.permissions';
import { RoleApiService } from '../../core/api/role-api.service';
import { UserApiService } from '../../core/api/user-api.service';
import { AuthService } from '../../core/auth.service';
import { Role, User } from '../../core/models';
import { ModuleUnlockService } from '../../core/module-unlock.service';
import { SIDEBAR_BREAKPOINTS, SidebarService } from '../../core/sidebar.service';
import { By } from '@angular/platform-browser';
import { vi } from 'vitest';
import { MemberPanel } from './member-panel';
import { UsersPage } from './users';

const USERS: User[] = Array.from({ length: 12 }, (_, index) => ({
  id: String(index + 1),
  username: index === 0 ? 'sarah' : `user${index + 1}`,
  name: index === 0 ? 'Sarah Jenkins' : `User ${index + 1}`,
  email: index === 0 ? 'sarah@example.com' : `user${index + 1}@example.com`,
  departmentId: 1,
  roles: [index === 0 ? 'Auditor' : index % 2 === 0 ? 'Viewer' : 'Editor'],
  mfaEnabled: index === 0 || index === 2,
  mfaMethods: index === 0 ? ['totp', 'passkey'] : index === 2 ? ['totp'] : [],
  status: index === 1 ? 'suspended' : index % 3 === 0 ? 'inactive' : 'active',
  lastLogin: '2026-08-01T00:00:00Z',
  createdAt: '2026-01-01T00:00:00Z',
  avatarColor: '#165dff',
}));

const ROLES: Role[] = [
  {
    id: '10',
    code: 'super_admin',
    name: 'Super Admin',
    category: '系统',
    description: '',
    icon: 'shield',
    color: 'danger',
    dataScope: 'all',
    members: 1,
    isActive: true,
    permissionGroupIds: [],
  },
  {
    id: '11',
    code: 'auditor',
    name: 'Auditor',
    category: '审计',
    description: '',
    icon: 'fact_check',
    color: 'primary',
    dataScope: 'organization',
    members: 1,
    isActive: true,
    permissionGroupIds: [],
  },
  {
    id: '12',
    code: 'inactive_role',
    name: 'Inactive',
    category: '其他',
    description: '',
    icon: 'block',
    color: 'neutral',
    dataScope: 'self',
    members: 0,
    isActive: false,
    permissionGroupIds: [],
  },
];

const getUsers = vi.fn(async (query: Parameters<UserApiService['getUsers']>[0]) => {
  const keyword = query.keyword?.toLowerCase();
  const filtered = USERS.filter(
    (user) =>
      (!keyword ||
        user.username.toLowerCase().includes(keyword) ||
        user.name.toLowerCase().includes(keyword) ||
        user.email.toLowerCase().includes(keyword)) &&
      (!query.role || user.roles.includes(query.role)) &&
      (!query.status || user.status === query.status),
  );
  const start = (query.page - 1) * query.pageSize;
  return {
    items: filtered.slice(start, start + query.pageSize),
    total: filtered.length,
    page: query.page,
    pageSize: query.pageSize,
    roleOptions: ['Auditor', 'Editor', 'Viewer'],
  };
});
const createUser = vi.fn(async () => USERS[0]);
const updateUser = vi.fn(async () => USERS[0]);
const deleteUser = vi.fn(async () => undefined);
const assignUserRoles = vi.fn(async () => undefined);
const batchDeleteUsers = vi.fn(async () => undefined);
const batchAssignUserRoles = vi.fn(async () => undefined);
const userApiStub: Partial<UserApiService> = {
  getUsers,
  createUser,
  updateUser,
  deleteUser,
  assignUserRoles,
  batchDeleteUsers,
  batchAssignUserRoles,
};
const getRoles = vi.fn(async () => ROLES);
const AUDIT_ITEMS = [
  {
    id: 4,
    targetType: 'user',
    targetId: 1,
    action: 'user.login',
    actorUsername: 'sarah',
    createdAt: '2026-08-02T04:00:00Z',
  },
  {
    id: 3,
    targetType: 'role',
    targetId: 1,
    action: 'role.create',
    actorUsername: 'other-user',
    createdAt: '2026-08-01T04:00:00Z',
  },
  {
    id: 2,
    targetType: 'user',
    targetId: 2,
    action: 'user.login',
    actorUsername: 'other-user',
    createdAt: '2026-08-01T04:00:00Z',
  },
];
const getAuditLogs = vi.fn(
  async (
    _page: number,
    pageSize: number,
    _keyword?: string,
    _action?: string,
    _cursor?: string,
    target?: { targetType?: string; targetId?: number },
  ) => ({
    items: AUDIT_ITEMS.filter(
      (item) =>
        (!target?.targetType || item.targetType === target.targetType) &&
        (target?.targetId === undefined || item.targetId === target.targetId),
    ).slice(0, pageSize),
  }),
);
const roleApiStub: Partial<RoleApiService> = { getRoles };
const listDepartments = vi.fn(async () => [
  { id: 1, name: '研发部', status: 'active', depth: 0 },
  { id: 2, name: '产品部', status: 'active', depth: 1 },
]);
const getDashboardSummary = vi.fn(async () => ({
  stats: {
    totalUsers: 12,
    activeUsers: 8,
    totalRoles: 4,
    totalPermissions: 19,
    suspendedUsers: 3,
    mfaEnabledUsers: 6,
    activeUsers30d: 9,
    previousActiveUsers30d: 8,
    activeUsers30dChangePercent: 12.5,
    dailyActiveTrend: [
      { date: '2026-12-16', count: 3 },
      { date: '2026-12-17', count: 5 },
    ],
    newUsers7d: 2,
    dailyNewUsers: [
      { date: '2026-12-11', count: 0 },
      { date: '2026-12-12', count: 1 },
      { date: '2026-12-13', count: 0 },
      { date: '2026-12-14', count: 0 },
      { date: '2026-12-15', count: 1 },
      { date: '2026-12-16', count: 0 },
      { date: '2026-12-17', count: 0 },
    ],
  },
  cards: [
    {
      label: '活跃成员 · 近 30 天',
      value: '9',
      trend: '↑ 12.5%',
      trendTone: 'success' as const,
      subtitle: '日均 4 人登录',
      chart: { kind: 'area' as const, points: [3, 5] },
    },
    {
      label: '二次验证覆盖',
      value: '50',
      unit: '%',
      subtitle: '6 / 12 人',
      chart: { kind: 'ring' as const, ratio: 0.5 },
    },
    {
      label: '本周新增',
      value: '2',
      subtitle: '近 7 天新增成员',
      chart: { kind: 'bars' as const, points: [0, 1, 0, 0, 1, 0, 0] },
    },
    {
      label: '已暂停成员',
      value: '3',
      ratio: 0.25,
      subtitle: '共 12 人 · 启用 8 人',
      chart: { kind: 'bar' as const, ratio: 0.25 },
    },
  ],
}));
const dashboardApiStub: Partial<DashboardApiService> = {
  getDashboardSummary,
};
const grantedPermissions = signal<ReadonlySet<string>>(new Set(['dashboard:analytics:read']));
const currentUserState = signal<{
  id: number;
  username: string;
  displayName: string;
  email: string | null;
  departmentId: number | null;
  status: 'active' | 'inactive' | 'suspended';
  roles: string[];
  mfaEnabled: boolean;
  mfaMethods: ('totp' | 'passkey')[];
  lastLoginAt: string | null;
  createdAt: string;
} | null>(null);
const issueStepUp = vi.fn(async () => ({ token: 'user-step-up', expiresAt: '' }));
const refreshSession = vi.fn(async () => undefined);
const authServiceStub: Partial<AuthService> = {
  hasPermission: (code) => grantedPermissions().has(code),
  currentUser: currentUserState.asReadonly(),
  issueStepUp,
  refreshSession,
};
const ensureModuleUnlock = vi.fn(async () => true);

function breakpointStateForWidth(width: number): BreakpointState {
  const breakpoints: Record<string, boolean> = {
    [SIDEBAR_BREAKPOINTS.mobile]: width <= 768,
    [SIDEBAR_BREAKPOINTS.tabletOrSmaller]: width <= 1024,
    [SIDEBAR_BREAKPOINTS.dockCollapsedPanel]: width >= 1281,
    [SIDEBAR_BREAKPOINTS.dockExpandedPanel]: width >= 1440,
  };
  return { matches: Object.values(breakpoints).some(Boolean), breakpoints };
}

describe('UsersPage', () => {
  let fixture: ComponentFixture<UsersPage>;
  let page: UsersPage;
  let breakpoint$: BehaviorSubject<BreakpointState>;

  beforeEach(async () => {
    localStorage.clear();
    breakpoint$ = new BehaviorSubject<BreakpointState>(breakpointStateForWidth(1024));
    getUsers.mockClear();
    getAuditLogs.mockClear();
    createUser.mockClear();
    updateUser.mockClear();
    deleteUser.mockClear();
    assignUserRoles.mockClear();
    batchDeleteUsers.mockClear();
    batchAssignUserRoles.mockClear();
    getRoles.mockClear();
    listDepartments.mockClear();
    getDashboardSummary.mockClear();
    issueStepUp.mockClear();
    refreshSession.mockClear();
    ensureModuleUnlock.mockReset();
    ensureModuleUnlock.mockResolvedValue(true);
    grantedPermissions.set(new Set(['dashboard:analytics:read']));
    currentUserState.set(null);

    await TestBed.configureTestingModule({
      imports: [UsersPage],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: BreakpointObserver, useValue: { observe: () => breakpoint$.asObservable() } },
        { provide: AuditLogApiService, useValue: { getAuditLogs } },
        { provide: UserApiService, useValue: userApiStub },
        { provide: DashboardApiService, useValue: dashboardApiStub },
        { provide: RoleApiService, useValue: roleApiStub },
        { provide: DepartmentApiService, useValue: { list: listDepartments } },
        { provide: AuthService, useValue: authServiceStub },
        { provide: ModuleUnlockService, useValue: { ensure: ensureModuleUnlock } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(UsersPage);
    page = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('loads users and finishes loading on init', () => {
    expect(page.users().length).toBe(page.pageSize);
    expect(page.total()).toBe(USERS.length);
    expect(page.loading()).toBe(false);
  });

  it('opens the selected member on row click, queries exact user audit logs, shows MFA summary, and restores focus on close', async () => {
    const firstRow = fixture.nativeElement.querySelector('tbody tr.member-row') as HTMLElement;
    const trigger = firstRow.querySelector('.open-detail') as HTMLButtonElement;
    firstRow.click();
    await fixture.whenStable();
    expect(page.member()).toBe(USERS[0]);
    expect(TestBed.inject(Router).url).toContain('member=1');
    expect(getAuditLogs).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('.sheet footer')).toBeNull();
    expect(fixture.nativeElement.querySelector('.sheet')?.textContent).toContain(
      '已绑定 TOTP 动态口令',
    );
    expect(fixture.nativeElement.querySelector('.sheet')?.textContent).toContain(
      '已绑定设备通行密钥',
    );
    grantedPermissions.set(new Set(['audit:logs:read', 'user:write']));
    await fixture.whenStable();
    expect(getAuditLogs).toHaveBeenCalledWith(1, 3, '', '', undefined, {
      targetType: 'user',
      targetId: 1,
    });
    const timeline = fixture.nativeElement.querySelector('.timeline') as HTMLElement;
    expect(timeline.textContent).toContain('sarah');
    expect(timeline.textContent).not.toContain('other-user');
    fixture.nativeElement.querySelector('[aria-label="关闭成员详情"]').click();
    await fixture.whenStable();
    expect(page.member()).toBeUndefined();
    expect(TestBed.inject(Router).url).not.toContain('member');
    expect(document.activeElement).toBe(trigger);
  });

  it('supports inline role picker and unsaved-change discard confirmation inside MemberPanel without opening UserEditorDialog', async () => {
    grantedPermissions.set(
      new Set([
        'dashboard:analytics:read',
        'user:write',
        'user:roles:write',
        DEPARTMENT_PERMISSIONS.read,
      ]),
    );
    fixture.destroy();
    fixture = TestBed.createComponent(UsersPage);
    page = fixture.componentInstance;
    await fixture.whenStable();

    const trigger = fixture.nativeElement.querySelector('.open-detail') as HTMLButtonElement;
    trigger.click();
    await fixture.whenStable();

    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const dialogOpen = vi
      .spyOn(dialog, 'open')
      .mockReturnValueOnce({ afterClosed: () => of(false) } as never)
      .mockReturnValueOnce({ afterClosed: () => of(true) } as never);

    const addRoleBtn = fixture.nativeElement.querySelector(
      'button[aria-label="添加或调整成员角色"]',
    ) as HTMLButtonElement;
    addRoleBtn.click();
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('app-member-panel app-role-picker')).not.toBeNull();
    expect(dialogOpen).not.toHaveBeenCalled();

    const nameInput = fixture.nativeElement.querySelector(
      '#member-display-name',
    ) as HTMLInputElement;
    nameInput.value = 'Sarah Updated';
    nameInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    const closeBtn = fixture.nativeElement.querySelector(
      '[aria-label="关闭成员详情"]',
    ) as HTMLButtonElement;
    closeBtn.click();
    await fixture.whenStable();
    expect(dialogOpen).toHaveBeenCalledTimes(1);
    expect(page.member()?.id).toBe('1');

    closeBtn.click();
    await fixture.whenStable();
    expect(dialogOpen).toHaveBeenCalledTimes(2);
    expect(page.member()).toBeUndefined();
  });

  it('accepts member links from global search and clears the panel when filtering', async () => {
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/?search=sarah&member=1');
    await fixture.whenStable();
    expect(page.member()?.username).toBe('sarah');
    expect(page.search()).toBe('sarah');
    expect(page.total()).toBe(1);
    page.resetFilters();
    await fixture.whenStable();
    expect(page.member()).toBeUndefined();
    expect(page.total()).toBe(USERS.length);
    expect(router.url).toBe('/');
  });

  it('opens the first member on a wide screen and respects an explicit close on return', async () => {
    breakpoint$.next(breakpointStateForWidth(1440));
    window.sessionStorage.removeItem('arc-admin-member-panel');
    try {
      grantedPermissions.set(new Set([DEPARTMENT_PERMISSIONS.read, 'role:directory:read']));
      fixture.destroy();
      fixture = TestBed.createComponent(UsersPage);
      await fixture.whenStable();
      const widePage = fixture.componentInstance;
      expect(widePage.member()?.id).toBe('1');
      expect(widePage.departmentName(USERS[0])).toBe('研发部');
      expect(widePage.departmentName({ ...USERS[0], departmentId: null })).toBe('未分配');
      expect(widePage.departmentName({ ...USERS[0], departmentId: 9 })).toBe('部门 #9');
      expect(widePage.roleColors().get('Auditor')).toBe('primary');
      widePage.closeMember();
      await fixture.whenStable();
      fixture.destroy();
      fixture = TestBed.createComponent(UsersPage);
      await fixture.whenStable();
      expect(fixture.componentInstance.member()).toBeUndefined();
    } finally {
      window.sessionStorage.removeItem('arc-admin-member-panel');
    }
  });

  it('uses dashboard counts for unfiltered segments, renders bento charts and MFA column, and supports MFA filtering', async () => {
    expect(page.statusOptions().map((option) => option.count)).toEqual([12, 8, 3, 1]);
    expect(fixture.nativeElement.querySelector('app-stats-grid .area-chart')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('app-stats-grid .ring')).not.toBeNull();
    expect(fixture.nativeElement.querySelectorAll('app-stats-grid .stat-bars .bar')).toHaveLength(
      7,
    );
    expect(
      fixture.nativeElement.querySelectorAll('.cell-mfa .mfa-status.enabled').length,
    ).toBeGreaterThan(0);

    grantedPermissions.set(new Set(['user:roles:write']));
    await fixture.whenStable();
    const toggle = fixture.nativeElement.querySelector('.batch-toggle') as HTMLButtonElement;
    toggle.click();
    page.toggleRow('2', true);
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.batch-actions')).not.toBeNull();
    toggle.click();
    expect(page.selectedCount()).toBe(0);

    getUsers.mockClear();
    page.applyMfaFilter('enabled');
    await vi.waitFor(() =>
      expect(getUsers).toHaveBeenCalledWith(expect.objectContaining({ mfaEnabled: true })),
    );
    expect(page.statusOptions().every((option) => option.count === undefined)).toBe(true);
    page.applyRoleFilter('Auditor');
    expect(page.statusOptions().every((option) => option.count === undefined)).toBe(true);
  });

  it('formats UTC login times in China Standard Time', async () => {
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('2026-08-01 08:00');
  });

  it('uses server-provided role options', () => {
    const roles = page.roleOptions();
    expect(roles).toContain('Auditor');
  });

  it('does not reload dashboard statistics while filtering or paging', async () => {
    expect(getDashboardSummary).toHaveBeenCalledTimes(1);
    page.goToPage(2);
    await vi.waitFor(() => expect(getUsers).toHaveBeenCalledTimes(2));
    page.applyRoleFilter('Auditor');
    await vi.waitFor(() => expect(getUsers).toHaveBeenCalledTimes(3));
    expect(getDashboardSummary).toHaveBeenCalledTimes(1);
  });

  it('sends a debounced keyword from the search input to the server', async () => {
    vi.useFakeTimers();
    getUsers.mockClear();
    const input = fixture.nativeElement.querySelector('app-search-input input') as HTMLInputElement;
    input.value = 'sarah';
    input.dispatchEvent(new Event('input'));
    expect(getUsers).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(300);
    expect(getUsers).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 1, keyword: 'sarah' }),
    );
    vi.useRealTimers();
  });

  it('cancels pending debounced search when reset filters is clicked within 300ms', async () => {
    vi.useFakeTimers();
    try {
      getUsers.mockClear();
      const input = fixture.nativeElement.querySelector(
        'app-search-input input',
      ) as HTMLInputElement;
      input.value = 'sally';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();

      const resetButton = fixture.nativeElement.querySelector(
        'button[aria-label="重置用户筛选条件"]',
      ) as HTMLButtonElement;
      expect(resetButton.disabled).toBe(false);
      resetButton.click();
      fixture.detectChanges();

      expect(input.value).toBe('');
      expect(page.search()).toBe('');

      await vi.advanceTimersByTimeAsync(400);
      fixture.detectChanges();

      expect(input.value).toBe('');
      expect(page.search()).toBe('');
      expect(getUsers).toHaveBeenCalledTimes(1);
      expect(getUsers.mock.calls[0]?.[0]?.keyword).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('tracks active filter count and keeps the table mounted while refreshing', async () => {
    expect(page.activeFilterCount()).toBe(0);
    expect(page.hasActiveFilters()).toBe(false);
    const resetButton = fixture.nativeElement.querySelector(
      'button[aria-label="重置用户筛选条件"]',
    ) as HTMLButtonElement;
    expect(resetButton.disabled).toBe(true);

    let resolveNext!: (value: Awaited<ReturnType<typeof getUsers>>) => void;
    getUsers.mockImplementationOnce(() => new Promise((resolve) => (resolveNext = resolve)));
    page.searchUsers('sarah');
    await fixture.whenStable();

    expect(page.activeFilterCount()).toBe(1);
    expect(page.hasActiveFilters()).toBe(true);
    expect(resetButton.disabled).toBe(false);
    expect(fixture.nativeElement.querySelector('.table-refresh-bar')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.users-table')).not.toBeNull();

    resolveNext({
      items: [USERS[0]],
      total: 1,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });
    await vi.waitFor(() => expect(page.loading()).toBe(false));
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('显示第 1-1 条，共 1 条');
  });

  it('sends role filtering to the server', async () => {
    page.applyRoleFilter('Auditor');
    await vi.waitFor(() =>
      expect(getUsers).toHaveBeenLastCalledWith(expect.objectContaining({ role: 'Auditor' })),
    );
  });

  it('sends status filtering to the server', async () => {
    page.applyStatusFilter('suspended');
    await vi.waitFor(() =>
      expect(getUsers).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'suspended' })),
    );
  });

  it('resets filters, sorting and page', async () => {
    page.applyRoleFilter('Auditor');
    page.goToPage(2);
    page.applySort('displayName:asc');
    page.resetFilters();
    expect(page.search()).toBe('');
    expect(page.roleFilter()).toBe('all');
    expect(page.statusFilter()).toBe('all');
    expect(page.sortOption()).toBe('createdAt:desc');
    expect(page.page()).toBe(1);
    await vi.waitFor(() =>
      expect(getUsers).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 1, sortBy: 'createdAt', sortDirection: 'desc' }),
      ),
    );
  });

  it('requests pages with correct totals and bounds', async () => {
    const expectedPages = Math.ceil(USERS.length / page.pageSize);
    expect(page.totalPages()).toBe(expectedPages);
    page.goToPage(99);
    expect(page.page()).toBe(expectedPages);
    await vi.waitFor(() =>
      expect(getUsers).toHaveBeenLastCalledWith(expect.objectContaining({ page: expectedPages })),
    );
    page.goToPage(-5);
    expect(page.page()).toBe(1);
    await vi.waitFor(() =>
      expect(getUsers).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 })),
    );
  });

  it('renders pagination summary and ellipsis for long result sets', async () => {
    page.total.set(200);
    page.page.set(10);
    await fixture.whenStable();

    expect(fixture.nativeElement.textContent).toContain('显示第 91-100 条，共 200 条');
    expect(fixture.nativeElement.querySelectorAll('.page-ellipsis').length).toBe(2);
  });

  it('tracks row selection and toggleAll while excluding the current user', () => {
    currentUserState.set({
      id: 1,
      username: 'sarah',
      displayName: 'Sarah Jenkins',
      email: 'sarah@example.com',
      departmentId: 1,
      status: 'active',
      roles: ['Auditor'],
      mfaEnabled: false,
      mfaMethods: [],
      lastLoginAt: null,
      createdAt: '2026-01-01T00:00:00Z',
    });

    page.toggleRow('1', true);
    expect(page.selectedCount()).toBe(0);

    page.toggleRow('2', true);
    expect(page.selected().has('2')).toBe(true);
    page.toggleRow('2', false);
    expect(page.selected().has('2')).toBe(false);

    page.toggleAll(true);
    expect(page.selected().has('1')).toBe(false);
    expect(page.selectedCount()).toBe(page.pageSize - 1);

    page.toggleAll(false);
    expect(page.selectedCount()).toBe(0);
  });

  it('resets password, toggles status, and deletes a single user with step-up auth', async () => {
    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const snackBar = (page as unknown as { snackBar: MatSnackBar }).snackBar;
    const openSnackBar = vi.spyOn(snackBar, 'open').mockImplementation(() => null as never);

    vi.spyOn(dialog, 'open')
      .mockReturnValueOnce({ afterClosed: () => of(undefined) } as never)
      .mockReturnValueOnce({ afterClosed: () => of('NewPass123!') } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '123456' }),
      } as never)
      .mockReturnValueOnce({ afterClosed: () => of(true) } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '' }),
      } as never)
      .mockReturnValueOnce({ afterClosed: () => of(true) } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '' }),
      } as never)
      .mockReturnValueOnce({ afterClosed: () => of(true) } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '' }),
      } as never);

    await page.onResetPassword(USERS[0]);
    expect(updateUser).not.toHaveBeenCalled();

    await page.onResetPassword(USERS[0]);
    expect(updateUser).toHaveBeenCalledWith('1', { password: 'NewPass123!' }, 'user-step-up');

    await page.onToggleStatus(USERS[0]);
    expect(updateUser).toHaveBeenCalledWith('1', { status: 'active' }, 'user-step-up');

    await page.onToggleStatus(USERS[2]);
    expect(updateUser).toHaveBeenCalledWith('3', { status: 'suspended' }, 'user-step-up');

    await page.onDelete(USERS[2]);
    expect(deleteUser).toHaveBeenCalledWith('3', 'user-step-up');
    expect(openSnackBar).toHaveBeenCalled();
  });

  it('performs batch delete and batch role assignment for selected users', async () => {
    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const snackBar = (page as unknown as { snackBar: MatSnackBar }).snackBar;
    const openSnackBar = vi.spyOn(snackBar, 'open').mockImplementation(() => null as never);

    await page.deleteSelected();
    expect(openSnackBar).toHaveBeenCalledWith(
      '请选择可删除的用户，当前登录账号不能删除',
      '关闭',
      expect.objectContaining({ duration: 5000 }),
    );

    await page.changeSelectedRoles();
    expect(getRoles).not.toHaveBeenCalled();

    page.toggleRow('2', true);
    page.toggleRow('3', true);

    vi.spyOn(dialog, 'open')
      .mockReturnValueOnce({ afterClosed: () => of(true) } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '' }),
      } as never)
      .mockReturnValueOnce({ afterClosed: () => of(['11']) } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '654321' }),
      } as never);

    await page.deleteSelected();
    expect(batchDeleteUsers).toHaveBeenCalledWith(['2', '3'], 'user-step-up');

    page.toggleRow('2', true);
    await page.changeSelectedRoles();
    expect(batchAssignUserRoles).toHaveBeenCalledWith(['2'], ['11'], 'user-step-up');
  });

  it('creates and edits users through the editor workflow with module unlock and step-up', async () => {
    grantedPermissions.set(
      new Set([
        'dashboard:analytics:read',
        'user:write',
        'user:admin:deactivate',
        'user:admin:reset_password',
        'user:roles:write',
        DEPARTMENT_PERMISSIONS.read,
      ]),
    );
    currentUserState.set({
      id: 99,
      username: 'root',
      displayName: 'Root',
      email: 'root@example.com',
      departmentId: 1,
      status: 'active',
      roles: ['Super Admin'],
      mfaEnabled: true,
      mfaMethods: ['totp'],
      lastLoginAt: null,
      createdAt: '2026-01-01T00:00:00Z',
    });

    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const snackBar = (page as unknown as { snackBar: MatSnackBar }).snackBar;
    const openSnackBar = vi.spyOn(snackBar, 'open').mockImplementation(() => null as never);

    vi.spyOn(dialog, 'open')
      .mockReturnValueOnce({
        afterClosed: () =>
          of({
            username: 'alice',
            password: 'Password123!',
            displayName: 'Alice',
            email: 'alice@example.com',
            departmentId: 1,
            status: 'active',
            roleIds: [],
          }),
      } as never)
      .mockReturnValueOnce({
        afterClosed: () =>
          of({
            username: 'bob',
            password: 'Password123!',
            displayName: 'Bob',
            email: '',
            departmentId: 2,
            status: 'inactive',
            roleIds: ['11'],
          }),
      } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '123456' }),
      } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '' }),
      } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '' }),
      } as never);

    page.grantableRoles.set(ROLES.filter((role) => role.code !== 'super_admin'));
    page.departmentList.set([
      {
        id: 1,
        organizationId: 1,
        parentId: null,
        code: 'rd',
        name: '研发部',
        status: 'active',
        depth: 0,
        memberCount: 1,
        childCount: 0,
        createdAt: '',
        updatedAt: '',
      },
      {
        id: 2,
        organizationId: 1,
        parentId: 1,
        code: 'pm',
        name: '产品部',
        status: 'active',
        depth: 1,
        memberCount: 0,
        childCount: 0,
        createdAt: '',
        updatedAt: '',
      },
    ]);

    await page.onCreate();
    expect(ensureModuleUnlock).toHaveBeenCalledWith('users', '用户管理');
    expect(createUser).toHaveBeenCalledWith(
      expect.objectContaining({ username: 'alice', departmentId: 1 }),
      undefined,
    );

    await page.onCreate();
    expect(createUser).toHaveBeenCalledWith(
      expect.objectContaining({
        username: 'bob',
        email: null,
        departmentId: 2,
        status: 'inactive',
        roleIds: [11],
      }),
      'user-step-up',
    );

    await page.onSaveMember(USERS[0], {
      displayName: 'Sarah Jenkins',
      email: 'sarah@example.com',
      departmentId: 1,
      roleIds: ['11'],
    });
    expect(openSnackBar).toHaveBeenCalledWith(
      '未检测到需要保存的变更',
      '关闭',
      expect.objectContaining({ duration: 3000 }),
    );

    await page.onSaveMember(USERS[0], {
      displayName: 'Sarah J.',
      email: 'sarah@example.com',
      departmentId: 1,
      roleIds: ['11'],
    });
    expect(updateUser).toHaveBeenCalledWith(
      '1',
      { displayName: 'Sarah J.', email: 'sarah@example.com' },
      undefined,
    );

    await page.onSaveMember(USERS[0], {
      displayName: 'Sarah J.',
      email: '',
      departmentId: 2,
      roleIds: [],
    });
    expect(updateUser).toHaveBeenCalledWith(
      '1',
      {
        displayName: 'Sarah J.',
        email: null,
        departmentId: 2,
      },
      'user-step-up',
    );
    expect(assignUserRoles).toHaveBeenCalledWith('1', [], 'user-step-up');

    issueStepUp.mockRejectedValueOnce(new HttpErrorResponse({ status: 401 }));
    vi.spyOn(dialog, 'open')
      .mockReturnValueOnce({ afterClosed: () => of(true) } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'bad', totpCode: '' }),
      } as never);
    await page.onDelete(USERS[2]);
    expect(openSnackBar).toHaveBeenCalledWith(
      '身份再认证失败',
      '关闭',
      expect.objectContaining({ duration: 5000 }),
    );
  });

  it('refreshes session once per mutation and refreshes table when profile update succeeds before role assignment fails', async () => {
    grantedPermissions.set(new Set(['dashboard:analytics:read', 'user:write', 'user:roles:write']));
    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const snackBar = (page as unknown as { snackBar: MatSnackBar }).snackBar;
    const openSnackBar = vi.spyOn(snackBar, 'open').mockImplementation(() => null as never);

    vi.spyOn(dialog, 'open')
      .mockReturnValueOnce({ afterClosed: () => of(true) } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '' }),
      } as never);
    refreshSession.mockClear();
    await page.onDelete(USERS[2]);
    expect(refreshSession).toHaveBeenCalledTimes(1);

    page.grantableRoles.set(ROLES.filter((role) => role.code !== 'super_admin'));
    vi.spyOn(dialog, 'open').mockReturnValueOnce({
      afterClosed: () => of({ currentPassword: 'pwd', totpCode: '' }),
    } as never);
    assignUserRoles.mockRejectedValueOnce(new HttpErrorResponse({ status: 500 }));
    getUsers.mockClear();

    await page.onSaveMember(USERS[0], {
      displayName: 'Sarah Partial',
      email: 'sarah@example.com',
      departmentId: 1,
      roleIds: [],
    });
    expect(updateUser).toHaveBeenCalled();
    expect(getUsers).toHaveBeenCalledTimes(1);
    expect(openSnackBar).toHaveBeenCalledWith(
      '操作失败，请稍后重试',
      '关闭',
      expect.objectContaining({ duration: 5000 }),
    );
  });

  it('cancels stale in-flight user requests when a newer filter request supersedes them', async () => {
    let resolveFirst!: (value: Awaited<ReturnType<typeof getUsers>>) => void;
    let resolveSecond!: (value: Awaited<ReturnType<typeof getUsers>>) => void;
    getUsers
      .mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)))
      .mockImplementationOnce(() => new Promise((resolve) => (resolveSecond = resolve)));

    page.applyRoleFilter('Auditor');
    page.applyStatusFilter('active');

    resolveSecond({
      items: [USERS[2]],
      total: 1,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });
    await vi.waitFor(() => expect(page.users()).toEqual([USERS[2]]));

    resolveFirst({
      items: [USERS[0]],
      total: 1,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });
    await fixture.whenStable();
    expect(page.users()).toEqual([USERS[2]]);
    expect(page.loading()).toBe(false);
  });

  it('guards openEditor and changeSelectedRoles against concurrent re-entry while loading', async () => {
    grantedPermissions.set(new Set(['user:write', 'user:roles:write']));
    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const dialogOpen = vi
      .spyOn(dialog, 'open')
      .mockReturnValue({ afterClosed: () => of(undefined) } as never);

    let resolveRoles!: (roles: Role[]) => void;
    getRoles.mockImplementationOnce(
      () => new Promise<Role[]>((resolve) => (resolveRoles = resolve)),
    );

    const firstEditor = page.onCreate();
    const secondEditor = page.onCreate();
    expect(getRoles).toHaveBeenCalledTimes(1);
    resolveRoles(ROLES);
    await Promise.all([firstEditor, secondEditor]);
    expect(dialogOpen).toHaveBeenCalledTimes(1);

    page.toggleRow('2', true);
    getRoles.mockClear();
    dialogOpen.mockClear();
    let resolveBatchRoles!: (roles: Role[]) => void;
    getRoles.mockImplementationOnce(
      () => new Promise<Role[]>((resolve) => (resolveBatchRoles = resolve)),
    );

    const firstBatch = page.changeSelectedRoles();
    const secondBatch = page.changeSelectedRoles();
    expect(getRoles).toHaveBeenCalledTimes(1);
    resolveBatchRoles(ROLES);
    await Promise.all([firstBatch, secondBatch]);
    expect(dialogOpen).toHaveBeenCalledTimes(1);
  });

  it('locks panel role editing and prevents assignUserRoles when member has an ambiguous duplicate role name (M1)', async () => {
    const duplicateRoles: Role[] = [
      { ...ROLES[1], id: '21', code: 'ops_a', name: '运营', isActive: true },
      { ...ROLES[1], id: '22', code: 'ops_b', name: '运营', isActive: true },
      { ...ROLES[1], id: '23', code: 'viewer', name: '查看者', isActive: true },
    ];
    const ambiguousUser: User = { ...USERS[0], roles: ['运营'] };
    grantedPermissions.set(new Set(['dashboard:analytics:read', 'user:write', 'user:roles:write']));
    page.allRoles.set(duplicateRoles);
    page.grantableRoles.set(duplicateRoles);
    page.users.set([ambiguousUser]);
    page.memberId.set(ambiguousUser.id);
    await fixture.whenStable();

    const panel = fixture.nativeElement.querySelector('app-member-panel') as HTMLElement;
    expect(panel.querySelector('button[aria-label="添加或调整成员角色"]')).toBeNull();
    expect(panel.querySelector('.role-ambiguity-note')?.textContent).toContain(
      '检测到同名启用角色',
    );
    expect(panel.textContent).toContain('运营');

    assignUserRoles.mockClear();
    updateUser.mockClear();
    await page.onSaveMember(ambiguousUser, {
      displayName: 'Sarah Renamed',
      email: ambiguousUser.email,
      departmentId: 1,
      roleIds: ['21', '22', '23'],
    });
    expect(updateUser).toHaveBeenCalledWith(
      '1',
      { displayName: 'Sarah Renamed', email: ambiguousUser.email },
      undefined,
    );
    expect(assignUserRoles).not.toHaveBeenCalled();
  });

  it('guards unsaved drafts against filter/route/leave transitions, bypasses leave guard when logged out, and preserves drafts across non-save refreshes (M3/R2-1)', async () => {
    currentUserState.set({
      id: 999,
      username: 'operator',
      displayName: 'Operator',
      email: 'op@example.com',
      departmentId: 1,
      status: 'active',
      roles: ['Super Admin'],
      mfaEnabled: true,
      mfaMethods: ['totp'],
      lastLoginAt: null,
      createdAt: '2026-01-01T00:00:00Z',
    });
    grantedPermissions.set(
      new Set(['dashboard:analytics:read', 'user:write', 'user:admin:deactivate']),
    );
    const trigger = fixture.nativeElement.querySelector('.open-detail') as HTMLButtonElement;
    trigger.click();
    await fixture.whenStable();

    const nameInput = fixture.nativeElement.querySelector(
      '#member-display-name',
    ) as HTMLInputElement;
    nameInput.value = 'Sarah Draft';
    nameInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const dialogOpen = vi
      .spyOn(dialog, 'open')
      .mockReturnValueOnce({ afterClosed: () => of(false) } as never)
      .mockReturnValueOnce({ afterClosed: () => of(false) } as never)
      .mockReturnValueOnce({ afterClosed: () => of(false) } as never)
      .mockReturnValueOnce({ afterClosed: () => of(true) } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '' }),
      } as never)
      .mockReturnValueOnce({ afterClosed: () => of(true) } as never);

    // 1. Cancel MFA filter change -> keeps original filter & draft
    getUsers.mockClear();
    page.applyMfaFilter('enabled');
    await fixture.whenStable();
    expect(page.mfaFilter()).toBe('all');
    expect(getUsers).not.toHaveBeenCalled();
    expect(
      (fixture.nativeElement.querySelector('#member-display-name') as HTMLInputElement).value,
    ).toBe('Sarah Draft');

    // 2. Cancel browser back / route transition -> restores URL & keeps draft
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/');
    await fixture.whenStable();
    expect(page.member()?.id).toBe('1');
    expect(router.url).toContain('member=1');

    // 3. Authenticated canLeavePage blocks leaving page (e.g. audit-logs link) when cancelled
    await expect(Promise.resolve(page.canLeavePage())).resolves.toBe(false);

    // 3b. Cleared session (logout / 401) immediately allows leaving without prompting (R2-1)
    const callsBeforeLogout = dialogOpen.mock.calls.length;
    currentUserState.set(null);
    expect(page.canLeavePage()).toBe(true);
    expect(dialogOpen).toHaveBeenCalledTimes(callsBeforeLogout);
    currentUserState.set({
      id: 999,
      username: 'operator',
      displayName: 'Operator',
      email: 'op@example.com',
      departmentId: 1,
      status: 'active',
      roles: ['Super Admin'],
      mfaEnabled: true,
      mfaMethods: ['totp'],
      lastLoginAt: null,
      createdAt: '2026-01-01T00:00:00Z',
    });

    // 4. Non-save status toggle refreshes users with a cloned new object reference and preserves draft
    getUsers.mockResolvedValueOnce({
      items: USERS.slice(0, 10).map((u, idx) =>
        idx === 0
          ? { ...u, status: 'active' as const, roles: [...u.roles], mfaMethods: [...u.mfaMethods] }
          : { ...u, roles: [...u.roles], mfaMethods: [...u.mfaMethods] },
      ),
      total: USERS.length,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });
    await page.onToggleStatus(USERS[0]);
    await fixture.whenStable();
    expect(
      (fixture.nativeElement.querySelector('#member-display-name') as HTMLInputElement).value,
    ).toBe('Sarah Draft');

    // 5. Confirming filter discard applies the filter and clears draft
    page.applyMfaFilter('enabled');
    await vi.waitFor(() => expect(page.mfaFilter()).toBe('enabled'));
    expect(dialogOpen).toHaveBeenCalledTimes(6);
  });

  it('activates wide-screen auto-selected first row with URL/focus/Esc and clears stale member under status filter (M5)', async () => {
    breakpoint$.next(breakpointStateForWidth(1440));
    window.sessionStorage.removeItem('arc-admin-member-panel');
    try {
      grantedPermissions.set(
        new Set(['dashboard:analytics:read', 'user:write', 'user:admin:deactivate']),
      );
      fixture.destroy();
      fixture = TestBed.createComponent(UsersPage);
      page = fixture.componentInstance;
      await fixture.whenStable();

      expect(page.member()?.id).toBe('1');
      const router = TestBed.inject(Router);
      expect(router.url).not.toContain('member=1');

      const firstTrigger = fixture.nativeElement.querySelector('.open-detail') as HTMLButtonElement;
      firstTrigger.click();
      await fixture.whenStable();

      expect(router.url).toContain('member=1');
      const sheet = fixture.nativeElement.querySelector('app-member-panel aside') as HTMLElement;
      expect(document.activeElement).toBe(sheet);

      sheet.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await fixture.whenStable();
      expect(page.member()).toBeUndefined();
      expect(document.activeElement).toBe(firstTrigger);

      // Pause active user under status=active filter -> stale memberId & URL cleared while keeping filter
      page.applyStatusFilter('active');
      await fixture.whenStable();
      const activeUser = page.users()[0];
      const activeTrigger = fixture.nativeElement.querySelector(
        '.open-detail',
      ) as HTMLButtonElement;
      activeTrigger.click();
      await fixture.whenStable();
      expect(router.url).toContain(`member=${activeUser.id}`);

      const dialog = (page as unknown as { dialog: MatDialog }).dialog;
      vi.spyOn(dialog, 'open')
        .mockReturnValueOnce({ afterClosed: () => of(true) } as never)
        .mockReturnValueOnce({
          afterClosed: () => of({ currentPassword: 'pwd', totpCode: '' }),
        } as never);
      getUsers.mockResolvedValueOnce({
        items: page.users().filter((u) => u.id !== activeUser.id),
        total: page.users().length - 1,
        page: 1,
        pageSize: 10,
        roleOptions: ['Auditor', 'Editor', 'Viewer'],
      });
      await page.onToggleStatus(activeUser);
      await fixture.whenStable();

      expect(page.memberId()).toBeNull();
      expect(page.statusFilter()).toBe('active');
      expect(router.url).not.toContain('member=');
    } finally {
      window.sessionStorage.removeItem('arc-admin-member-panel');
    }
  });

  it('guards dirty drafts before status toggle removes member from filter and preserves draft on refresh error (R2-2)', async () => {
    grantedPermissions.set(
      new Set(['dashboard:analytics:read', 'user:write', 'user:admin:deactivate']),
    );
    page.applyStatusFilter('active');
    await fixture.whenStable();
    const activeUser = page.users()[0];
    const trigger = fixture.nativeElement.querySelector('.open-detail') as HTMLButtonElement;
    trigger.click();
    await fixture.whenStable();

    const nameInput = fixture.nativeElement.querySelector(
      '#member-display-name',
    ) as HTMLInputElement;
    nameInput.value = 'Dirty Active Name';
    nameInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const dialogOpen = vi
      .spyOn(dialog, 'open')
      .mockReturnValueOnce({ afterClosed: () => of(false) } as never)
      .mockReturnValueOnce({ afterClosed: () => of(true) } as never)
      .mockReturnValueOnce({ afterClosed: () => of(true) } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '' }),
      } as never);

    // Cancel discard before status write -> zero writes, draft intact
    updateUser.mockClear();
    await page.onToggleStatus(activeUser);
    await fixture.whenStable();
    expect(updateUser).not.toHaveBeenCalled();
    expect(page.member()?.id).toBe(activeUser.id);
    expect(
      (fixture.nativeElement.querySelector('#member-display-name') as HTMLInputElement).value,
    ).toBe('Dirty Active Name');

    // Failed list refresh preserves mounted panel and unsaved draft
    getUsers.mockRejectedValueOnce(new Error('network error'));
    page.retry();
    await fixture.whenStable();
    expect(page.error()).toBeTruthy();
    expect(page.member()?.id).toBe(activeUser.id);
    expect(
      (fixture.nativeElement.querySelector('#member-display-name') as HTMLInputElement).value,
    ).toBe('Dirty Active Name');

    // Confirm discard + pause + step-up -> writes status and clears removed member while keeping filter
    getUsers.mockResolvedValueOnce({
      items: page
        .users()
        .filter((u) => u.id !== activeUser.id)
        .map((u) => ({ ...u })),
      total: page.users().length - 1,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });
    await page.onToggleStatus(activeUser);
    await fixture.whenStable();
    expect(updateUser).toHaveBeenCalledWith(activeUser.id, { status: 'suspended' }, 'user-step-up');
    expect(page.memberId()).toBeNull();
    expect(page.statusFilter()).toBe('active');
    expect(dialogOpen).toHaveBeenCalledTimes(4);
  });

  it('prevents stale save completion from overwriting newer edits or another member draft (R2-3)', async () => {
    grantedPermissions.set(new Set(['dashboard:analytics:read', 'user:write']));
    const triggers = fixture.nativeElement.querySelectorAll(
      '.open-detail',
    ) as NodeListOf<HTMLButtonElement>;
    triggers[0].click();
    await fixture.whenStable();

    const nameInput = fixture.nativeElement.querySelector(
      '#member-display-name',
    ) as HTMLInputElement;
    nameInput.value = 'Sarah v1';
    nameInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    let resolveFirstSave!: (value: User) => void;
    updateUser.mockImplementationOnce(
      () =>
        new Promise<User>((resolve) => {
          resolveFirstSave = resolve;
        }),
    );
    getUsers.mockResolvedValueOnce({
      items: USERS.slice(0, 10).map((u, idx) =>
        idx === 0 ? { ...u, name: 'Sarah v1' } : { ...u },
      ),
      total: USERS.length,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });

    const saveBtn = fixture.nativeElement.querySelector(
      'app-member-panel button[type="submit"]',
    ) as HTMLButtonElement;
    saveBtn.click();
    await vi.waitFor(() => expect(updateUser).toHaveBeenCalledTimes(1));

    // Case A: User continues editing same member while save is still in-flight
    nameInput.value = 'Sarah v2';
    nameInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    resolveFirstSave({ ...USERS[0], name: 'Sarah v1' });
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    await fixture.whenStable();
    expect(
      (fixture.nativeElement.querySelector('#member-display-name') as HTMLInputElement).value,
    ).toBe('Sarah v2');

    // Case B: User switches to member B and edits B while A's save is still in-flight
    let resolveSecondSave!: (value: User) => void;
    updateUser.mockImplementationOnce(
      () =>
        new Promise<User>((resolve) => {
          resolveSecondSave = resolve;
        }),
    );
    const savePromise = page.onSaveMember(page.users()[0], {
      displayName: 'Sarah v2',
      email: USERS[0].email,
      departmentId: USERS[0].departmentId ?? 0,
      roleIds: [],
    });
    await vi.waitFor(() => expect(updateUser).toHaveBeenCalledTimes(2));

    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    vi.spyOn(dialog, 'open').mockReturnValueOnce({ afterClosed: () => of(true) } as never);
    await page.showMember(page.users()[1], triggers[1]);
    await fixture.whenStable();

    const bobInput = fixture.nativeElement.querySelector(
      '#member-display-name',
    ) as HTMLInputElement;
    bobInput.value = 'Bob Draft';
    bobInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    resolveSecondSave({ ...USERS[0], name: 'Sarah v2' });
    await savePromise;
    await fixture.whenStable();
    expect(page.member()?.id).toBe('2');
    expect(
      (fixture.nativeElement.querySelector('#member-display-name') as HTMLInputElement).value,
    ).toBe('Bob Draft');
  });

  it('rolls back segmented status tab selection and focus when dirty discard is cancelled via click or keyboard (R2-4)', async () => {
    grantedPermissions.set(new Set(['dashboard:analytics:read', 'user:write']));
    const trigger = fixture.nativeElement.querySelector('.open-detail') as HTMLButtonElement;
    trigger.click();
    await fixture.whenStable();

    const nameInput = fixture.nativeElement.querySelector(
      '#member-display-name',
    ) as HTMLInputElement;
    nameInput.value = 'Sarah Unsaved';
    nameInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const dialogOpen = vi
      .spyOn(dialog, 'open')
      .mockReturnValue({ afterClosed: () => of(false) } as never);

    const tabs = fixture.nativeElement.querySelectorAll(
      'app-segmented [role="tab"]',
    ) as NodeListOf<HTMLButtonElement>;
    const [allTab, activeTab] = tabs;

    // Click '启用' -> cancel -> rolls back aria-selected & tabindex with zero requests
    getUsers.mockClear();
    activeTab.click();
    await fixture.whenStable();
    expect(page.statusFilter()).toBe('all');
    expect(allTab.getAttribute('aria-selected')).toBe('true');
    expect(allTab.getAttribute('tabindex')).toBe('0');
    expect(activeTab.getAttribute('aria-selected')).toBe('false');
    expect(activeTab.getAttribute('tabindex')).toBe('-1');
    expect(getUsers).not.toHaveBeenCalled();

    // Clicking '启用' a second time still triggers confirmation
    activeTab.click();
    await fixture.whenStable();
    expect(dialogOpen).toHaveBeenCalledTimes(2);
    expect(allTab.getAttribute('aria-selected')).toBe('true');

    // Keyboard ArrowRight from '全部' -> cancel -> restores selection & focus back to '全部'
    allTab.focus();
    allTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await fixture.whenStable();
    expect(dialogOpen).toHaveBeenCalledTimes(3);
    expect(page.statusFilter()).toBe('all');
    expect(allTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(allTab);
    expect(getUsers).not.toHaveBeenCalled();
  });

  it('does not roll back form to stale user when save succeeds but list refresh fails, and preserves saved name on retry + email edit (R3-1)', async () => {
    grantedPermissions.set(new Set(['dashboard:analytics:read', 'user:write']));
    const triggers = fixture.nativeElement.querySelectorAll(
      '.open-detail',
    ) as NodeListOf<HTMLButtonElement>;
    triggers[1].click();
    await fixture.whenStable();

    const nameInput = fixture.nativeElement.querySelector(
      '#member-display-name',
    ) as HTMLInputElement;
    nameInput.value = 'User 2 New';
    nameInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    updateUser.mockResolvedValueOnce({ ...USERS[1], name: 'User 2 New' });
    getUsers.mockRejectedValueOnce(new Error('list refresh failed'));

    const saveBtn = fixture.nativeElement.querySelector(
      'app-member-panel button[type="submit"]',
    ) as HTMLButtonElement;
    saveBtn.click();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    await fixture.whenStable();

    // Form must keep submitted 'User 2 New', never rolling back to stale 'User 2'
    expect(page.error()).toBeTruthy();
    expect(
      (fixture.nativeElement.querySelector('#member-display-name') as HTMLInputElement).value,
    ).toBe('User 2 New');

    // Retry GET succeeds with updated server record -> form matches server and is clean
    const updatedUser2 = { ...USERS[1], name: 'User 2 New' };
    getUsers.mockResolvedValueOnce({
      items: USERS.slice(0, 10).map((u, idx) => (idx === 1 ? updatedUser2 : { ...u })),
      total: USERS.length,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });
    page.retry();
    await fixture.whenStable();
    expect(
      (fixture.nativeElement.querySelector('#member-display-name') as HTMLInputElement).value,
    ).toBe('User 2 New');
    expect(saveBtn.disabled).toBe(true);

    // Editing only email must send 'User 2 New', never reverting to 'User 2'
    const emailInput = fixture.nativeElement.querySelector('#member-email') as HTMLInputElement;
    emailInput.value = 'other@example.test';
    emailInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    updateUser.mockClear();
    updateUser.mockResolvedValueOnce({ ...updatedUser2, email: 'other@example.test' });
    getUsers.mockResolvedValueOnce({
      items: USERS.slice(0, 10).map((u, idx) =>
        idx === 1 ? { ...updatedUser2, email: 'other@example.test' } : { ...u },
      ),
      total: USERS.length,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });
    saveBtn.click();
    await vi.waitFor(() => expect(updateUser).toHaveBeenCalledTimes(1));
    expect(updateUser).toHaveBeenCalledWith(
      '2',
      { displayName: 'User 2 New', email: 'other@example.test' },
      undefined,
    );
  });

  it('retains panel with post-submit edits when renamed member leaves search results and clears when no new edits exist (R3-2)', async () => {
    grantedPermissions.set(new Set(['dashboard:analytics:read', 'user:write']));
    page.searchUsers('Sarah');
    await fixture.whenStable();
    expect(page.users().map((u) => u.id)).toEqual(['1']);

    const trigger = fixture.nativeElement.querySelector('.open-detail') as HTMLButtonElement;
    trigger.click();
    await fixture.whenStable();

    const nameInput = fixture.nativeElement.querySelector(
      '#member-display-name',
    ) as HTMLInputElement;
    nameInput.value = 'Renamed Once';
    nameInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    let resolveFirstSave!: (value: User) => void;
    updateUser.mockImplementationOnce(
      () =>
        new Promise<User>((resolve) => {
          resolveFirstSave = resolve;
        }),
    );
    getUsers.mockResolvedValueOnce({
      items: [],
      total: 0,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });

    const saveBtn = fixture.nativeElement.querySelector(
      'app-member-panel button[type="submit"]',
    ) as HTMLButtonElement;
    saveBtn.click();
    await vi.waitFor(() => expect(updateUser).toHaveBeenCalledTimes(1));
    fixture.detectChanges();

    // Form fieldset is disabled while busy
    const fieldset = fixture.nativeElement.querySelector(
      'app-member-panel .inline-fieldset',
    ) as HTMLFieldSetElement;
    expect(fieldset.disabled).toBe(true);

    // Simulate new post-submit edit while save is in-flight
    nameInput.value = 'Renamed v2';
    nameInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    resolveFirstSave({ ...USERS[0], name: 'Renamed Once' });
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    await fixture.whenStable();

    // Member left search results, but panel stays mounted with post-submit edit intact
    expect(page.users()).toEqual([]);
    expect(page.memberId()).toBe('1');
    expect(page.member()?.id).toBe('1');
    expect(
      (fixture.nativeElement.querySelector('#member-display-name') as HTMLInputElement).value,
    ).toBe('Renamed v2');

    // Saving again without further edits clears removed member & ?member= URL
    const router = TestBed.inject(Router);
    updateUser.mockResolvedValueOnce({ ...USERS[0], name: 'Renamed v2' });
    getUsers.mockResolvedValueOnce({
      items: [],
      total: 0,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });
    saveBtn.click();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    await fixture.whenStable();
    expect(page.memberId()).toBeNull();
    expect(page.member()).toBeUndefined();
    expect(router.url).not.toContain('member=');
  });

  it('prevents draft snapshot collision across delimiter boundaries (R3-3)', async () => {
    grantedPermissions.set(new Set(['dashboard:analytics:read', 'user:write']));
    const triggers = fixture.nativeElement.querySelectorAll(
      '.open-detail',
    ) as NodeListOf<HTMLButtonElement>;
    triggers[1].click();
    await fixture.whenStable();

    const panel = fixture.debugElement.query(By.directive(MemberPanel))
      .componentInstance as MemberPanel;
    const nameInput = fixture.nativeElement.querySelector(
      '#member-display-name',
    ) as HTMLInputElement;
    const emailInput = fixture.nativeElement.querySelector('#member-email') as HTMLInputElement;

    nameInput.value = 'A|b';
    nameInput.dispatchEvent(new Event('input'));
    emailInput.value = 'c@example.test';
    emailInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    const snapshotFirst = panel.draftSnapshot();

    nameInput.value = 'A';
    nameInput.dispatchEvent(new Event('input'));
    emailInput.value = 'b|c@example.test';
    emailInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    const snapshotSecond = panel.draftSnapshot();

    expect(snapshotFirst).not.toBe(snapshotSecond);
    expect(panel.resetDraftIfMatches(USERS[1], snapshotFirst)).toBe(false);
    expect(nameInput.value).toBe('A');
    expect(emailInput.value).toBe('b|c@example.test');
  });

  it('preserves accepted mutation snapshot across failed refresh and clears or retains on retry (R4-1)', async () => {
    grantedPermissions.set(
      new Set(['dashboard:analytics:read', 'user:write', 'user:admin:deactivate']),
    );
    const router = TestBed.inject(Router);
    page.searchUsers('Jenkins');
    await fixture.whenStable();
    expect(page.users().map((u) => u.id)).toEqual(['1']);

    const trigger = fixture.nativeElement.querySelector('.open-detail') as HTMLButtonElement;
    trigger.click();
    await fixture.whenStable();
    expect(router.url).toContain('member=1');

    // Part A: Save succeeds -> first GET fails -> no new edits -> retry returns [] -> clears member & URL
    const nameInput = fixture.nativeElement.querySelector(
      '#member-display-name',
    ) as HTMLInputElement;
    nameInput.value = 'Sarah New';
    nameInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    updateUser.mockResolvedValueOnce({ ...USERS[0], name: 'Sarah New' });
    getUsers.mockRejectedValueOnce(new Error('first GET failed'));
    const saveBtn = fixture.nativeElement.querySelector(
      'app-member-panel button[type="submit"]',
    ) as HTMLButtonElement;
    saveBtn.click();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    await fixture.whenStable();
    expect(page.error()).toBeTruthy();

    getUsers.mockResolvedValueOnce({
      items: [],
      total: 0,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });
    page.retry();
    await fixture.whenStable();
    expect(page.memberId()).toBeNull();
    expect(page.member()).toBeUndefined();
    expect(router.url).not.toContain('member=');

    // Part B: If user adds new edit before retry -> retry returning [] retains panel with new draft
    page.resetFilters();
    await fixture.whenStable();
    page.searchUsers('Jenkins');
    await fixture.whenStable();
    const retryTrigger = fixture.nativeElement.querySelector('.open-detail') as HTMLButtonElement;
    retryTrigger.click();
    await fixture.whenStable();

    const retryInput = fixture.nativeElement.querySelector(
      '#member-display-name',
    ) as HTMLInputElement;
    retryInput.value = 'Sarah Accepted';
    retryInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    updateUser.mockResolvedValueOnce({ ...USERS[0], name: 'Sarah Accepted' });
    getUsers.mockRejectedValueOnce(new Error('first GET failed again'));
    (
      fixture.nativeElement.querySelector(
        'app-member-panel button[type="submit"]',
      ) as HTMLButtonElement
    ).click();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    await fixture.whenStable();

    retryInput.value = 'Sarah Post-Fail Edit';
    retryInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    getUsers.mockResolvedValueOnce({
      items: [],
      total: 0,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });
    page.retry();
    await fixture.whenStable();
    expect(page.memberId()).toBe('1');
    expect(page.member()?.name).toBe('Sarah Accepted');
    expect(
      (fixture.nativeElement.querySelector('#member-display-name') as HTMLInputElement).value,
    ).toBe('Sarah Post-Fail Edit');
  });

  it('uses committed server user as detached comparison baseline so reverting to old name stays dirty and saveable (R4-2)', async () => {
    grantedPermissions.set(new Set(['dashboard:analytics:read', 'user:write']));
    page.searchUsers('Jenkins');
    await fixture.whenStable();

    const trigger = fixture.nativeElement.querySelector('.open-detail') as HTMLButtonElement;
    trigger.click();
    await fixture.whenStable();

    const nameInput = fixture.nativeElement.querySelector(
      '#member-display-name',
    ) as HTMLInputElement;
    nameInput.value = 'Sarah Renamed';
    nameInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    // Delay module unlock so user can revert input back to original 'Sarah Jenkins' before write finishes
    let resolveUnlock!: (ok: boolean) => void;
    ensureModuleUnlock.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolveUnlock = resolve;
        }),
    );
    updateUser.mockResolvedValueOnce({ ...USERS[0], name: 'Sarah Renamed' });
    getUsers.mockResolvedValueOnce({
      items: [],
      total: 0,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });

    const saveBtn = fixture.nativeElement.querySelector(
      'app-member-panel button[type="submit"]',
    ) as HTMLButtonElement;
    saveBtn.click();
    await vi.waitFor(() => expect(ensureModuleUnlock).toHaveBeenCalledTimes(1));

    // User reverts input back to original display name 'Sarah Jenkins' during unlock wait
    nameInput.value = 'Sarah Jenkins';
    nameInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    resolveUnlock(true);
    await vi.waitFor(() => expect(updateUser).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    await fixture.whenStable();

    // Panel stays mounted with server baseline 'Sarah Renamed', so 'Sarah Jenkins' is dirty & saveable
    const panel = fixture.debugElement.query(By.directive(MemberPanel))
      .componentInstance as MemberPanel;
    expect(page.member()?.name).toBe('Sarah Renamed');
    expect(panel.hasUnsavedChanges()).toBe(true);
    expect(saveBtn.disabled).toBe(false);

    // Closing triggers discard confirmation
    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const dialogOpen = vi
      .spyOn(dialog, 'open')
      .mockReturnValueOnce({ afterClosed: () => of(false) } as never);
    await panel.requestClose();
    expect(dialogOpen).toHaveBeenCalledTimes(1);
    expect(page.member()?.id).toBe('1');

    // Saving again sends 'Sarah Jenkins' back to the server
    updateUser.mockClear();
    updateUser.mockResolvedValueOnce({ ...USERS[0], name: 'Sarah Jenkins' });
    getUsers.mockResolvedValueOnce({
      items: [{ ...USERS[0], name: 'Sarah Jenkins' }],
      total: 1,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });
    saveBtn.click();
    await vi.waitFor(() => expect(updateUser).toHaveBeenCalledTimes(1));
    expect(updateUser).toHaveBeenCalledWith(
      '1',
      { displayName: 'Sarah Jenkins', email: USERS[0].email },
      undefined,
    );
  });

  it('clears open dirty member panel after single or batch deletion succeeds and preserves draft on cancel or deleting others (R4-3)', async () => {
    grantedPermissions.set(
      new Set(['dashboard:analytics:read', 'user:write', 'user:admin:deactivate']),
    );
    const router = TestBed.inject(Router);
    const triggers = fixture.nativeElement.querySelectorAll(
      '.open-detail',
    ) as NodeListOf<HTMLButtonElement>;
    triggers[0].click();
    await fixture.whenStable();
    expect(router.url).toContain('member=1');

    const nameInput = fixture.nativeElement.querySelector(
      '#member-display-name',
    ) as HTMLInputElement;
    nameInput.value = 'Sarah Dirty Before Delete';
    nameInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const dialogOpen = vi
      .spyOn(dialog, 'open')
      // 1. Cancel single delete -> keeps member & draft
      .mockReturnValueOnce({ afterClosed: () => of(false) } as never)
      // 2. Delete OTHER user (id '2') -> keeps member '1' & draft
      .mockReturnValueOnce({ afterClosed: () => of(true) } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '' }),
      } as never)
      // 3. Delete CURRENT dirty user (id '1') -> unmounts panel & clears URL
      .mockReturnValueOnce({ afterClosed: () => of(true) } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '' }),
      } as never)
      // 4. Batch delete including CURRENT dirty user (id '3') -> unmounts panel & clears URL
      .mockReturnValueOnce({ afterClosed: () => of(true) } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '' }),
      } as never);

    // 1. Cancel delete
    await page.onDelete(USERS[0]);
    await fixture.whenStable();
    expect(deleteUser).not.toHaveBeenCalled();
    expect(page.member()?.id).toBe('1');
    expect(nameInput.value).toBe('Sarah Dirty Before Delete');

    // 2. Delete another user (id '2')
    getUsers.mockResolvedValueOnce({
      items: USERS.filter((u) => u.id !== '2').slice(0, 10),
      total: USERS.length - 1,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });
    await page.onDelete(USERS[1]);
    await fixture.whenStable();
    expect(deleteUser).toHaveBeenCalledWith('2', 'user-step-up');
    expect(page.member()?.id).toBe('1');
    expect(
      (fixture.nativeElement.querySelector('#member-display-name') as HTMLInputElement).value,
    ).toBe('Sarah Dirty Before Delete');

    // 3. Delete current dirty user (id '1')
    getUsers.mockResolvedValueOnce({
      items: USERS.filter((u) => u.id !== '1' && u.id !== '2').slice(0, 10),
      total: USERS.length - 2,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });
    await page.onDelete(USERS[0]);
    await fixture.whenStable();
    expect(deleteUser).toHaveBeenCalledWith('1', 'user-step-up');
    expect(page.memberId()).toBeNull();
    expect(page.member()).toBeUndefined();
    expect(router.url).not.toContain('member=');

    // 4. Batch delete including current open dirty member (id '3')
    const nextTrigger = fixture.nativeElement.querySelector('.open-detail') as HTMLButtonElement;
    nextTrigger.click();
    await fixture.whenStable();
    expect(page.member()?.id).toBe('3');
    const thirdInput = fixture.nativeElement.querySelector(
      '#member-display-name',
    ) as HTMLInputElement;
    thirdInput.value = 'User 3 Dirty';
    thirdInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    page.toggleRow('3', true);
    getUsers.mockResolvedValueOnce({
      items: USERS.filter((u) => !['1', '2', '3'].includes(u.id)).slice(0, 10),
      total: USERS.length - 3,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });
    await page.deleteSelected();
    await fixture.whenStable();
    expect(batchDeleteUsers).toHaveBeenCalledWith(['3'], 'user-step-up');
    expect(page.memberId()).toBeNull();
    expect(page.member()).toBeUndefined();
    expect(router.url).not.toContain('member=');
    expect(dialogOpen).toHaveBeenCalledTimes(7);
  });

  it('ignores pre-mutation retry GET returning during refreshSession so newer acceptedMutation is not consumed (R5-1)', async () => {
    grantedPermissions.set(new Set(['dashboard:analytics:read', 'user:write']));
    const triggers = fixture.nativeElement.querySelectorAll(
      '.open-detail',
    ) as NodeListOf<HTMLButtonElement>;
    triggers[1].click();
    await fixture.whenStable();

    const nameInput = fixture.nativeElement.querySelector(
      '#member-display-name',
    ) as HTMLInputElement;
    const saveBtn = fixture.nativeElement.querySelector(
      'app-member-panel button[type="submit"]',
    ) as HTMLButtonElement;

    // 1. First save 'User 2 New' succeeds, but list GET fails
    nameInput.value = 'User 2 New';
    nameInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    updateUser.mockResolvedValueOnce({ ...USERS[1], name: 'User 2 New' });
    getUsers.mockRejectedValueOnce(new Error('first GET failed'));
    saveBtn.click();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    await fixture.whenStable();

    // 2. User edits to 'User 2 Newer' and triggers retry GET (delayed) before saving 'User 2 Newer'
    nameInput.value = 'User 2 Newer';
    nameInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    let resolveRetryGet!: (value: Awaited<ReturnType<typeof getUsers>>) => void;
    getUsers.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRetryGet = resolve;
        }),
    );
    page.retry();

    // 3. Second save 'User 2 Newer' succeeds, then pauses inside refreshSession
    let resolveRefreshSession!: () => void;
    refreshSession.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          resolveRefreshSession = () => resolve(undefined);
        }),
    );
    updateUser.mockResolvedValueOnce({ ...USERS[1], name: 'User 2 Newer' });
    saveBtn.click();
    await vi.waitFor(() => expect(refreshSession).toHaveBeenCalledTimes(2));

    // 4. Pre-mutation retry GET resolves with stale 'User 2 New' BEFORE refreshSession completes
    resolveRetryGet({
      items: USERS.slice(0, 10).map((u, idx) =>
        idx === 1 ? { ...u, name: 'User 2 New' } : { ...u },
      ),
      total: USERS.length,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });
    await Promise.resolve();
    await fixture.whenStable();

    // Stale retry GET must be ignored -> input still holds 'User 2 Newer'
    expect(
      (fixture.nativeElement.querySelector('#member-display-name') as HTMLInputElement).value,
    ).toBe('User 2 Newer');

    // 5. Post-write GET returns 'User 2 Newer' after refreshSession completes
    const newerUser2 = { ...USERS[1], name: 'User 2 Newer' };
    getUsers.mockResolvedValueOnce({
      items: USERS.slice(0, 10).map((u, idx) => (idx === 1 ? newerUser2 : { ...u })),
      total: USERS.length,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });
    resolveRefreshSession();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    await fixture.whenStable();

    expect(page.member()?.name).toBe('User 2 Newer');
    expect(
      (fixture.nativeElement.querySelector('#member-display-name') as HTMLInputElement).value,
    ).toBe('User 2 Newer');
    expect(saveBtn.disabled).toBe(true);

    // 6. Editing only email must send 'User 2 Newer', never reverting to 'User 2 New'
    const emailInput = fixture.nativeElement.querySelector('#member-email') as HTMLInputElement;
    emailInput.value = 'other@example.test';
    emailInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    updateUser.mockClear();
    updateUser.mockResolvedValueOnce({ ...newerUser2, email: 'other@example.test' });
    getUsers.mockResolvedValueOnce({
      items: USERS.slice(0, 10).map((u, idx) =>
        idx === 1 ? { ...newerUser2, email: 'other@example.test' } : { ...u },
      ),
      total: USERS.length,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });
    saveBtn.click();
    await vi.waitFor(() => expect(updateUser).toHaveBeenCalledTimes(1));
    expect(updateUser).toHaveBeenCalledWith(
      '2',
      { displayName: 'User 2 Newer', email: 'other@example.test' },
      undefined,
    );
  });

  it('preserves unconfirmed dirty draft and updates status baseline when pausing a detached member under status=all (R5-2)', async () => {
    grantedPermissions.set(
      new Set(['dashboard:analytics:read', 'user:write', 'user:admin:deactivate']),
    );
    const activeTarget: User = { ...USERS[2], name: 'Active Only Target', status: 'active' };
    getUsers.mockResolvedValueOnce({
      items: [activeTarget],
      total: 1,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });
    page.searchUsers('Active Only');
    await fixture.whenStable();
    expect(page.statusFilter()).toBe('all');

    const trigger = fixture.nativeElement.querySelector('.open-detail') as HTMLButtonElement;
    trigger.click();
    await fixture.whenStable();

    // Save rename -> first GET fails -> add new draft 'v2' -> retry returns [] (detached with v2)
    const nameInput = fixture.nativeElement.querySelector(
      '#member-display-name',
    ) as HTMLInputElement;
    nameInput.value = 'Renamed Target';
    nameInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    updateUser.mockResolvedValueOnce({ ...activeTarget, name: 'Renamed Target' });
    getUsers.mockRejectedValueOnce(new Error('first GET failed'));
    (
      fixture.nativeElement.querySelector(
        'app-member-panel button[type="submit"]',
      ) as HTMLButtonElement
    ).click();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    await fixture.whenStable();

    nameInput.value = 'Renamed Target v2';
    nameInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    getUsers.mockResolvedValueOnce({
      items: [],
      total: 0,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });
    page.retry();
    await fixture.whenStable();
    expect(page.member()?.name).toBe('Renamed Target');

    // Pause detached member under status=all (only confirms pause, never confirms discarding v2)
    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const dialogOpen = vi
      .spyOn(dialog, 'open')
      .mockReturnValueOnce({ afterClosed: () => of(true) } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '' }),
      } as never)
      .mockReturnValueOnce({ afterClosed: () => of(false) } as never);

    updateUser.mockResolvedValueOnce({
      ...activeTarget,
      name: 'Renamed Target',
      status: 'suspended',
    });
    getUsers.mockResolvedValueOnce({
      items: [],
      total: 0,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });

    await page.onToggleStatus(page.member()!);
    await fixture.whenStable();

    // Panel must remain mounted with 'Renamed Target v2' intact, status updated to suspended, close confirms
    expect(page.memberId()).toBe(activeTarget.id);
    expect(page.member()?.status).toBe('suspended');
    expect(
      (fixture.nativeElement.querySelector('#member-display-name') as HTMLInputElement).value,
    ).toBe('Renamed Target v2');

    const panel = fixture.debugElement.query(By.directive(MemberPanel))
      .componentInstance as MemberPanel;
    expect(panel.hasUnsavedChanges()).toBe(true);
    await panel.requestClose();
    expect(dialogOpen).toHaveBeenCalledTimes(3);
    expect(page.memberId()).toBe(activeTarget.id);
  });

  it('syncs committed server baseline immediately on write so reverting to old name after failed GET stays dirty across close and pause (R6-1)', async () => {
    grantedPermissions.set(
      new Set(['dashboard:analytics:read', 'user:write', 'user:admin:deactivate']),
    );
    const activeTarget: User = { ...USERS[2], name: 'Old Only Name', status: 'active' };
    getUsers.mockResolvedValueOnce({
      items: [activeTarget],
      total: 1,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });
    page.searchUsers('Old Only');
    await fixture.whenStable();
    expect(page.statusFilter()).toBe('all');

    const trigger = fixture.nativeElement.querySelector('.open-detail') as HTMLButtonElement;
    trigger.click();
    await fixture.whenStable();

    // 1. Save 'Old Only Name' -> 'New Only Name' succeeds, but first GET fails
    const nameInput = fixture.nativeElement.querySelector(
      '#member-display-name',
    ) as HTMLInputElement;
    const saveBtn = fixture.nativeElement.querySelector(
      'app-member-panel button[type="submit"]',
    ) as HTMLButtonElement;
    nameInput.value = 'New Only Name';
    nameInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    const renamedTarget: User = { ...activeTarget, name: 'New Only Name' };
    updateUser.mockResolvedValueOnce(renamedTarget);
    getUsers.mockRejectedValueOnce(new Error('first GET failed'));
    saveBtn.click();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    await fixture.whenStable();
    expect(page.error()).toBeTruthy();

    // 2. Without clicking retry, user reverts input back to 'Old Only Name'
    nameInput.value = 'Old Only Name';
    nameInput.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    const panel = fixture.debugElement.query(By.directive(MemberPanel))
      .componentInstance as MemberPanel;
    expect(page.member()?.name).toBe('New Only Name');
    expect(panel.hasUnsavedChanges()).toBe(true);
    expect(saveBtn.disabled).toBe(false);

    // 3. Cancel close retains reverted draft 'Old Only Name'
    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const dialogOpen = vi
      .spyOn(dialog, 'open')
      .mockReturnValueOnce({ afterClosed: () => of(false) } as never)
      .mockReturnValueOnce({ afterClosed: () => of(true) } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '' }),
      } as never)
      .mockReturnValueOnce({ afterClosed: () => of(false) } as never);
    await panel.requestClose();
    expect(page.memberId()).toBe(activeTarget.id);
    expect(nameInput.value).toBe('Old Only Name');

    // 4. Pause directly under status=all -> refresh returns [] -> input 'Old Only Name' stays mounted with suspended baseline
    const suspendedTarget: User = { ...renamedTarget, status: 'suspended' };
    updateUser.mockResolvedValueOnce(suspendedTarget);
    getUsers.mockResolvedValueOnce({
      items: [],
      total: 0,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });
    await page.onToggleStatus(page.member()!);
    await fixture.whenStable();

    expect(page.memberId()).toBe(activeTarget.id);
    expect(page.member()?.name).toBe('New Only Name');
    expect(page.member()?.status).toBe('suspended');
    expect(
      (fixture.nativeElement.querySelector('#member-display-name') as HTMLInputElement).value,
    ).toBe('Old Only Name');
    expect(panel.hasUnsavedChanges()).toBe(true);
    expect(saveBtn.disabled).toBe(false);

    // Cancel close still protects 'Old Only Name'
    await panel.requestClose();
    expect(dialogOpen).toHaveBeenCalledTimes(4);
    expect(page.memberId()).toBe(activeTarget.id);

    // Saving again sends 'Old Only Name' back to server
    updateUser.mockClear();
    updateUser.mockResolvedValueOnce({ ...suspendedTarget, name: 'Old Only Name' });
    getUsers.mockResolvedValueOnce({
      items: [{ ...suspendedTarget, name: 'Old Only Name' }],
      total: 1,
      page: 1,
      pageSize: 10,
      roleOptions: ['Auditor', 'Editor', 'Viewer'],
    });
    saveBtn.click();
    await vi.waitFor(() => expect(updateUser).toHaveBeenCalledTimes(1));
    expect(updateUser).toHaveBeenCalledWith(
      activeTarget.id,
      { displayName: 'Old Only Name', email: activeTarget.email },
      undefined,
    );
  });

  it('uses positive CSS-aligned breakpoints for member panel overlay/dock across integer and fractional widths', async () => {
    window.sessionStorage.removeItem('arc-admin-member-panel');
    localStorage.clear();
    try {
      const sidebar = TestBed.inject(SidebarService);

      // Fractional 1439.5px with expanded sidebar -> no auto-dock, manual open stays overlay
      breakpoint$.next(breakpointStateForWidth(1439.5));
      sidebar.setCollapsed(false);
      fixture.destroy();
      fixture = TestBed.createComponent(UsersPage);
      await fixture.whenStable();
      const localPage = fixture.componentInstance;
      expect(sidebar.dockedExpanded()).toBe(true);
      expect(sidebar.canDockMemberPanel()).toBe(false);
      expect(localPage.member()).toBeUndefined();

      const trigger = fixture.nativeElement.querySelector('.open-detail') as HTMLButtonElement;
      await localPage.showMember(USERS[0], trigger);
      await fixture.whenStable();
      const pageEl = fixture.nativeElement.querySelector('.page') as HTMLElement;
      const sheetEl = fixture.nativeElement.querySelector('app-member-panel aside') as HTMLElement;
      expect(pageEl.classList.contains('with-member-panel')).toBe(false);
      expect(sheetEl.getAttribute('role')).toBe('dialog');

      // Reaching 1440px docks side-by-side even with expanded sidebar without transition class
      breakpoint$.next(breakpointStateForWidth(1440));
      await fixture.whenStable();
      expect(sidebar.canDockMemberPanel()).toBe(true);
      expect(pageEl.classList.contains('with-member-panel')).toBe(true);
      expect(pageEl.classList.contains('sidebar-transitioning')).toBe(false);
      expect(sheetEl.getAttribute('role')).toBe('complementary');

      // Explicit desktop sidebar toggle enables synchronized transition on .page and endTransition clears it
      sidebar.toggle();
      await fixture.whenStable();
      expect(pageEl.classList.contains('sidebar-transitioning')).toBe(true);
      sidebar.endTransition();
      await fixture.whenStable();
      expect(pageEl.classList.contains('sidebar-transitioning')).toBe(false);
      sidebar.setCollapsed(false);
      await fixture.whenStable();

      // Dropping to 1281px with expanded sidebar switches back to overlay; collapsing sidebar docks
      breakpoint$.next(breakpointStateForWidth(1281));
      await fixture.whenStable();
      expect(pageEl.classList.contains('with-member-panel')).toBe(false);
      expect(sheetEl.getAttribute('role')).toBe('dialog');

      sidebar.setCollapsed(true);
      await fixture.whenStable();
      expect(sidebar.canDockMemberPanel()).toBe(true);
      expect(pageEl.classList.contains('with-member-panel')).toBe(true);
      expect(sheetEl.getAttribute('role')).toBe('complementary');

      // Fractional 1280.5px forces overlay even with collapsed sidebar (no CSS/TS gap)
      breakpoint$.next(breakpointStateForWidth(1280.5));
      await fixture.whenStable();
      expect(sidebar.canDockMemberPanel()).toBe(false);
      expect(pageEl.classList.contains('with-member-panel')).toBe(false);
      expect(sheetEl.getAttribute('role')).toBe('dialog');
    } finally {
      localStorage.clear();
      window.sessionStorage.removeItem('arc-admin-member-panel');
    }
  });
});
