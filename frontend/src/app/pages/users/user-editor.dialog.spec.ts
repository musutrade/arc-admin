import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { Role } from '../../core/models';
import { UserEditorDialog, UserEditorData } from './user-editor.dialog';

const user = {
  id: '7',
  username: 'support',
  name: '支持人员',
  email: 'support@example.com',
  departmentId: 3,
  roles: ['二线支持'],
  mfaEnabled: false,
  mfaMethods: [],
  status: 'active' as const,
  lastLogin: null,
  createdAt: '2026-08-08T00:00:00Z',
  avatarColor: '#165dff',
};

describe('UserEditorDialog', () => {
  async function create(data: UserEditorData): Promise<ComponentFixture<UserEditorDialog>> {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [UserEditorDialog],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatDialogRef, useValue: { close: vi.fn() } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(UserEditorDialog);
    await fixture.whenStable();
    return fixture;
  }

  it('hides privileged controls when the operator lacks their permissions', async () => {
    const fixture = await create({
      user,
      roles: [],
      departments: [],
      defaultDepartmentId: 1,
      canResetPassword: false,
      canManageStatus: false,
      canManageRoles: false,
      canManageDepartment: false,
    });
    const text = fixture.nativeElement.textContent as string;
    expect(text).not.toContain('新密码');
    expect(text).not.toContain('状态');
    expect(text).not.toContain('角色');
  });

  it('filters role choices without losing selections, disables inactive roles and guards unsaved edits', async () => {
    const role: Role = {
      id: '5',
      name: '二线支持',
      code: 'support',
      category: '客服',
      description: '受理工单',
      icon: 'support',
      color: 'primary',
      dataScope: 'self',
      members: 1,
      isActive: true,
      permissionGroupIds: [],
    };
    const fixture = await create({
      user,
      roles: [
        role,
        { ...role, id: '6', name: '审计', code: 'auditor', description: '查看操作记录' },
        { ...role, id: '7', name: '访客', code: 'guest', description: '', isActive: false },
      ],
      departments: [],
      defaultDepartmentId: null,
      canResetPassword: false,
      canManageStatus: false,
      canManageRoles: true,
      canManageDepartment: false,
    });
    const dialog = fixture.componentInstance;
    const search = fixture.nativeElement.querySelector('input[type="search"]') as HTMLInputElement;
    const options = () =>
      [...fixture.nativeElement.querySelectorAll('input[type="checkbox"]')] as HTMLInputElement[];
    expect(dialog.canDismiss()).toBe(true);
    expect(options()[0].checked).toBe(true);
    expect(options()[2].disabled).toBe(true);
    search.value = 'AUDIT';
    search.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(options()).toHaveLength(1);
    options()[0].click();
    await fixture.whenStable();
    expect(dialog.userModel().roleIds).toEqual(['5', '6']);
    search.value = '工单';
    search.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(options()).toHaveLength(1);
    options()[0].click();
    expect(dialog.userModel().roleIds).toEqual(['6']);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    try {
      expect(dialog.canDismiss()).toBe(false);
      expect(confirm).toHaveBeenCalledOnce();
    } finally {
      confirm.mockRestore();
    }
  });

  it('shows privileged controls, password field, and multi-select hint when all permissions are present', async () => {
    const fixture = await create({
      user,
      roles: [],
      departments: [
        {
          id: 3,
          organizationId: 1,
          parentId: 1,
          code: 'support',
          name: '支持部',
          status: 'active',
          depth: 1,
          memberCount: 1,
          childCount: 0,
          createdAt: '2026-08-08T00:00:00Z',
          updatedAt: '2026-08-08T00:00:00Z',
        },
      ],
      defaultDepartmentId: 1,
      canResetPassword: true,
      canManageStatus: true,
      canManageRoles: true,
      canManageDepartment: true,
    });
    const text = fixture.nativeElement.textContent as string;
    expect(fixture.nativeElement.querySelector('app-dialog-shell')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('app-password-field #user-password')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('#user-roles-hint.field-hint')).not.toBeNull();
    expect(text).toContain('新密码');
    expect(text).toContain('状态');
    expect(text).toContain('角色');
    expect(text).toContain('所属部门');
  });

  it('defaults departmentId to first active department, validates username pattern, and renders accessible alert errors', async () => {
    const fixture = await create({
      roles: [],
      departments: [
        {
          id: 2,
          organizationId: 1,
          parentId: 1,
          code: 'archived',
          name: '已停用部',
          status: 'inactive',
          depth: 1,
          memberCount: 0,
          childCount: 0,
          createdAt: '2026-08-08T00:00:00Z',
          updatedAt: '2026-08-08T00:00:00Z',
        },
        {
          id: 5,
          organizationId: 1,
          parentId: 1,
          code: 'active_dept',
          name: '活跃部',
          status: 'active',
          depth: 1,
          memberCount: 0,
          childCount: 0,
          createdAt: '2026-08-08T00:00:00Z',
          updatedAt: '2026-08-08T00:00:00Z',
        },
      ],
      defaultDepartmentId: null,
      canResetPassword: true,
      canManageStatus: true,
      canManageRoles: true,
      canManageDepartment: true,
    });
    const dialog = fixture.componentInstance;

    expect(fixture.nativeElement.querySelector('form')?.noValidate).toBe(true);
    expect(dialog.userModel().departmentId).toBe('5');

    dialog.userModel.update((current) => ({ ...current, username: 'bad user!' }));
    expect(dialog.userForm.username().invalid()).toBe(true);

    dialog.userModel.update((current) => ({ ...current, username: 'good_user-1' }));
    expect(dialog.userForm.username().valid()).toBe(true);

    dialog.submit();
    await fixture.whenStable();

    const displayNameInput = fixture.nativeElement.querySelector(
      '#user-display-name',
    ) as HTMLInputElement;
    const displayNameError = fixture.nativeElement.querySelector(
      '#user-display-name-error',
    ) as HTMLElement;
    expect(displayNameInput.getAttribute('aria-invalid')).toBe('true');
    expect(displayNameInput.getAttribute('aria-describedby')).toBe('user-display-name-error');
    expect(displayNameError.getAttribute('role')).toBe('alert');
    expect(displayNameError.textContent).toContain('请输入不超过 128 个字符的显示名称。');
  });
});
