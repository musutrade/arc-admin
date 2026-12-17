import { Component, computed, inject, signal } from '@angular/core';
import {
  FormField,
  form,
  maxLength,
  minLength,
  required,
  submit,
  validate,
} from '@angular/forms/signals';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import {
  AlertBannerComponent,
  AuthenticatorCodeField,
  ButtonDirective,
  DialogShellComponent,
  PasswordFieldComponent,
} from '../shared/ui';
import { apiErrorMessage } from './api-error';
import { AuthService } from './auth.service';
import { authenticatorCodeError } from './authenticator-code';

@Component({
  selector: 'app-change-password-dialog',
  imports: [
    AlertBannerComponent,
    AuthenticatorCodeField,
    ButtonDirective,
    DialogShellComponent,
    FormField,
    MatDialogModule,
    MatProgressSpinnerModule,
    PasswordFieldComponent,
  ],
  template: `
    <form (submit)="submitPassword(); $event.preventDefault()" novalidate>
      <app-dialog-shell
        title="修改密码"
        subtitle="修改当前账户的登录密码。"
        icon="password"
        size="compact"
        [busy]="submitting()"
      >
        <div class="password-fields">
          <app-password-field
            controlId="current-password"
            label="当前密码"
            autocomplete="current-password"
            [autoFocus]="true"
            [formField]="passwordForm.currentPassword"
          />

          <app-password-field
            controlId="new-password"
            label="新密码"
            autocomplete="new-password"
            [formField]="passwordForm.newPassword"
          />

          <app-password-field
            controlId="confirm-password"
            label="确认新密码"
            autocomplete="new-password"
            [formField]="passwordForm.confirmPassword"
          />

          @if (mfaLoading()) {
            <app-alert-banner tone="loading" message="正在读取账户安全状态" />
          } @else if (mfaError()) {
            <app-alert-banner tone="error" [message]="mfaError()" />
          } @else if (requiresEnrollment()) {
            <app-alert-banner
              tone="warning"
              message="当前账户必须先在“账号安全”中启用身份验证器，才能修改密码。"
            />
          } @else if (requiresTotp()) {
            <app-authenticator-code-field
              controlId="totp-code"
              [formField]="passwordForm.totpCode"
            />
          }
        </div>

        @if (errorMessage()) {
          <app-alert-banner class="submit-error" tone="error" [message]="errorMessage()" />
        }

        <ng-container dialogFooter>
          <button
            type="button"
            appButton
            variant="glass"
            mat-dialog-close
            [disabled]="submitting()"
          >
            取消
          </button>
          <button
            type="submit"
            appButton
            variant="brand"
            [loading]="submitting()"
            [disabled]="submitDisabled()"
          >
            @if (submitting()) {
              <mat-progress-spinner diameter="18" mode="indeterminate" aria-hidden="true" />
            }
            <span>{{ submitting() ? '正在保存' : '保存修改' }}</span>
          </button>
        </ng-container>
      </app-dialog-shell>
    </form>
  `,
  styleUrl: './change-password.dialog.scss',
})
export class ChangePasswordDialog {
  private readonly auth = inject(AuthService);
  private readonly dialogRef = inject(MatDialogRef<ChangePasswordDialog>);

  readonly submitting = signal(false);
  readonly errorMessage = signal('');
  readonly mfaLoading = signal(true);
  readonly mfaError = signal('');
  readonly mfaStatus = this.auth.mfaStatus;
  readonly requiresTotp = computed(() => this.mfaStatus()?.totpEnabled === true);
  readonly requiresEnrollment = computed(
    () => this.mfaStatus()?.required === true && !this.requiresTotp(),
  );
  readonly passwordModel = signal({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
    totpCode: '',
  });
  readonly passwordForm = form(this.passwordModel, (path) => {
    required(path.currentPassword, { message: '请输入当前密码' });
    required(path.newPassword, { message: '请输入新密码' });
    minLength(path.newPassword, 12, { message: '新密码至少需要 12 个字符' });
    maxLength(path.newPassword, 128, { message: '新密码不能超过 128 个字符' });
    validate(path.newPassword, ({ value, valueOf }) =>
      value().length > 0 && value() === valueOf(path.currentPassword)
        ? { kind: 'samePassword', message: '新密码不能与当前密码相同' }
        : undefined,
    );
    required(path.confirmPassword, { message: '请再次输入新密码' });
    validate(path.totpCode, ({ value }) => authenticatorCodeError(value(), this.requiresTotp()));
    validate(path.confirmPassword, ({ value, valueOf }) =>
      value().length > 0 && value() !== valueOf(path.newPassword)
        ? { kind: 'passwordMismatch', message: '两次输入的新密码不一致' }
        : undefined,
    );
  });
  readonly submitBlocked = computed(
    () =>
      this.submitting() ||
      this.mfaLoading() ||
      Boolean(this.mfaError()) ||
      this.requiresEnrollment(),
  );
  readonly submitDisabled = computed(() => this.passwordForm().invalid() || this.submitBlocked());

  constructor() {
    void this.loadMfaStatus();
  }

  submitPassword(): void {
    if (this.submitBlocked()) {
      return;
    }
    submit(this.passwordForm, async () => {
      this.submitting.set(true);
      this.errorMessage.set('');
      try {
        const { currentPassword, newPassword, totpCode } = this.passwordModel();
        const stepUp = await this.auth.issueStepUp(
          'auth.password.change',
          currentPassword,
          this.requiresTotp() ? totpCode : undefined,
        );
        await this.auth.changePassword({ currentPassword, newPassword }, stepUp.token);
        this.dialogRef.close(true);
      } catch (error) {
        this.errorMessage.set(apiErrorMessage(error, '密码修改失败，请稍后重试'));
        this.passwordModel.update((model) => ({ ...model, totpCode: '' }));
      } finally {
        this.submitting.set(false);
      }
    });
  }

  private async loadMfaStatus(): Promise<void> {
    try {
      await this.auth.ensureMfaStatus();
    } catch (error) {
      this.mfaError.set(apiErrorMessage(error, '账户安全状态读取失败'));
    } finally {
      this.mfaLoading.set(false);
    }
  }
}
