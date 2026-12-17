import { Component, inject, signal } from '@angular/core';
import {
  FormField,
  disabled,
  email,
  form,
  maxLength,
  minLength,
  pattern,
  required,
  submit,
  validate,
} from '@angular/forms/signals';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { Role, User, UserStatus } from '../../core/models';
import { Department } from '../../features/departments/models/department.model';
import {
  ButtonDirective,
  DialogShellComponent,
  PasswordFieldComponent,
  RolePicker,
} from '../../shared/ui';

export interface UserEditorData {
  user?: User;
  roles: Role[];
  departments: Department[];
  defaultDepartmentId: number | null;
  canResetPassword: boolean;
  canManageStatus: boolean;
  canManageRoles: boolean;
  canManageDepartment: boolean;
}

export interface UserEditorResult {
  username: string;
  password: string;
  displayName: string;
  email: string;
  status: UserStatus;
  roleIds: string[];
  departmentId: number;
}

@Component({
  selector: 'app-user-editor-dialog',
  imports: [
    ButtonDirective,
    DialogShellComponent,
    FormField,
    MatDialogModule,
    PasswordFieldComponent,
    RolePicker,
  ],
  templateUrl: './user-editor.dialog.html',
  styleUrl: '../../core/editor-dialog.scss',
  styles: `
    .editor-sheet {
      height: 100%;
      .form-grid {
        grid-template-columns: minmax(0, 1fr);
      }
      .ui-btn {
        flex: 1;
      }
    }
    app-role-picker {
      grid-column: 1 / -1;
    }
  `,
})
export class UserEditorDialog {
  readonly data = inject<UserEditorData>(MAT_DIALOG_DATA);
  private readonly dialogRef = inject(MatDialogRef<UserEditorDialog>);

  readonly userModel = signal({
    username: this.data.user?.username ?? '',
    password: '',
    displayName: this.data.user?.name ?? '',
    email: this.data.user?.email ?? '',
    departmentId: String(this.defaultDepartmentId()),
    status: this.data.user?.status ?? ('active' as UserStatus),
    roleIds: this.data.roles
      .filter((role) => role.isActive && this.data.user?.roles.includes(role.name))
      .map((role) => role.id),
  });

  readonly userForm = form(this.userModel, (path) => {
    if (this.data.user) {
      disabled(path.username);
    }
    required(path.username);
    minLength(path.username, 3);
    maxLength(path.username, 64);
    pattern(path.username, /^[A-Za-z0-9_-]{3,64}$/);

    if (!this.data.user) {
      required(path.password, { message: '密码长度需在 12-128 个字符之间。' });
    }
    validate(path.password, ({ value }) => {
      const password = value();
      if (!password) {
        return undefined;
      }
      return password.length >= 12 && password.length <= 128
        ? undefined
        : { kind: 'length', message: '密码长度需在 12-128 个字符之间。' };
    });

    required(path.displayName);
    maxLength(path.displayName, 128);
    email(path.email);
    required(path.status);
  });

  private readonly initialValue = this.userModel();

  canDismiss(result?: unknown): boolean {
    if (result) return true;
    return (
      this.userModel() === this.initialValue || window.confirm('有尚未保存的更改，确认放弃吗？')
    );
  }

  updateRoles(roleIds: string[]): void {
    this.userModel.update((current) => ({ ...current, roleIds }));
  }

  submit(): void {
    void submit(this.userForm, async () => {
      const value = this.userModel();
      this.dialogRef.close({
        username: value.username,
        password: value.password,
        displayName: value.displayName,
        email: value.email,
        status: value.status,
        roleIds: value.roleIds,
        departmentId: Number(value.departmentId),
      } satisfies UserEditorResult);
    });
  }

  private defaultDepartmentId(): number {
    return (
      this.data.user?.departmentId ??
      this.data.defaultDepartmentId ??
      this.data.departments.find((department) => department.status === 'active')?.id ??
      0
    );
  }
}
