import { Component, inject, signal } from '@angular/core';
import { FormField, form, maxLength, minLength, required, submit } from '@angular/forms/signals';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';

@Component({
  selector: 'app-password-dialog',
  imports: [FormField, MatDialogModule, MatIconModule],
  template: `
    <form
      class="editor-dialog compact-dialog"
      (submit)="submit(); $event.preventDefault()"
      novalidate
    >
      <div class="dialog-title-row">
        <mat-icon>lock_reset</mat-icon>
        <h2>重置密码</h2>
      </div>
      <p class="dialog-message">为 {{ username }} 设置新密码。</p>
      <div class="form-field">
        <label for="new-password">新密码</label>
        <input
          id="new-password"
          type="password"
          [formField]="passwordForm.password"
          autocomplete="new-password"
        />
        @if (passwordForm.password().touched() && passwordForm.password().invalid()) {
          <small>密码长度需在 12-128 个字符之间。</small>
        }
      </div>
      <div class="dialog-actions">
        <button type="button" class="btn-outline" mat-dialog-close>取消</button>
        <button type="submit" class="btn-primary">重置密码</button>
      </div>
    </form>
  `,
  styleUrl: '../../core/editor-dialog.scss',
})
export class PasswordDialog {
  readonly username = inject<string>(MAT_DIALOG_DATA);
  private readonly dialogRef = inject(MatDialogRef<PasswordDialog>);
  readonly passwordModel = signal({ password: '' });
  readonly passwordForm = form(this.passwordModel, (path) => {
    required(path.password);
    minLength(path.password, 12);
    maxLength(path.password, 128);
  });

  submit(): void {
    void submit(this.passwordForm, async () => {
      this.dialogRef.close(this.passwordModel().password);
    });
  }
}
