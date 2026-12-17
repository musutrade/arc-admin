import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { of } from 'rxjs';
import { PermissionApiService } from '../../core/api/permission-api.service';
import { RoleApiService } from '../../core/api/role-api.service';
import { AuthService } from '../../core/auth.service';
import { PermissionGroup, RolePermissionRow } from '../../core/models';
import { ModuleUnlockService } from '../../core/module-unlock.service';
import { RolePermissionsPage } from './role-permissions';

const ROWS: RolePermissionRow[] = [
  {
    roleId: '2',
    roleCode: 'editor',
    roleName: '编辑员',
    icon: 'edit',
    color: 'primary',
    usersAssigned: 4,
    active: true,
    groupIds: ['users'],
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
        description: '查看用户列表',
      },
    ],
  },
];

describe('RolePermissionsPage', () => {
  let fixture: ComponentFixture<RolePermissionsPage>;
  let page: RolePermissionsPage;
  let roleApi: {
    getRolePermissionRows: ReturnType<typeof vi.fn>;
    getAssignedPermissionIds: ReturnType<typeof vi.fn>;
    assignRolePermissions: ReturnType<typeof vi.fn>;
    createRole: ReturnType<typeof vi.fn>;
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
      getRolePermissionRows: vi.fn(async () => ROWS),
      getAssignedPermissionIds: vi.fn(async () => ['p1']),
      assignRolePermissions: vi.fn(async () => undefined),
      createRole: vi.fn(async () => undefined),
    };
    permissionApi = { getPermissionGroups: vi.fn(async () => GROUPS) };
    auth = {
      hasPermission: vi.fn(() => true),
      issueStepUp: vi.fn(async () => ({ token: 'step-up-token', expiresAt: '' })),
      refreshSession: vi.fn(async () => undefined),
    };
    moduleUnlock = { ensure: vi.fn(async () => true) };

    await TestBed.configureTestingModule({
      imports: [RolePermissionsPage],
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

    fixture = TestBed.createComponent(RolePermissionsPage);
    page = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('filters roles by status or code and clears unmatched filters', async () => {
    const element: HTMLElement = fixture.nativeElement;
    element.querySelectorAll<HTMLButtonElement>('app-segmented [role="tab"]')[2].click();
    await fixture.whenStable();
    expect(page.filteredRows()).toHaveLength(0);
    page.search.set('EDITOR');
    await fixture.whenStable();
    expect(element.textContent).toContain('没有匹配的角色');
    page.status.set('all');
    await fixture.whenStable();
    expect(page.filteredRows()).toHaveLength(1);
    element.querySelector<HTMLButtonElement>('button[aria-label="重置角色筛选条件"]')!.click();
    await fixture.whenStable();
    expect(page.search()).toBe('');
    expect(page.filteredRows()).toEqual(page.rows());
  });

  it('loads rows, renders empty state when no roles exist, and handles load errors with retry', async () => {
    expect(page.rows()).toEqual(ROWS);
    expect(page.canCreateRole()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('editor');

    roleApi.getRolePermissionRows.mockRejectedValueOnce(new HttpErrorResponse({ status: 500 }));
    page.retry();
    await vi.waitFor(() => expect(page.error()).toBe('角色权限数据加载失败，请稍后重试'));

    roleApi.getRolePermissionRows.mockResolvedValueOnce([]);
    page.retry();
    await vi.waitFor(() => expect(page.error()).toBeNull());
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('暂无可配置的角色');
  });

  it('uses the configured icon and identifies locked permissions for built-in roles', async () => {
    page.rows.set([
      ...ROWS,
      {
        ...ROWS[0],
        roleId: '1',
        roleCode: 'super_admin',
        roleName: '超级管理员',
        icon: 'shield',
        color: 'warning',
      },
    ]);
    await fixture.whenStable();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('.role-icon[data-color="warning"]')?.textContent).toContain(
      'shield',
    );
    expect(element.querySelector('[aria-label="系统内置角色，权限不可修改"]')).not.toBeNull();
    expect(element.querySelector('[aria-label="编辑权限 超级管理员"]')).toBeNull();
    expect(element.querySelector('[aria-label="编辑权限 编辑员"]')).not.toBeNull();
    expect(page.editableCount()).toBe(1);
  });

  it('edits role permissions after assignment and step-up confirmation', async () => {
    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const snackBar = (page as unknown as { snackBar: MatSnackBar }).snackBar;
    const dialogOpen = vi
      .spyOn(dialog, 'open')
      .mockReturnValueOnce({ afterClosed: () => of(['p1', 'p2']) } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '123456' }),
      } as never);
    const snackBarOpen = vi.spyOn(snackBar, 'open').mockImplementation(() => null as never);

    await page.onEditPermissions(ROWS[0]);

    expect(dialogOpen).toHaveBeenCalledTimes(2);
    expect(auth.issueStepUp).toHaveBeenCalledWith('roles.permissions.write', 'pwd', '123456');
    expect(roleApi.assignRolePermissions).toHaveBeenCalledWith('2', ['p1', 'p2'], 'step-up-token');
    expect(auth.refreshSession).toHaveBeenCalledTimes(1);
    expect(snackBarOpen).toHaveBeenCalledWith(
      '已更新 编辑员 的权限',
      '关闭',
      expect.objectContaining({ duration: 3000 }),
    );
  });

  it('aborts editing permissions when dialog or step-up is cancelled and reports errors', async () => {
    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const snackBar = (page as unknown as { snackBar: MatSnackBar }).snackBar;
    const dialogOpen = vi
      .spyOn(dialog, 'open')
      .mockReturnValueOnce({ afterClosed: () => of(undefined) } as never)
      .mockReturnValueOnce({ afterClosed: () => of(['p1']) } as never)
      .mockReturnValueOnce({ afterClosed: () => of(undefined) } as never);
    const snackBarOpen = vi.spyOn(snackBar, 'open').mockImplementation(() => null as never);

    await page.onEditPermissions(ROWS[0]);
    await page.onEditPermissions(ROWS[0]);
    expect(roleApi.assignRolePermissions).not.toHaveBeenCalled();

    permissionApi.getPermissionGroups.mockRejectedValueOnce(new HttpErrorResponse({ status: 500 }));
    await page.onEditPermissions(ROWS[0]);
    expect(snackBarOpen).toHaveBeenCalledWith(
      '权限数据加载失败',
      '关闭',
      expect.objectContaining({ duration: 5000 }),
    );
    expect(dialogOpen).toHaveBeenCalledTimes(3);
  });

  it('reports save errors separately and guards onEditPermissions against concurrent re-entry', async () => {
    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const snackBar = (page as unknown as { snackBar: MatSnackBar }).snackBar;
    const snackBarOpen = vi.spyOn(snackBar, 'open').mockImplementation(() => null as never);
    const dialogOpen = vi
      .spyOn(dialog, 'open')
      .mockReturnValueOnce({ afterClosed: () => of(['p1']) } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '123456' }),
      } as never)
      .mockReturnValueOnce({ afterClosed: () => of(undefined) } as never);

    roleApi.assignRolePermissions.mockRejectedValueOnce(new HttpErrorResponse({ status: 500 }));
    await page.onEditPermissions(ROWS[0]);
    expect(snackBarOpen).toHaveBeenCalledWith(
      '权限保存失败',
      '关闭',
      expect.objectContaining({ duration: 5000 }),
    );

    permissionApi.getPermissionGroups.mockClear();
    let resolveGroups!: (groups: PermissionGroup[]) => void;
    permissionApi.getPermissionGroups.mockImplementationOnce(
      () => new Promise<PermissionGroup[]>((resolve) => (resolveGroups = resolve)),
    );
    const first = page.onEditPermissions(ROWS[0]);
    const second = page.onEditPermissions(ROWS[0]);
    expect(permissionApi.getPermissionGroups).toHaveBeenCalledTimes(1);
    resolveGroups(GROUPS);
    await Promise.all([first, second]);
    expect(dialogOpen).toHaveBeenCalledTimes(3);
  });

  it('creates a role when editor and module unlock succeed, and handles cancellations/errors', async () => {
    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const snackBar = (page as unknown as { snackBar: MatSnackBar }).snackBar;
    const dialogOpen = vi
      .spyOn(dialog, 'open')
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
            code: 'auditor',
            name: '审计员',
            category: '审计',
            icon: 'shield',
            color: 'primary',
            description: '只读审计',
            dataScope: 'organization',
            isActive: true,
          }),
      } as never)
      .mockReturnValueOnce({
        afterClosed: () =>
          of({
            code: 'dup',
            name: '重复角色',
            category: '审计',
            icon: '',
            color: 'primary',
            description: '',
            dataScope: 'self',
            isActive: true,
          }),
      } as never);
    const snackBarOpen = vi.spyOn(snackBar, 'open').mockImplementation(() => null as never);

    await page.onCreateRole();
    expect(moduleUnlock.ensure).not.toHaveBeenCalled();

    moduleUnlock.ensure.mockResolvedValueOnce(false);
    await page.onCreateRole();
    expect(roleApi.createRole).not.toHaveBeenCalled();

    await page.onCreateRole();
    expect(roleApi.createRole).toHaveBeenCalledWith({
      code: 'auditor',
      name: '审计员',
      category: '审计',
      icon: 'shield',
      color: 'primary',
      description: '只读审计',
      dataScope: 'organization',
    });
    expect(snackBarOpen).toHaveBeenCalledWith(
      '已创建 审计员',
      '关闭',
      expect.objectContaining({ duration: 3000 }),
    );

    roleApi.createRole.mockRejectedValueOnce(new HttpErrorResponse({ status: 409 }));
    await page.onCreateRole();
    expect(snackBarOpen).toHaveBeenCalledWith(
      '角色创建失败',
      '关闭',
      expect.objectContaining({ duration: 5000 }),
    );
    expect(dialogOpen).toHaveBeenCalledTimes(4);
  });
});
