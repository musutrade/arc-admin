import { Component, computed, inject, signal } from '@angular/core';
import { FormField, form, required, submit, validate } from '@angular/forms/signals';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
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

export interface StepUpDialogData {
  title: string;
  message: string;
}

export interface StepUpCredentials {
  currentPassword: string;
  totpCode: string;
}

@Component({
  selector: 'app-step-up-dialog',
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
    <form (submit)="confirm(); $event.preventDefault()" novalidate>
      <app-dialog-shell
        [title]="data.title"
        [subtitle]="data.message"
        icon="verified_user"
        size="compact"
        [busy]="submitting()"
      >
        <div class="step-up-fields">
          <app-password-field
            controlId="step-up-current-password"
            label="当前密码"
            autocomplete="current-password"
            [autoFocus]="true"
            [formField]="stepUpForm.currentPassword"
          />

          @if (mfaLoading()) {
            <app-alert-banner tone="loading" message="正在读取账户安全状态" />
          } @else if (mfaError()) {
            <app-alert-banner tone="error" [message]="mfaError()" />
          } @else if (requiresEnrollment()) {
            <app-alert-banner
              tone="warning"
              message="当前账户必须先在“账号安全”中启用身份验证器，才能继续此操作。"
            />
          } @else if (requiresTotp()) {
            <app-authenticator-code-field
              controlId="step-up-totp"
              [formField]="stepUpForm.totpCode"
            />
          }
        </div>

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
            <span>{{ submitting() ? '正在验证' : '继续' }}</span>
          </button>
        </ng-container>
      </app-dialog-shell>
    </form>
  `,
  styleUrl: './step-up.dialog.scss',
})
export class StepUpDialog {
  readonly data = inject<StepUpDialogData>(MAT_DIALOG_DATA);
  private readonly dialogRef = inject(MatDialogRef<StepUpDialog>);
  private readonly auth = inject(AuthService);
  readonly submitting = signal(false);
  readonly mfaLoading = signal(true);
  readonly mfaError = signal('');
  readonly mfaStatus = this.auth.mfaStatus;
  readonly requiresTotp = computed(() => this.mfaStatus()?.totpEnabled === true);
  readonly requiresEnrollment = computed(
    () => this.mfaStatus()?.required === true && !this.requiresTotp(),
  );
  readonly stepUpModel = signal({ currentPassword: '', totpCode: '' });
  readonly stepUpForm = form(this.stepUpModel, (path) => {
    required(path.currentPassword, { message: '请输入当前密码' });
    validate(path.totpCode, ({ value }) => authenticatorCodeError(value(), this.requiresTotp()));
  });
  readonly confirmBlocked = computed(
    () =>
      this.submitting() ||
      this.mfaLoading() ||
      Boolean(this.mfaError()) ||
      this.requiresEnrollment(),
  );
  readonly submitDisabled = computed(() => this.stepUpForm().invalid() || this.confirmBlocked());

  constructor() {
    void this.loadMfaStatus();
  }

  confirm(): void {
    if (this.confirmBlocked()) {
      return;
    }
    submit(this.stepUpForm, async () => {
      this.submitting.set(true);
      this.dialogRef.close(this.stepUpModel());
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
