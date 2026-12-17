import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { of } from 'rxjs';
import { PermissionApiService } from '../../core/api/permission-api.service';
import { RoleApiService } from '../../core/api/role-api.service';
import { UserApiService } from '../../core/api/user-api.service';
import { AuthService } from '../../core/auth.service';
import { PermissionGroup, Role } from '../../core/models';
import { ModuleUnlockService } from '../../core/module-unlock.service';
import { RolesPage } from './roles';

const ROLES: Role[] = [
  {
    id: '1',
    code: 'editor',
    name: '编辑员',
    category: '业务',
    description: '内容编辑',
    icon: 'edit',
    color: 'primary',
    dataScope: 'department',
    members: 3,
    isActive: true,
    permissionGroupIds: ['users'],
  },
  {
    id: '2',
    code: 'viewer',
    name: '只读访客',
    category: '通用',
    description: '只读',
    icon: 'visibility',
    color: 'neutral',
    dataScope: 'self',
    members: 0,
    isActive: false,
    permissionGroupIds: [],
  },
];

const GROUPS: PermissionGroup[] = [
  {
    id: 'users',
    code: 'users',
    name: '用户管理',
    icon: 'group',
    permissions: [
      {
        id: 'p1',
        code: 'user:directory:read',
        name: '查看用户',
        type: 'menu',
        description: '查看用户',
      },
    ],
  },
];

describe('RolesPage', () => {
  let fixture: ComponentFixture<RolesPage>;
  let page: RolesPage;
  let roleApi: {
    getRoles: ReturnType<typeof vi.fn>;
    getAssignedPermissionIds: ReturnType<typeof vi.fn>;
    assignRolePermissions: ReturnType<typeof vi.fn>;
    createRole: ReturnType<typeof vi.fn>;
    updateRole: ReturnType<typeof vi.fn>;
    deleteRole: ReturnType<typeof vi.fn>;
  };
  let permissionApi: { getPermissionGroups: ReturnType<typeof vi.fn> };
  let auth: {
    hasPermission: ReturnType<typeof vi.fn>;
    issueStepUp: ReturnType<typeof vi.fn>;
    refreshSession: ReturnType<typeof vi.fn>;
  };
  let moduleUnlock: { ensure: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    roleApi = {
      getRoles: vi.fn(async () => ROLES),
      getAssignedPermissionIds: vi.fn(async () => ['p1']),
      assignRolePermissions: vi.fn(async () => undefined),
      createRole: vi.fn(async () => undefined),
      updateRole: vi.fn(async () => undefined),
      deleteRole: vi.fn(async () => undefined),
    };
    permissionApi = { getPermissionGroups: vi.fn(async () => GROUPS) };
    auth = {
      hasPermission: vi.fn(() => true),
      issueStepUp: vi.fn(async () => ({ token: 'role-step-up', expiresAt: '' })),
      refreshSession: vi.fn(async () => undefined),
    };
    moduleUnlock = { ensure: vi.fn(async () => true) };

    await TestBed.configureTestingModule({
      imports: [RolesPage],
      providers: [
        provideZonelessChangeDetection(),
        { provide: RoleApiService, useValue: roleApi },
        { provide: PermissionApiService, useValue: permissionApi },
        { provide: AuthService, useValue: auth },
        { provide: ModuleUnlockService, useValue: moduleUnlock },
        { provide: MatDialog, useValue: { open: vi.fn() } },
        { provide: MatSnackBar, useValue: { open: vi.fn() } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(RolesPage);
    page = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('filters roles by status or code and clears unmatched filters', async () => {
    const element: HTMLElement = fixture.nativeElement;
    element.querySelectorAll<HTMLButtonElement>('app-segmented [role="tab"]')[2].click();
    await fixture.whenStable();
    expect(page.filteredRoles()).toHaveLength(1);
    page.search.set('EDITOR');
    await fixture.whenStable();
    expect(element.textContent).toContain('没有匹配的角色');
    page.status.set('all');
    await fixture.whenStable();
    expect(page.filteredRoles()).toHaveLength(1);
    element.querySelector<HTMLButtonElement>('button[aria-label="重置角色筛选条件"]')!.click();
    await fixture.whenStable();
    expect(page.search()).toBe('');
    expect(page.filteredRoles()).toEqual(page.roles());
  });

  it('loads roles, exposes labels and view switching, and handles retry errors', async () => {
    expect(page.roles()).toEqual(ROLES);
    expect(page.canWrite()).toBe(true);
    expect(page.canAssign()).toBe(true);
    expect(page.activeRoleCount()).toBe(1);
    expect(page.roleSummaryText()).toBe('共 2 个角色，已启用 1 个');
    expect(page.dataScopeLabel('department_and_children')).toBe('部门及下级');

    page.setView('list');
    await fixture.whenStable();
    expect(page.view()).toBe('list');
    expect(fixture.nativeElement.textContent).toContain('共 2 个角色，已启用 1 个');
    const deleteEditorBtn = fixture.nativeElement.querySelector(
      'button[aria-label="删除角色 编辑员"]',
    ) as HTMLButtonElement;
    const deleteViewerBtn = fixture.nativeElement.querySelector(
      'button[aria-label="删除角色 只读访客"]',
    ) as HTMLButtonElement;
    expect(deleteEditorBtn.disabled).toBe(true);
    expect(deleteViewerBtn.disabled).toBe(false);

    roleApi.getRoles.mockRejectedValueOnce(new HttpErrorResponse({ status: 500 }));
    page.retry();
    await vi.waitFor(() => expect(page.error()).toBe('角色数据加载失败，请稍后重试'));

    roleApi.getRoles.mockResolvedValueOnce([]);
    page.retry();
    await vi.waitFor(() => expect(page.error()).toBeNull());
    page.setView('grid');
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('暂无角色');
  });

  it('summarizes used permission groups and shows actions for an editable role', async () => {
    const element: HTMLElement = fixture.nativeElement;
    const coverage = element.querySelector('progress')!;
    expect(coverage.max).toBe(1);
    expect(coverage.value).toBe(1);
    expect(element.querySelectorAll('.role-card.inactive')).toHaveLength(1);
    expect(element.querySelectorAll('.members mat-icon')).toHaveLength(3);

    page.roleMembers.set(
      new Map([
        [
          '编辑员',
          [
            { id: '1', name: '张晓明', initials: '张', avatarColor: '1' },
            { id: '2', name: '李娜', initials: '李', avatarColor: '2' },
          ],
        ],
      ]),
    );
    await fixture.whenStable();
    expect(element.querySelectorAll('.members .member-avatar')).toHaveLength(2);
    expect(element.querySelector('.members .member-overflow')?.textContent?.trim()).toBe('+1');

    element.querySelector<HTMLButtonElement>('[aria-label="更多操作 编辑员"]')!.click();
    await fixture.whenStable();
    const menu = document.querySelector('[role="menu"]')!;
    expect(menu.querySelector('[aria-label="权限设置 编辑员"]')).not.toBeNull();
    expect(menu.querySelector('[aria-label="停用角色 编辑员"]')).not.toBeNull();
    expect(menu.querySelector<HTMLButtonElement>('[aria-label="删除角色 编辑员"]')!.disabled).toBe(
      true,
    );
  });

  it('does not offer changes to built-in role permissions or state', async () => {
    page.roles.set([{ ...ROLES[0], code: 'super_admin', permissionGroupIds: [] }]);
    await fixture.whenStable();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('progress')).toBeNull();
    expect(element.querySelector('[aria-label="系统内置角色，权限不可修改"]')).not.toBeNull();
    element.querySelector<HTMLButtonElement>('[aria-label="更多操作 编辑员"]')!.click();
    await fixture.whenStable();
    expect(document.querySelectorAll('[role="menuitem"]')).toHaveLength(1);
    expect(document.querySelector('[role="menuitem"]')?.getAttribute('aria-label')).toBe(
      '编辑角色 编辑员',
    );
  });

  it('creates and updates roles using module unlock or step-up authentication', async () => {
    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const snackBar = (page as unknown as { snackBar: MatSnackBar }).snackBar;
    vi.spyOn(snackBar, 'open').mockImplementation(() => null as never);

    vi.spyOn(dialog, 'open')
      .mockReturnValueOnce({ afterClosed: () => of(undefined) } as never)
      .mockReturnValueOnce({
        afterClosed: () =>
          of({
            code: 'auditor',
            name: '审计员',
            category: '审计',
            icon: '',
            color: 'primary',
            description: '',
            dataScope: 'organization',
            isActive: true,
          }),
      } as never)
      .mockReturnValueOnce({
        afterClosed: () =>
          of({
            code: 'editor',
            name: '高级编辑',
            category: '业务',
            icon: 'edit',
            color: 'primary',
            description: '更新描述',
            dataScope: 'department',
            isActive: true,
          }),
      } as never)
      .mockReturnValueOnce({
        afterClosed: () =>
          of({
            code: 'editor',
            name: '高级编辑',
            category: '业务',
            icon: '',
            color: 'primary',
            description: '',
            dataScope: 'all',
            isActive: false,
          }),
      } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '123456' }),
      } as never);

    await page.onCreateRole();
    expect(roleApi.createRole).not.toHaveBeenCalled();

    await page.onCreateRole();
    expect(roleApi.createRole).toHaveBeenCalledWith({
      code: 'auditor',
      name: '审计员',
      category: '审计',
      icon: null,
      color: 'primary',
      description: null,
      dataScope: 'organization',
    });

    await page.onEditRole(ROLES[0]);
    expect(roleApi.updateRole).toHaveBeenCalledWith(
      '1',
      {
        name: '高级编辑',
        category: '业务',
        icon: 'edit',
        color: 'primary',
        description: '更新描述',
      },
      undefined,
    );

    await page.onEditRole(ROLES[0]);
    expect(roleApi.updateRole).toHaveBeenCalledWith(
      '1',
      {
        name: '高级编辑',
        category: '业务',
        icon: null,
        color: 'primary',
        description: null,
        dataScope: 'all',
        isActive: false,
      },
      'role-step-up',
    );
  });

  it('toggles role active status with confirmation and step-up', async () => {
    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const snackBar = (page as unknown as { snackBar: MatSnackBar }).snackBar;
    vi.spyOn(snackBar, 'open').mockImplementation(() => null as never);

    vi.spyOn(dialog, 'open')
      .mockReturnValueOnce({ afterClosed: () => of(false) } as never)
      .mockReturnValueOnce({ afterClosed: () => of(true) } as never)
      .mockReturnValueOnce({ afterClosed: () => of(undefined) } as never)
      .mockReturnValueOnce({ afterClosed: () => of(true) } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '' }),
      } as never)
      .mockReturnValueOnce({ afterClosed: () => of(true) } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '' }),
      } as never);

    await page.onToggleRoleStatus(ROLES[0]);
    await page.onToggleRoleStatus(ROLES[0]);
    expect(roleApi.updateRole).not.toHaveBeenCalled();

    await page.onToggleRoleStatus(ROLES[0]);
    expect(roleApi.updateRole).toHaveBeenCalledWith('1', { isActive: false }, 'role-step-up');

    await page.onToggleRoleStatus(ROLES[1]);
    expect(roleApi.updateRole).toHaveBeenCalledWith('2', { isActive: true }, 'role-step-up');
  });

  it('deletes empty roles and blocks deletion when members exist', async () => {
    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const snackBar = (page as unknown as { snackBar: MatSnackBar }).snackBar;
    const openSnackBar = vi.spyOn(snackBar, 'open').mockImplementation(() => null as never);

    await page.onDeleteRole(ROLES[0]);
    expect(openSnackBar).toHaveBeenCalledWith(
      '该角色仍有成员，请先迁移用户后再删除',
      '关闭',
      expect.objectContaining({ duration: 5000 }),
    );

    vi.spyOn(dialog, 'open')
      .mockReturnValueOnce({ afterClosed: () => of(true) } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '' }),
      } as never);

    await page.onDeleteRole(ROLES[1]);
    expect(roleApi.deleteRole).toHaveBeenCalledWith('2', 'role-step-up');
  });

  it('assigns permissions and handles step-up and API errors', async () => {
    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const snackBar = (page as unknown as { snackBar: MatSnackBar }).snackBar;
    const openSnackBar = vi.spyOn(snackBar, 'open').mockImplementation(() => null as never);

    vi.spyOn(dialog, 'open')
      .mockReturnValueOnce({ afterClosed: () => of(['p1']) } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '654321' }),
      } as never)
      .mockReturnValueOnce({ afterClosed: () => of(['p1']) } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'bad', totpCode: '' }),
      } as never);

    await page.onEditPermissions(ROLES[0]);
    expect(roleApi.assignRolePermissions).toHaveBeenCalledWith('1', ['p1'], 'role-step-up');

    auth.issueStepUp.mockRejectedValueOnce(new HttpErrorResponse({ status: 401 }));
    await page.onEditPermissions(ROLES[0]);
    expect(openSnackBar).toHaveBeenCalledWith(
      '身份再认证失败',
      '关闭',
      expect.objectContaining({ duration: 5000 }),
    );

    permissionApi.getPermissionGroups.mockRejectedValueOnce(new HttpErrorResponse({ status: 500 }));
    await page.onEditPermissions(ROLES[0]);
    expect(openSnackBar).toHaveBeenCalledWith(
      '权限数据加载失败',
      '关闭',
      expect.objectContaining({ duration: 5000 }),
    );
  });

  it('prevents concurrent re-entry when loading permission data for a role', async () => {
    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const dialogOpen = vi
      .spyOn(dialog, 'open')
      .mockReturnValue({ afterClosed: () => of(undefined) } as never);

    let resolveGroups!: (groups: PermissionGroup[]) => void;
    permissionApi.getPermissionGroups.mockImplementationOnce(
      () => new Promise<PermissionGroup[]>((resolve) => (resolveGroups = resolve)),
    );

    const first = page.onEditPermissions(ROLES[0]);
    const second = page.onEditPermissions(ROLES[0]);
    expect(permissionApi.getPermissionGroups).toHaveBeenCalledTimes(1);
    resolveGroups(GROUPS);
    await Promise.all([first, second]);
    expect(dialogOpen).toHaveBeenCalledTimes(1);
  });

  it('loads real member initial avatars in a single request when user:directory:read is granted', async () => {
    const getUsers = vi.fn(async () => ({
      items: [
        {
          id: '1',
          username: 'zhang',
          name: '张晓明',
          email: 'z@example.com',
          departmentId: 1,
          roles: ['编辑员'],
          mfaEnabled: true,
          mfaMethods: ['totp'],
          status: 'active' as const,
          lastLogin: null,
          createdAt: '2026-01-01T00:00:00Z',
          avatarColor: '1',
        },
      ],
      total: 1,
      page: 1,
      pageSize: 100,
      roleOptions: ['编辑员'],
    }));
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [RolesPage],
      providers: [
        provideZonelessChangeDetection(),
        { provide: RoleApiService, useValue: roleApi },
        { provide: PermissionApiService, useValue: permissionApi },
        { provide: UserApiService, useValue: { getUsers } },
        { provide: AuthService, useValue: auth },
        { provide: ModuleUnlockService, useValue: moduleUnlock },
        { provide: MatDialog, useValue: { open: vi.fn() } },
        { provide: MatSnackBar, useValue: { open: vi.fn() } },
      ],
    }).compileComponents();
    const fresh = TestBed.createComponent(RolesPage);
    await fresh.whenStable();
    expect(getUsers).toHaveBeenCalledTimes(1);
    expect(fresh.nativeElement.querySelector('.member-avatar')?.textContent?.trim()).toBe('张');
  });

  it('falls back to neutral placeholders for duplicate role names and zero-member roles', async () => {
    page.roles.set([
      { ...ROLES[0], id: '10', code: 'ops_a', name: '运营', members: 2, isActive: true },
      { ...ROLES[0], id: '11', code: 'ops_b', name: '运营', members: 0, isActive: true },
    ]);
    page.roleMembers.set(
      new Map([['运营', [{ id: '1', name: '张晓明', initials: '张', avatarColor: '1' }]]]),
    );
    await fixture.whenStable();

    const cards = Array.from(
      fixture.nativeElement.querySelectorAll('.role-card') as NodeListOf<HTMLElement>,
    );
    expect(cards).toHaveLength(2);
    expect(cards[0].querySelectorAll('.member-avatar')).toHaveLength(0);
    expect(cards[0].querySelectorAll('.members mat-icon')).toHaveLength(2);
    expect(cards[1].querySelectorAll('.member-avatar')).toHaveLength(0);
    expect(cards[1].querySelectorAll('.members mat-icon')).toHaveLength(0);
  });
});
