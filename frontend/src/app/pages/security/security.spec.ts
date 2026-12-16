import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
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

  beforeEach(async () => {
    getMfaStatus = vi
      .fn<() => Promise<MfaStatusResponse>>()
      .mockRejectedValueOnce(new Error('temporary failure'))
      .mockResolvedValueOnce(STATUS);
    registerPasskey = vi.fn(async () => STATUS);

    await TestBed.configureTestingModule({
      imports: [SecurityPage],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: AuthService,
          useValue: {
            getMfaStatus,
            registerPasskey,
            supportsPasskeys: () => true,
          },
        },
        { provide: MatDialog, useValue: { open: vi.fn() } },
        { provide: Router, useValue: { navigate: vi.fn() } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(SecurityPage);
    page = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('clears a load error after a successful retry', async () => {
    expect(page.status()).toBeNull();
    expect(page.error()).toBeTruthy();

    page.retry();
    await fixture.whenStable();

    expect(getMfaStatus).toHaveBeenCalledTimes(2);
    expect(page.status()).toEqual(STATUS);
    expect(page.error()).toBeNull();
  });

  it('resets touched state after registering a passkey and renders novalidate forms and revoke controls', async () => {
    page.retry();
    await fixture.whenStable();

    const forms = Array.from(
      fixture.nativeElement.querySelectorAll('form') as NodeListOf<HTMLFormElement>,
    );
    expect(forms).toHaveLength(2);
    expect(forms.every((form) => form.noValidate)).toBe(true);

    const revokeButton = fixture.nativeElement.querySelector(
      '.passkey-item .icon-btn.danger',
    ) as HTMLButtonElement;
    expect(revokeButton.title).toBe('撤销通行密钥');
    expect(revokeButton.disabled).toBe(false);

    page.submitting.set(true);
    await fixture.whenStable();
    expect(revokeButton.disabled).toBe(true);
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
  });
});
