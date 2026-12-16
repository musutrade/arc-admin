import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MfaStatusResponse } from '../generated/api/models/mfa-status-response';
import { AuthService } from './auth.service';
import { StepUpDialog } from './step-up.dialog';

describe('StepUpDialog', () => {
  let fixture: ComponentFixture<StepUpDialog>;
  let dialog: StepUpDialog;
  let close: ReturnType<typeof vi.fn>;
  let mfaStatusState: ReturnType<typeof signal<MfaStatusResponse | null>>;
  let ensureMfaStatus: ReturnType<typeof vi.fn>;

  async function setup(statusImpl: () => Promise<MfaStatusResponse>): Promise<void> {
    close = vi.fn();
    mfaStatusState = signal<MfaStatusResponse | null>(null);
    ensureMfaStatus = vi.fn(async () => {
      const status = await statusImpl();
      mfaStatusState.set(status);
      return status;
    });

    await TestBed.configureTestingModule({
      imports: [StepUpDialog],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: MAT_DIALOG_DATA,
          useValue: { title: '敏感操作需要再认证', message: '请验证当前管理员身份。' },
        },
        { provide: MatDialogRef, useValue: { close } },
        {
          provide: AuthService,
          useValue: {
            mfaStatus: mfaStatusState.asReadonly(),
            ensureMfaStatus,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(StepUpDialog);
    dialog = fixture.componentInstance;
    await fixture.whenStable();
  }

  it('submits credentials when MFA is not required and updates submit button copy while submitting', async () => {
    await setup(async () => ({
      required: false,
      totpEnabled: false,
      recoveryCodesRemaining: 0,
      passkeys: [],
    }));

    expect(dialog.mfaLoading()).toBe(false);
    expect(dialog.requiresTotp()).toBe(false);
    expect(dialog.requiresEnrollment()).toBe(false);
    expect(fixture.nativeElement.querySelector('app-dialog-shell')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('app-password-field')).not.toBeNull();

    const submitButton = fixture.nativeElement.querySelector(
      'button[type="submit"]',
    ) as HTMLButtonElement;
    expect(submitButton.textContent?.trim()).toBe('继续');

    dialog.stepUpModel.set({ currentPassword: 'secret-password', totpCode: '' });
    dialog.confirm();
    await fixture.whenStable();

    expect(submitButton.textContent?.trim()).toBe('正在验证');
    expect(close).toHaveBeenCalledWith({
      currentPassword: 'secret-password',
      totpCode: '',
    });
  });

  it('requires a valid TOTP code when TOTP is enabled', async () => {
    await setup(async () => ({
      required: true,
      totpEnabled: true,
      recoveryCodesRemaining: 5,
      passkeys: [],
    }));

    expect(dialog.requiresTotp()).toBe(true);
    expect(dialog.requiresEnrollment()).toBe(false);

    dialog.stepUpModel.set({ currentPassword: 'secret-password', totpCode: '123456' });
    dialog.confirm();
    await fixture.whenStable();

    expect(close).toHaveBeenCalledWith({
      currentPassword: 'secret-password',
      totpCode: '123456',
    });
  });

  it('shows warning alert banner and blocks confirmation when MFA enrollment is required', async () => {
    await setup(async () => ({
      required: true,
      totpEnabled: false,
      recoveryCodesRemaining: 0,
      passkeys: [],
    }));

    expect(dialog.requiresEnrollment()).toBe(true);
    expect(fixture.nativeElement.querySelector('app-alert-banner .tone-warning')).not.toBeNull();

    dialog.stepUpModel.set({ currentPassword: 'secret-password', totpCode: '' });
    dialog.confirm();
    await fixture.whenStable();

    expect(close).not.toHaveBeenCalled();
  });

  it('shows an error alert banner and blocks confirmation when MFA status fails to load', async () => {
    await setup(async () => {
      throw new HttpErrorResponse({
        status: 500,
        error: { error: { message: '安全状态读取异常' } },
      });
    });

    expect(dialog.mfaLoading()).toBe(false);
    expect(dialog.mfaError()).toBe('安全状态读取异常');
    expect(
      fixture.nativeElement.querySelector('app-alert-banner .tone-error')?.textContent,
    ).toContain('安全状态读取异常');

    dialog.stepUpModel.set({ currentPassword: 'secret-password', totpCode: '' });
    dialog.confirm();
    await fixture.whenStable();

    expect(close).not.toHaveBeenCalled();
  });
});
