import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { Department } from '../../features/departments/models/department.model';
import { DepartmentEditorDialog } from './department-editor.dialog';

const departments: Department[] = [
  {
    id: 1,
    organizationId: 1,
    parentId: null,
    code: 'root',
    name: '总部',
    status: 'active',
    depth: 0,
    memberCount: 0,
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
    status: 'inactive',
    depth: 1,
    memberCount: 0,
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
    status: 'active',
    depth: 2,
    memberCount: 0,
    childCount: 0,
    createdAt: '2026-08-01T00:00:00Z',
    updatedAt: '2026-08-01T00:00:00Z',
  },
];

describe('DepartmentEditorDialog', () => {
  let fixture: ComponentFixture<DepartmentEditorDialog>;
  let close: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DepartmentEditorDialog],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: MAT_DIALOG_DATA,
          useValue: { department: departments[2], departments },
        },
        { provide: MatDialogRef, useValue: { close: vi.fn() } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(DepartmentEditorDialog);
    close = TestBed.inject(MatDialogRef).close as ReturnType<typeof vi.fn>;
    await fixture.whenStable();
  });

  it('keeps an inactive current parent while excluding the current department and descendants', () => {
    expect(fixture.nativeElement.querySelector('app-dialog-shell')).not.toBeNull();
    expect(fixture.componentInstance.parentOptions().map((department) => department.id)).toEqual([
      1, 2,
    ]);
  });

  it('submits the unchanged inactive parent so the server can preserve it', () => {
    fixture.componentInstance.submit();
    expect(close).toHaveBeenCalledWith(expect.objectContaining({ parentId: 2 }));
  });

  it('renders a neutral field-hint when parent cannot be changed and alert errors on invalid fields', async () => {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [DepartmentEditorDialog],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: MAT_DIALOG_DATA,
          useValue: { department: departments[2], departments: [departments[2]] },
        },
        { provide: MatDialogRef, useValue: { close: vi.fn() } },
      ],
    }).compileComponents();
    const readonlyFixture = TestBed.createComponent(DepartmentEditorDialog);
    await readonlyFixture.whenStable();

    const hint = readonlyFixture.nativeElement.querySelector(
      '#department-parent-hint',
    ) as HTMLElement;
    expect(hint.tagName).toBe('SPAN');
    expect(hint.classList.contains('field-hint')).toBe(true);
    expect(hint.textContent).toContain('保存时将保持现有上级部门不变。');

    readonlyFixture.componentInstance.departmentModel.update((current) => ({
      ...current,
      code: '',
      name: '',
    }));
    readonlyFixture.componentInstance.submit();
    await readonlyFixture.whenStable();

    const codeInput = readonlyFixture.nativeElement.querySelector(
      '#department-code',
    ) as HTMLInputElement;
    expect(codeInput.getAttribute('aria-invalid')).toBe('true');
    expect(
      readonlyFixture.nativeElement.querySelector('#department-code-error')?.getAttribute('role'),
    ).toBe('alert');
    expect(
      readonlyFixture.nativeElement.querySelector('#department-name-error')?.getAttribute('role'),
    ).toBe('alert');
  });

  it('defaults parentId to an active root, active option, or 0 and validates against parentOptions', async () => {
    expect(fixture.nativeElement.querySelector('form')?.noValidate).toBe(true);

    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [DepartmentEditorDialog],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MAT_DIALOG_DATA, useValue: { department: null, departments } },
        { provide: MatDialogRef, useValue: { close: vi.fn() } },
      ],
    }).compileComponents();
    const withRoot = TestBed.createComponent(DepartmentEditorDialog);
    expect(withRoot.componentInstance.departmentModel().parentId).toBe('1');
    expect(withRoot.componentInstance.departmentForm.parentId().valid()).toBe(true);

    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [DepartmentEditorDialog],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: MAT_DIALOG_DATA,
          useValue: { department: null, departments: [departments[1], departments[2]] },
        },
        { provide: MatDialogRef, useValue: { close: vi.fn() } },
      ],
    }).compileComponents();
    const withActiveChildOnly = TestBed.createComponent(DepartmentEditorDialog);
    expect(withActiveChildOnly.componentInstance.departmentModel().parentId).toBe('3');
    expect(withActiveChildOnly.componentInstance.departmentForm.parentId().valid()).toBe(true);

    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [DepartmentEditorDialog],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MAT_DIALOG_DATA, useValue: { department: null, departments: [departments[1]] } },
        { provide: MatDialogRef, useValue: { close: vi.fn() } },
      ],
    }).compileComponents();
    const inactiveOnly = TestBed.createComponent(DepartmentEditorDialog);
    expect(inactiveOnly.componentInstance.departmentModel().parentId).toBe('0');
    expect(inactiveOnly.componentInstance.departmentForm.parentId().invalid()).toBe(true);

    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [DepartmentEditorDialog],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MAT_DIALOG_DATA, useValue: { department: null, departments: [] } },
        { provide: MatDialogRef, useValue: { close: vi.fn() } },
      ],
    }).compileComponents();
    const empty = TestBed.createComponent(DepartmentEditorDialog);
    expect(empty.componentInstance.departmentModel().parentId).toBe('0');
    expect(empty.componentInstance.departmentForm.parentId().invalid()).toBe(true);
  });
});
