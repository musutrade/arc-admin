import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { APP_CONFIG } from '../../core/runtime-config';
import { LoginResponse } from '../../generated/api/models/login-response';
import { LoginPage } from './login';

describe('LoginPage', () => {
  let fixture: ComponentFixture<LoginPage>;
  let page: LoginPage;
  let router: { navigate: ReturnType<typeof vi.fn> };
  let auth: {
    login: ReturnType<typeof vi.fn>;
    verifyTotp: ReturnType<typeof vi.fn>;
    verifyRecoveryCode: ReturnType<typeof vi.fn>;
    authenticateWithPasskey: ReturnType<typeof vi.fn>;
    supportsPasskeys: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    router = { navigate: vi.fn(async () => true) };
    auth = {
      login: vi.fn(),
      verifyTotp: vi.fn(),
      verifyRecoveryCode: vi.fn(),
      authenticateWithPasskey: vi.fn(),
      supportsPasskeys: vi.fn(() => true),
    };

    await TestBed.configureTestingModule({
      imports: [LoginPage],
      providers: [
        provideZonelessChangeDetection(),
        { provide: Router, useValue: router },
        { provide: AuthService, useValue: auth },
        {
          provide: APP_CONFIG,
          useValue: { appName: 'Arc Admin', appShortName: 'Arc', apiBaseUrl: '/api/v1' },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(LoginPage);
    page = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('navigates to root when password login authenticates immediately', async () => {
    auth.login.mockResolvedValue({
      status: 'authenticated',
      methods: [],
      recoveryCodes: [],
    } satisfies LoginResponse);

    page.loginModel.set({ username: 'admin', password: 'password123', remember: true });
    page.onPasswordSubmit();
    await vi.waitFor(() => expect(router.navigate).toHaveBeenCalledWith(['/']));

    expect(page.loading()).toBe(false);
    expect(page.error()).toBeNull();
  });

  it('transitions to TOTP step when MFA is required and exposes enrollment secret inside .secret-value code', async () => {
    auth.login.mockResolvedValue({
      status: 'mfaEnrollmentRequired',
      challengeToken: 'chal-1',
      methods: ['totp', 'passkey', 'recoveryCode'],
      totpSecret: 'SECRETKEY',
      totpQrCode: 'base64qr',
      recoveryCodes: [],
    } satisfies LoginResponse);

    page.loginModel.set({ username: 'admin', password: 'password123', remember: false });
    page.onPasswordSubmit();
    await vi.waitFor(() => expect(page.step()).toBe('totp'));
    await fixture.whenStable();

    expect(page.challengeToken()).toBe('chal-1');
    expect(page.methods()).toEqual(['totp', 'passkey', 'recoveryCode']);
    expect(page.enrollmentSecret()).toBe('SECRETKEY');
    expect(page.enrollmentQrCode()).toBe('base64qr');
    expect(fixture.nativeElement.querySelector('.secret-value code')?.textContent?.trim()).toBe(
      'SECRETKEY',
    );
    expect(fixture.nativeElement.querySelector('.totp-qr-frame .totp-qr')).not.toBeNull();
  });

  it('defaults missing optional MFA challenge fields to empty strings', async () => {
    auth.login.mockResolvedValue({
      status: 'mfaRequired',
      methods: ['totp'],
      recoveryCodes: [],
    } satisfies LoginResponse);

    page.loginModel.set({ username: 'admin', password: 'password123', remember: true });
    page.onPasswordSubmit();
    await vi.waitFor(() => expect(page.step()).toBe('totp'));

    expect(page.challengeToken()).toBe('');
    expect(page.enrollmentSecret()).toBe('');
    expect(page.enrollmentQrCode()).toBe('');
  });

  it('shows shared recovery codes panel when authentication returns newly issued codes', async () => {
    page.challengeToken.set('chal-2');
    auth.verifyTotp.mockResolvedValue({
      status: 'authenticated',
      methods: [],
      recoveryCodes: ['CODE-1', 'CODE-2'],
    } satisfies LoginResponse);

    page.totpModel.set({ code: '123456' });
    page.onTotpSubmit();
    await vi.waitFor(() => expect(page.step()).toBe('recoveryCodes'));
    await fixture.whenStable();

    expect(page.recoveryCodes()).toEqual(['CODE-1', 'CODE-2']);
    expect(fixture.nativeElement.querySelector('app-recovery-codes-panel')).not.toBeNull();
    await page.enterApplication();
    expect(router.navigate).toHaveBeenCalledWith(['/']);
  });

  it('verifies recovery code and passkey challenges', async () => {
    page.challengeToken.set('chal-3');
    auth.verifyRecoveryCode.mockResolvedValue({
      status: 'authenticated',
      methods: [],
      recoveryCodes: [],
    } satisfies LoginResponse);

    page.chooseRecovery();
    expect(page.step()).toBe('recovery');
    page.recoveryModel.set({ code: 'AAAA-BBBB' });
    page.onRecoverySubmit();
    await vi.waitFor(() =>
      expect(auth.verifyRecoveryCode).toHaveBeenCalledWith('chal-3', 'AAAA-BBBB'),
    );

    auth.authenticateWithPasskey.mockResolvedValue({
      status: 'authenticated',
      methods: [],
      recoveryCodes: [],
    } satisfies LoginResponse);
    page.chooseTotp();
    expect(page.step()).toBe('totp');
    await page.usePasskey();
    expect(auth.authenticateWithPasskey).toHaveBeenCalledWith('chal-3');
  });

  it('displays unauthorized and server error messages inside AlertBanner', async () => {
    auth.login.mockRejectedValueOnce(new HttpErrorResponse({ status: 401 }));
    page.loginModel.set({ username: 'admin', password: 'wrong', remember: true });
    page.onPasswordSubmit();
    await vi.waitFor(() => expect(page.error()).toBe('用户名、密码或账号状态无效'));
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector('app-alert-banner [role="alert"]')?.textContent,
    ).toContain('用户名、密码或账号状态无效');

    auth.login.mockRejectedValueOnce(
      new HttpErrorResponse({
        status: 500,
        error: { error: { message: '登录服务故障' } },
      }),
    );
    page.onPasswordSubmit();
    await vi.waitFor(() => expect(page.error()).toBe('登录服务故障'));
  });

  it('toggles password visibility via PasswordField, resets MFA forms on restart, and disables secondary actions while loading', async () => {
    expect(fixture.nativeElement.querySelector('form')?.noValidate).toBe(true);
    const passwordInput = fixture.nativeElement.querySelector(
      '#login-password',
    ) as HTMLInputElement;
    const toggleButton = fixture.nativeElement.querySelector(
      'app-password-field .visibility-toggle',
    ) as HTMLButtonElement;
    expect(passwordInput.type).toBe('password');
    toggleButton.click();
    await fixture.whenStable();
    expect(passwordInput.type).toBe('text');

    page.challengeToken.set('chal-x');
    page.methods.set(['totp', 'recoveryCode']);
    page.enrollmentSecret.set('');
    page.error.set('err');
    page.step.set('totp');
    page.totpModel.set({ code: '123' });
    page.totpForm.code().markAsTouched();
    page.loading.set(true);
    await fixture.whenStable();

    expect(fixture.nativeElement.querySelector('form')?.noValidate).toBe(true);
    const totpTextButtons = Array.from(
      fixture.nativeElement.querySelectorAll('.text-btn') as NodeListOf<HTMLButtonElement>,
    );
    expect(totpTextButtons.length).toBe(2);
    expect(totpTextButtons.every((button) => button.disabled)).toBe(true);

    page.step.set('recovery');
    page.recoveryModel.set({ code: 'AAAA' });
    page.recoveryForm.code().markAsTouched();
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('form')?.noValidate).toBe(true);
    const recoveryBackButton = fixture.nativeElement.querySelector(
      '.text-btn',
    ) as HTMLButtonElement;
    expect(recoveryBackButton.disabled).toBe(true);

    page.loading.set(false);
    page.restart();

    expect(page.step()).toBe('password');
    expect(page.challengeToken()).toBe('');
    expect(page.enrollmentSecret()).toBe('');
    expect(page.totpModel()).toEqual({ code: '' });
    expect(page.totpForm().touched()).toBe(false);
    expect(page.recoveryModel()).toEqual({ code: '' });
    expect(page.recoveryForm().touched()).toBe(false);
    expect(page.error()).toBeNull();
  });
});
