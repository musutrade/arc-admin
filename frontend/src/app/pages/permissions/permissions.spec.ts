import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { PermissionApiService } from '../../core/api/permission-api.service';
import { PermissionGroup } from '../../core/models';
import { PermissionsPage } from './permissions';

const GROUPS: PermissionGroup[] = [
  {
    id: 'users',
    code: 'users',
    name: '用户管理',
    icon: 'group',
    permissions: [
      {
        id: '1',
        code: 'user:directory:read',
        name: '查看用户',
        type: 'menu',
        description: '浏览用户列表',
      },
      {
        id: '2',
        code: 'user:write',
        name: '编辑用户',
        type: 'button',
        description: '创建与更新用户资料',
      },
    ],
  },
  {
    id: 'audit',
    code: 'audit',
    name: '审计日志',
    icon: 'fact_check',
    permissions: [
      {
        id: '3',
        code: 'audit:logs:read',
        name: '查看审计接口',
        type: 'api',
        description: '调用审计查询接口',
      },
    ],
  },
];

describe('PermissionsPage', () => {
  let fixture: ComponentFixture<PermissionsPage>;
  let page: PermissionsPage;
  let getPermissionGroups: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    getPermissionGroups = vi.fn(async () => GROUPS);

    await TestBed.configureTestingModule({
      imports: [PermissionsPage],
      providers: [
        provideZonelessChangeDetection(),
        { provide: PermissionApiService, useValue: { getPermissionGroups } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(PermissionsPage);
    page = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('loads permission groups and filters by keyword and type', async () => {
    expect(page.loading()).toBe(false);
    expect(page.totalCount()).toBe(3);

    const counts = () =>
      Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.group-count'), (el) =>
        el.textContent?.trim(),
      );
    expect(counts()).toEqual(['2', '1']);

    page.applyTypeFilter('api');
    await fixture.whenStable();
    expect(counts()).toEqual(['1']);
    expect(page.filteredGroups()).toHaveLength(1);
    expect(page.filteredGroups()[0].id).toBe('audit');

    page.applyTypeFilter('all');
    page.searchPermissions('user:write');
    expect(page.totalCount()).toBe(1);
    expect(page.filteredGroups()[0].permissions[0].code).toBe('user:write');

    page.searchPermissions('查询接口');
    expect(page.totalCount()).toBe(1);
    expect(page.filteredGroups()[0].permissions[0].id).toBe('3');
  });

  it('shows category totals and switches the visible permissions through the toolbar', async () => {
    expect(page.typeOptions().map((option) => option.count)).toEqual([3, 1, 1, 1]);
    const element: HTMLElement = fixture.nativeElement;
    const tabs = element.querySelectorAll<HTMLButtonElement>('app-segmented [role="tab"]');
    tabs[2].click();
    await fixture.whenStable();
    expect(page.typeFilter()).toBe('button');
    expect(element.querySelectorAll('.perm-row')).toHaveLength(1);
    expect(element.querySelector('.perm-name')?.textContent).toContain('编辑用户');
    element.querySelector<HTMLButtonElement>('button[aria-label="重置权限筛选条件"]')!.click();
    await fixture.whenStable();
    expect(page.totalCount()).toBe(3);
  });

  it('toggles collapsed group state and auto-expands matching groups while searching', async () => {
    expect(page.filteredGroups()[0].collapsed).toBe(false);
    page.toggleGroup('users');
    expect(page.filteredGroups()[0].collapsed).toBe(true);

    page.searchPermissions('user:write');
    await fixture.whenStable();
    expect(page.isSearching()).toBe(true);
    expect(page.filteredGroups()[0].collapsed).toBe(false);

    page.toggleGroup('users');
    expect(page.filteredGroups()[0].collapsed).toBe(false);

    page.resetFilters();
    expect(page.isFiltering()).toBe(false);
    expect(page.filteredGroups()[0].collapsed).toBe(true);

    page.toggleGroup('users');
    expect(page.filteredGroups()[0].collapsed).toBe(false);
  });

  it('sets an error message on failure and recovers on retry', async () => {
    getPermissionGroups.mockRejectedValueOnce(new Error('network'));
    page.retry();
    await vi.waitFor(() => expect(page.error()).toBe('权限数据加载失败，请稍后重试'));
    expect(page.loading()).toBe(false);

    getPermissionGroups.mockResolvedValueOnce(GROUPS);
    page.retry();
    await vi.waitFor(() => expect(page.error()).toBeNull());
    expect(page.groups()).toEqual(GROUPS);
  });

  it('ignores stale responses when retry supersedes an earlier request', async () => {
    let resolveFirst!: (groups: PermissionGroup[]) => void;
    let resolveSecond!: (groups: PermissionGroup[]) => void;

    getPermissionGroups
      .mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)))
      .mockImplementationOnce(() => new Promise((resolve) => (resolveSecond = resolve)));

    page.retry();
    page.retry();

    resolveSecond([GROUPS[1]]);
    await vi.waitFor(() => expect(page.groups()).toEqual([GROUPS[1]]));

    resolveFirst([GROUPS[0]]);
    await fixture.whenStable();
    expect(page.groups()).toEqual([GROUPS[1]]);
  });
});
