import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { AssignPermissionsData, AssignPermissionsDialog } from './assign-permissions.dialog';

const DATA: AssignPermissionsData = {
  role: {
    roleId: '2',
    roleCode: 'editor',
    roleName: '编辑员',
    icon: 'edit',
    color: 'primary',
    usersAssigned: 3,
    active: true,
    groupIds: ['users'],
  },
  groups: [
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
          description: '浏览用户目录',
        },
        {
          id: 'p2',
          code: 'user:write',
          name: '编辑用户',
          type: 'button',
          description: '更新用户资料',
        },
      ],
    },
    {
      id: 'audit',
      code: 'audit',
      name: '审计',
      icon: 'fact_check',
      permissions: [
        {
          id: 'p3',
          code: 'audit:logs:read',
          name: '查看日志',
          type: 'api',
          description: '查询操作记录',
        },
      ],
    },
  ],
  assigned: ['p1'],
};

describe('AssignPermissionsDialog', () => {
  let fixture: ComponentFixture<AssignPermissionsDialog>;
  let dialog: AssignPermissionsDialog;
  let close: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    close = vi.fn();

    await TestBed.configureTestingModule({
      imports: [AssignPermissionsDialog],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MAT_DIALOG_DATA, useValue: DATA },
        { provide: MatDialogRef, useValue: { close } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AssignPermissionsDialog);
    dialog = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('filters permissions by name, code, and description and renders empty state when no match', async () => {
    expect(dialog.visibleCount()).toBe(3);

    dialog.searchPermissions('编辑用户');
    expect(dialog.visibleIds()).toEqual(['p2']);

    dialog.searchPermissions('audit:logs');
    expect(dialog.visibleIds()).toEqual(['p3']);

    dialog.searchPermissions('浏览用户');
    expect(dialog.visibleIds()).toEqual(['p1']);

    dialog.searchPermissions('nonexistent-permission');
    await fixture.whenStable();
    expect(dialog.visibleCount()).toBe(0);
    expect(fixture.nativeElement.querySelector('app-empty-state')).not.toBeNull();

    dialog.searchPermissions('');
    expect(dialog.visibleCount()).toBe(3);
  });

  it('toggles, selects all, clears, inverts, and toggles permission groups', () => {
    expect(dialog.someVisibleChecked()).toBe(true);
    expect(dialog.allVisibleChecked()).toBe(false);
    expect(dialog.isAssigned(DATA.groups[0].permissions[0])).toBe(true);
    expect(dialog.groupSelectedCount(DATA.groups[0])).toBe(1);
    expect(dialog.isGroupAllChecked(DATA.groups[0])).toBe(false);
    expect(dialog.isGroupSomeChecked(DATA.groups[0])).toBe(true);

    dialog.toggleGroup(DATA.groups[0], true);
    expect(dialog.isGroupAllChecked(DATA.groups[0])).toBe(true);
    expect(dialog.isGroupSomeChecked(DATA.groups[0])).toBe(false);

    dialog.toggleGroup(DATA.groups[0], false);
    expect(dialog.groupSelectedCount(DATA.groups[0])).toBe(0);

    dialog.selectAll();
    expect(dialog.allVisibleChecked()).toBe(true);
    expect(dialog.selectedCount()).toBe(3);

    dialog.togglePermission('p2', false);
    expect(dialog.selectedCount()).toBe(2);

    dialog.invertSelection();
    expect([...dialog.assigned()]).toEqual(['p2']);

    dialog.clearSelection();
    expect(dialog.selectedCount()).toBe(0);
  });

  it('exposes permission type labels and badge tones', () => {
    expect(dialog.permissionTypeLabel('menu')).toBe('菜单');
    expect(dialog.permissionTypeTone('menu')).toBe('info');
    expect(dialog.permissionTypeLabel('button')).toBe('按钮');
    expect(dialog.permissionTypeTone('button')).toBe('feature');
    expect(dialog.permissionTypeLabel('api')).toBe('API');
    expect(dialog.permissionTypeTone('api')).toBe('success');
  });

  it('closes with selected permissions on save or undefined on cancel', () => {
    dialog.togglePermission('p3', true);
    dialog.onSave();
    expect(close).toHaveBeenCalledWith(expect.arrayContaining(['p1', 'p3']));

    dialog.onCancel();
    expect(close).toHaveBeenCalledWith();
  });

  it('tracks visible selected count separately from total selected count and uses shared UI markup', async () => {
    expect(fixture.nativeElement.querySelector('app-dialog-shell')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('app-search-input')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('app-code-badge')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('app-status-badge')).not.toBeNull();

    dialog.searchPermissions('audit:logs');
    await fixture.whenStable();

    expect(dialog.selectedCount()).toBe(1);
    expect(dialog.visibleCount()).toBe(1);
    expect(dialog.selectedVisibleCount()).toBe(0);
    expect(fixture.nativeElement.querySelector('.footer-count')?.textContent).toContain(
      '已选择 1 项（当前可见 0 / 1）',
    );

    const permItem = fixture.nativeElement.querySelector('.perm-item') as HTMLElement;
    expect(permItem.tagName).toBe('DIV');
    expect(permItem.querySelector('mat-checkbox .perm-text')).not.toBeNull();
  });
});
