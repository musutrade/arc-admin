import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { of } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { DepartmentApiService } from '../../features/departments/data-access/department-api.service';
import { Department } from '../../features/departments/models/department.model';
import { DepartmentsPage } from './departments';

const DEPARTMENTS: Department[] = [
  {
    id: 1,
    organizationId: 1,
    parentId: null,
    code: 'root',
    name: '总部',
    status: 'active',
    depth: 0,
    memberCount: 1,
    childCount: 1,
    createdAt: '2026-08-01T00:00:00Z',
    updatedAt: '2026-08-01T00:00:00Z',
  },
  {
    id: 2,
    organizationId: 1,
    parentId: 1,
    code: 'engineering',
    name: '研发部',
    status: 'active',
    depth: 1,
    memberCount: 3,
    childCount: 1,
    createdAt: '2026-08-01T00:00:00Z',
    updatedAt: '2026-08-01T00:00:00Z',
  },
  {
    id: 3,
    organizationId: 1,
    parentId: 2,
    code: 'platform',
    name: '平台组',
    status: 'inactive',
    depth: 2,
    memberCount: 2,
    childCount: 0,
    createdAt: '2026-08-01T00:00:00Z',
    updatedAt: '2026-08-01T00:00:00Z',
  },
];

describe('DepartmentsPage', () => {
  let fixture: ComponentFixture<DepartmentsPage>;
  let page: DepartmentsPage;
  let departmentApi: {
    list: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
  };
  let auth: {
    hasPermission: ReturnType<typeof vi.fn>;
    issueStepUp: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    departmentApi = {
      list: vi.fn(async () => DEPARTMENTS),
      create: vi.fn(async () => DEPARTMENTS[1]),
      update: vi.fn(async () => DEPARTMENTS[1]),
      delete: vi.fn(async () => undefined),
    };
    auth = {
      hasPermission: vi.fn(() => true),
      issueStepUp: vi.fn(async () => ({ token: 'dept-step-up', expiresAt: '' })),
    };

    await TestBed.configureTestingModule({
      imports: [DepartmentsPage],
      providers: [
        provideZonelessChangeDetection(),
        { provide: DepartmentApiService, useValue: departmentApi },
        { provide: AuthService, useValue: auth },
        { provide: MatDialog, useValue: { open: vi.fn() } },
        { provide: MatSnackBar, useValue: { open: vi.fn() } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(DepartmentsPage);
    page = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('loads the hierarchy and calculates summary data', () => {
    expect(page.departments()).toHaveLength(3);
    expect(page.activeCount()).toBe(2);
    expect(page.memberCount()).toBe(6);
    expect(page.statCards()[1].ratio).toBeCloseTo(2 / 3);
    expect(page.statCards()[3].ratio).toBeCloseTo(1 / 3);
    page.departments.set([]);
    expect(page.statCards()[1].ratio).toBeUndefined();
    expect(page.statCards()[3].ratio).toBeUndefined();
  });

  it('reports department totals and filters by status while keeping the ancestor path', async () => {
    expect(page.statusOptions().map((option) => option.count)).toEqual([3, 2, 1]);
    expect(page.statCards().map((card) => card.value)).toEqual(['3', '2', '6', '1']);
    const element: HTMLElement = fixture.nativeElement;
    const tabs = element.querySelectorAll<HTMLButtonElement>('app-segmented [role="tab"]');
    tabs[2].click();
    await fixture.whenStable();
    expect(page.statusFilter()).toBe('inactive');
    expect(tabs[2].getAttribute('aria-selected')).toBe('true');
    expect(page.visibleDepartments().map((department) => department.id)).toEqual([1, 2, 3]);
  });

  it('collapses descendants and keeps ancestors during search', async () => {
    const toggleButton = () =>
      fixture.nativeElement.querySelector('.tree-toggle') as HTMLButtonElement;

    expect(page.isFiltering()).toBe(false);
    expect(toggleButton().disabled).toBe(false);
    expect(toggleButton().getAttribute('aria-expanded')).toBe('true');

    page.toggle(DEPARTMENTS[0]);
    await fixture.whenStable();
    expect(page.visibleDepartments().map((department) => department.id)).toEqual([1]);
    expect(toggleButton().getAttribute('aria-expanded')).toBe('false');

    page.setSearch('platform');
    await fixture.whenStable();
    expect(page.isFiltering()).toBe(true);
    expect(toggleButton().disabled).toBe(true);
    expect(toggleButton().getAttribute('aria-expanded')).toBe('true');
    expect(page.visibleDepartments().map((department) => department.id)).toEqual([1, 2, 3]);

    page.toggle(DEPARTMENTS[0]);
    expect(page.collapsed().has(1)).toBe(true);
  });

  it('explains why a child department cannot be created under an inactive department', async () => {
    const snackBar = (page as unknown as { snackBar: MatSnackBar }).snackBar;
    const open = vi.spyOn(snackBar, 'open').mockImplementation(() => null as never);

    await page.onCreate(DEPARTMENTS[2]);

    expect(open).toHaveBeenCalledWith(
      '停用部门不能新增下级部门，请先启用该部门',
      '关闭',
      expect.objectContaining({ duration: 5000 }),
    );
    open.mockRestore();
  });

  it('filters by status, resets filters, disables invalid actions, and reloads on retry', async () => {
    const resetButton = fixture.nativeElement.querySelector(
      'button[aria-label="重置部门筛选条件"]',
    ) as HTMLButtonElement;
    expect(resetButton.disabled).toBe(true);

    const createUnderInactive = fixture.nativeElement.querySelector(
      'button[aria-label="在 平台组 下新建部门"]',
    ) as HTMLButtonElement;
    const deleteWithMembers = fixture.nativeElement.querySelector(
      'button[aria-label="删除部门 平台组"]',
    ) as HTMLButtonElement;
    expect(createUnderInactive.disabled).toBe(true);
    expect(deleteWithMembers.disabled).toBe(true);

    page.setStatus('inactive');
    await fixture.whenStable();
    expect(resetButton.disabled).toBe(false);
    expect(page.visibleDepartments().map((department) => department.id)).toEqual([1, 2, 3]);
    expect(page.isRoot(DEPARTMENTS[0])).toBe(true);
    expect(page.isRoot(DEPARTMENTS[1])).toBe(false);

    page.resetFilters();
    expect(page.search()).toBe('');
    expect(page.statusFilter()).toBe('all');

    departmentApi.list.mockRejectedValueOnce(new HttpErrorResponse({ status: 500 }));
    page.retry();
    await vi.waitFor(() => expect(page.error()).toBe('部门数据加载失败，请稍后重试'));
  });

  it('creates and updates departments with step-up authentication', async () => {
    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const snackBar = (page as unknown as { snackBar: MatSnackBar }).snackBar;
    const openSnackBar = vi.spyOn(snackBar, 'open').mockImplementation(() => null as never);
    const openDialog = vi
      .spyOn(dialog, 'open')
      .mockReturnValueOnce({ afterClosed: () => of(undefined) } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ code: 'ops', name: '运维部', status: 'active' }),
      } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ parentId: 1, code: 'ops', name: '运维部', status: 'active' }),
      } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '123456' }),
      } as never)
      .mockReturnValueOnce({
        afterClosed: () =>
          of({ parentId: 1, code: 'engineering', name: '研发中心', status: 'active' }),
      } as never)
      .mockReturnValueOnce({
        afterClosed: () => of({ currentPassword: 'pwd', totpCode: '' }),
      } as never);

    await page.onCreate(DEPARTMENTS[0]);
    expect(departmentApi.create).not.toHaveBeenCalled();
    expect(openDialog).toHaveBeenCalledWith(
      expect.anything(),
      expect.not.objectContaining({ width: '640px' }),
    );

    await page.onCreate(DEPARTMENTS[0]);
    expect(openSnackBar).toHaveBeenCalledWith(
      '请选择有效的上级部门',
      '关闭',
      expect.objectContaining({ duration: 5000 }),
    );

    await page.onCreate(DEPARTMENTS[0]);
    expect(departmentApi.create).toHaveBeenCalledWith(
      { parentId: 1, code: 'ops', name: '运维部', status: 'active' },
      'dept-step-up',
    );

    await page.onEdit(DEPARTMENTS[1]);
    expect(departmentApi.update).toHaveBeenCalledWith(
      2,
      { parentId: 1, code: 'engineering', name: '研发中心', status: 'active' },
      'dept-step-up',
    );
    expect(openDialog).toHaveBeenCalledTimes(6);
  });

  it('deletes empty leaf departments and blocks deletion with children or members', async () => {
    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const snackBar = (page as unknown as { snackBar: MatSnackBar }).snackBar;
    const openSnackBar = vi.spyOn(snackBar, 'open').mockImplementation(() => null as never);

    await page.onDelete(DEPARTMENTS[0]);
    expect(openSnackBar).toHaveBeenCalledWith(
      '请先迁移下级部门和部门成员',
      '关闭',
      expect.objectContaining({ duration: 5000 }),
    );

    const leaf: Department = { ...DEPARTMENTS[2], memberCount: 0, childCount: 0 };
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
        afterClosed: () => of({ currentPassword: 'bad', totpCode: '' }),
      } as never);

    await page.onDelete(leaf);
    await page.onDelete(leaf);
    expect(departmentApi.delete).not.toHaveBeenCalled();

    await page.onDelete(leaf);
    expect(departmentApi.delete).toHaveBeenCalledWith(3, 'dept-step-up');

    auth.issueStepUp.mockRejectedValueOnce(new HttpErrorResponse({ status: 401 }));
    await page.onDelete(leaf);
    expect(openSnackBar).toHaveBeenCalledWith(
      '身份再认证失败',
      '关闭',
      expect.objectContaining({ duration: 5000 }),
    );
  });
});
