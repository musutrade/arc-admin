import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { Role } from '../../core/models';
import { RoleEditorDialog } from './role-editor.dialog';

describe('RoleEditorDialog', () => {
  let fixture: ComponentFixture<RoleEditorDialog>;
  let dialog: RoleEditorDialog;
  let dialogRef: { close: ReturnType<typeof vi.fn> };

  async function createDialog(role: Role | null = null): Promise<void> {
    dialogRef = { close: vi.fn() };
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [RoleEditorDialog],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MAT_DIALOG_DATA, useValue: role },
        { provide: MatDialogRef, useValue: dialogRef },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(RoleEditorDialog);
    dialog = fixture.componentInstance;
    await fixture.whenStable();
  }

  it('shows a friendly label and preview for the default icon inside DialogShell', async () => {
    await createDialog();

    expect(fixture.nativeElement.querySelector('app-dialog-shell')).not.toBeNull();
    const iconLabel = fixture.nativeElement.querySelector('#role-icon-label') as HTMLElement;
    expect(iconLabel.getAttribute('for')).toBeNull();
    expect(iconLabel.textContent?.trim()).toBe('角色图标');
    const iconSelect = fixture.nativeElement.querySelector('#role-icon') as HTMLElement;
    expect(iconSelect.getAttribute('aria-labelledby')).toBe('role-icon-label');
    expect(iconSelect.getAttribute('aria-label')).toBe('角色图标');

    const selection = fixture.nativeElement.querySelector('.icon-select-value');
    expect(selection.textContent).toContain('badge');
    expect(selection.textContent).toContain('角色徽章');
  });

  it('preserves an existing icon outside the curated choices', async () => {
    await createDialog({ icon: 'custom_icon' } as Role);

    expect(dialog.roleModel().icon).toBe('custom_icon');
    expect(dialog.iconLabel('custom_icon')).toBe('当前图标');
  });

  it('keeps the built-in super administrator status read-only', async () => {
    await createDialog({ code: 'super_admin', dataScope: 'all', isActive: true } as Role);

    expect(dialog.roleForm.isActive().disabled()).toBe(true);
    expect(dialog.roleForm.dataScope().disabled()).toBe(true);
    expect(dialog.roleModel().isActive).toBe('true');
    expect(dialog.roleModel().dataScope).toBe('all');
  });

  it('submits the selected icon value', async () => {
    await createDialog();
    dialog.roleModel.update((current) => ({
      ...current,
      code: 'auditor',
      name: 'Auditor',
      icon: 'fact_check',
    }));

    dialog.submit();

    expect(dialogRef.close).toHaveBeenCalledWith(
      expect.objectContaining({ icon: 'fact_check', dataScope: 'self', isActive: true }),
    );
  });

  it('hides status field in create mode, shows it in edit mode, and renders accessible alert errors', async () => {
    await createDialog(null);
    expect(fixture.nativeElement.querySelector('form')?.noValidate).toBe(true);
    expect(fixture.nativeElement.querySelector('#role-active')).toBeNull();

    dialog.roleModel.update((current) => ({ ...current, name: '', category: '' }));
    dialog.submit();
    await fixture.whenStable();

    const nameInput = fixture.nativeElement.querySelector('#role-name') as HTMLInputElement;
    const nameError = fixture.nativeElement.querySelector('#role-name-error') as HTMLElement;
    expect(nameInput.getAttribute('aria-invalid')).toBe('true');
    expect(nameError.getAttribute('role')).toBe('alert');
    expect(nameError.textContent).toContain('请输入不超过 128 个字符的角色名称。');
    expect(fixture.nativeElement.querySelector('#role-category-error')?.getAttribute('role')).toBe(
      'alert',
    );
    expect(fixture.nativeElement.textContent).toContain('请输入角色分类。');

    await createDialog({ code: 'viewer', name: '只读', category: '通用', isActive: true } as Role);
    expect(fixture.nativeElement.querySelector('#role-active')).not.toBeNull();
  });
});
