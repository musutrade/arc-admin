import { Component, inject, signal } from '@angular/core';
import { FormField, form, maxLength, minLength, required, submit } from '@angular/forms/signals';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { ButtonDirective, DialogShellComponent, PasswordFieldComponent } from '../../shared/ui';

@Component({
  selector: 'app-password-dialog',
  imports: [
    ButtonDirective,
    DialogShellComponent,
    FormField,
    MatDialogModule,
    PasswordFieldComponent,
  ],
  template: `
    <form (submit)="submit(); $event.preventDefault()" novalidate>
      <app-dialog-shell
        title="重置密码"
        [subtitle]="'为 ' + username + ' 设置新密码。'"
        icon="key"
        size="compact"
      >
        <app-password-field
          controlId="new-password"
          label="新密码"
          autocomplete="new-password"
          [autoFocus]="true"
          fallbackError="密码长度需在 12-128 个字符之间。"
          [formField]="passwordForm.password"
        />

        <ng-container dialogFooter>
          <button type="button" appButton variant="glass" mat-dialog-close>取消</button>
          <button type="submit" appButton variant="brand">重置密码</button>
        </ng-container>
      </app-dialog-shell>
    </form>
  `,
})
export class PasswordDialog {
  readonly username = inject<string>(MAT_DIALOG_DATA);
  private readonly dialogRef = inject(MatDialogRef<PasswordDialog>);
  readonly passwordModel = signal({ password: '' });
  readonly passwordForm = form(this.passwordModel, (path) => {
    required(path.password, { message: '密码长度需在 12-128 个字符之间。' });
    minLength(path.password, 12, { message: '密码长度需在 12-128 个字符之间。' });
    maxLength(path.password, 128, { message: '密码长度需在 12-128 个字符之间。' });
  });

  submit(): void {
    void submit(this.passwordForm, async () => {
      this.dialogRef.close(this.passwordModel().password);
    });
  }
}
