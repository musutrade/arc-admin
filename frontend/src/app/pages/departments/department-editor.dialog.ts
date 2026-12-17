import { Component, computed, inject, signal } from '@angular/core';
import {
  FormField,
  form,
  maxLength,
  pattern,
  required,
  submit,
  validate,
} from '@angular/forms/signals';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { Department, DepartmentStatus } from '../../features/departments/models/department.model';
import { ButtonDirective, DialogShellComponent } from '../../shared/ui';

export interface DepartmentEditorData {
  readonly department: Department | null;
  readonly departments: readonly Department[];
  readonly parentId?: number;
}

export interface DepartmentEditorResult {
  readonly parentId?: number;
  readonly code: string;
  readonly name: string;
  readonly status: DepartmentStatus;
}

@Component({
  selector: 'app-department-editor-dialog',
  imports: [ButtonDirective, DialogShellComponent, FormField, MatDialogModule],
  templateUrl: './department-editor.dialog.html',
  styleUrl: '../../core/editor-dialog.scss',
})
export class DepartmentEditorDialog {
  readonly data = inject<DepartmentEditorData>(MAT_DIALOG_DATA);
  private readonly dialogRef = inject(MatDialogRef<DepartmentEditorDialog>);

  readonly parentOptions = computed(() => {
    const blocked = this.descendantIds(this.data.department?.id);
    const currentParentId = this.data.department?.parentId;
    return this.data.departments.filter(
      (department) =>
        !blocked.has(department.id) &&
        (department.status === 'active' || department.id === currentParentId),
    );
  });
  readonly canChangeParent =
    this.data.department === null ||
    this.data.departments.some((department) => department.id === this.data.department?.parentId);

  readonly departmentModel = signal({
    parentId: String(
      this.data.department?.parentId ?? this.data.parentId ?? this.defaultParentId(),
    ),
    code: this.data.department?.code ?? '',
    name: this.data.department?.name ?? '',
    status: this.data.department?.status ?? ('active' as DepartmentStatus),
  });

  readonly departmentForm = form(this.departmentModel, (path) => {
    validate(path.parentId, ({ value }) => this.validateParentId(value()));
    required(path.code);
    pattern(path.code, /^[a-z][a-z0-9_-]{1,63}$/);
    required(path.name);
    maxLength(path.name, 128);
  });

  submit(): void {
    void submit(this.departmentForm, async () => {
      const value = this.departmentModel();
      this.dialogRef.close({
        code: value.code,
        name: value.name,
        status: value.status,
        ...(this.canChangeParent ? { parentId: Number(value.parentId) } : {}),
      } satisfies DepartmentEditorResult);
    });
  }

  private validateParentId(value: string): { kind: string; message: string } | undefined {
    if (!this.canChangeParent) {
      return undefined;
    }
    const selectedId = Number(value);
    return this.parentOptions().some((department) => department.id === selectedId)
      ? undefined
      : { kind: 'min', message: '请选择有效的上级部门。' };
  }

  private defaultParentId(): number {
    const options = this.parentOptions();
    return options.find((department) => department.parentId === null)?.id ?? options[0]?.id ?? 0;
  }

  private descendantIds(departmentId: number | undefined): Set<number> {
    if (departmentId === undefined) {
      return new Set();
    }
    const blocked = new Set([departmentId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const department of this.data.departments) {
        if (
          department.parentId !== null &&
          blocked.has(department.parentId) &&
          !blocked.has(department.id)
        ) {
          blocked.add(department.id);
          changed = true;
        }
      }
    }
    return blocked;
  }
}
