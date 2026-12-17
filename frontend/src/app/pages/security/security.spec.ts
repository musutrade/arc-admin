import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { of } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { MfaStatusResponse } from '../../generated/api/models/mfa-status-response';
import { SecurityPage } from './security';

const STATUS: MfaStatusResponse = {
  passkeys: [
    {
      id: 1,
      name: '办公电脑',
      createdAt: '2026-08-01T00:00:00Z',
      lastUsedAt: null,
    },
  ],
  recoveryCodesRemaining: 10,
  required: true,
  totpEnabled: true,
};

describe('SecurityPage', () => {
  let fixture: ComponentFixture<SecurityPage>;
  let page: SecurityPage;
  let getMfaStatus: ReturnType<typeof vi.fn>;
  let registerPasskey: ReturnType<typeof vi.fn>;
  let regenerateRecoveryCodes: ReturnType<typeof vi.fn>;
  let revokePasskey: ReturnType<typeof vi.fn>;
  let dialogOpen: ReturnType<typeof vi.fn>;
  let navigate: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    getMfaStatus = vi
      .fn<() => Promise<MfaStatusResponse>>()
      .mockRejectedValueOnce(new Error('temporary failure'))
      .mockResolvedValueOnce(STATUS);
    registerPasskey = vi.fn(async () => STATUS);
    regenerateRecoveryCodes = vi.fn(async () => ({ codes: ['AAAA-1111', 'BBBB-2222'] }));
    revokePasskey = vi.fn(async () => undefined);
    dialogOpen = vi.fn(() => ({ afterClosed: () => of(undefined) }));
    navigate = vi.fn(async () => true);

    await TestBed.configureTestingModule({
      imports: [SecurityPage],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: AuthService,
          useValue: {
            getMfaStatus,
            registerPasskey,
            regenerateRecoveryCodes,
            revokePasskey,
            supportsPasskeys: () => true,
          },
        },
        { provide: MatDialog, useValue: { open: dialogOpen } },
        { provide: Router, useValue: { navigate } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(SecurityPage);
    page = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('shows EmptyState on load error and clears error after a successful retry', async () => {
    expect(page.status()).toBeNull();
    expect(page.error()).toBeTruthy();
    expect(fixture.nativeElement.querySelector('app-page-header')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('app-empty-state')).not.toBeNull();

    page.retry();
    await fixture.whenStable();

    expect(getMfaStatus).toHaveBeenCalledTimes(2);
    expect(page.status()).toEqual(STATUS);
    expect(page.error()).toBeNull();
    expect(fixture.nativeElement.querySelector('app-status-badge')).not.toBeNull();
  });

  it('resets touched state after registering a passkey and renders shared UI controls', async () => {
    page.retry();
    await fixture.whenStable();

    const forms = Array.from(
      fixture.nativeElement.querySelectorAll('form') as NodeListOf<HTMLFormElement>,
    );
    expect(forms).toHaveLength(2);
    expect(forms.every((form) => form.noValidate)).toBe(true);
    expect(fixture.nativeElement.querySelectorAll('app-password-field').length).toBe(2);

    const revokeButton = fixture.nativeElement.querySelector(
      'button[aria-label="撤销通行密钥 办公电脑"]',
    ) as HTMLButtonElement;
    expect(revokeButton.getAttribute('aria-label')).toBe('撤销通行密钥 办公电脑');
    expect(revokeButton.disabled).toBe(false);

    page.submitting.set(true);
    await fixture.whenStable();
    expect(revokeButton.disabled).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('提交中...');
    page.submitting.set(false);
    await fixture.whenStable();

    page.registrationModel.set({
      name: '个人电脑',
      currentPassword: 'secure-password',
      totpCode: '123456',
    });
    page.registerPasskey();
    await vi.waitFor(() => expect(registerPasskey).toHaveBeenCalledTimes(1));
    await fixture.whenStable();

    expect(page.registrationModel()).toEqual({ name: '', currentPassword: '', totpCode: '' });
    expect(page.registrationForm().touched()).toBe(false);
    expect(page.message()).toBe('通行密钥已添加');
    expect(fixture.nativeElement.querySelector('app-alert-banner .tone-success')).not.toBeNull();
  });

  it('regenerates recovery codes into RecoveryCodesPanel and navigates back to login', async () => {
    page.retry();
    await fixture.whenStable();

    page.recoveryModel.set({ currentPassword: 'secure-password', totpCode: '123456' });
    page.regenerateRecoveryCodes();
    await vi.waitFor(() => expect(page.recoveryCodes()).toEqual(['AAAA-1111', 'BBBB-2222']));
    await fixture.whenStable();

    expect(fixture.nativeElement.querySelector('app-recovery-codes-panel')).not.toBeNull();

    await page.returnToLogin();
    expect(navigate).toHaveBeenCalledWith(['/login']);
  });

  it('revokes a passkey after step-up confirmation and formats usage dates', async () => {
    page.retry();
    await fixture.whenStable();

    const dialog = (page as unknown as { dialog: MatDialog }).dialog;
    const openSpy = vi.spyOn(dialog, 'open');
    openSpy.mockReturnValueOnce({ afterClosed: () => of(undefined) } as never);
    await page.confirmRevoke(1);
    expect(revokePasskey).not.toHaveBeenCalled();

    openSpy.mockReturnValueOnce({
      afterClosed: () => of({ currentPassword: 'secret', totpCode: '123456' }),
    } as never);
    await page.confirmRevoke(1);
    expect(revokePasskey).toHaveBeenCalledWith(1, {
      currentPassword: 'secret',
      totpCode: '123456',
    });
    expect(navigate).toHaveBeenCalledWith(['/login']);

    expect(page.formatDate(null)).toBe('尚未使用');
    expect(page.formatDate('2026-08-01T00:00:00Z')).not.toBe('尚未使用');
  });

  it('renders error AlertBanner when a mutation fails', async () => {
    page.retry();
    await fixture.whenStable();

    registerPasskey.mockRejectedValueOnce(new Error('failed'));
    page.registrationModel.set({
      name: '个人电脑',
      currentPassword: 'secure-password',
      totpCode: '123456',
    });
    page.registerPasskey();
    await vi.waitFor(() => expect(page.error()).toBe('安全设置操作失败，请重试'));
    await fixture.whenStable();

    expect(fixture.nativeElement.querySelector('app-alert-banner .tone-error')).not.toBeNull();
  });
});
