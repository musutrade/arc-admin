import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { APP_CONFIG } from '../../core/runtime-config';
import { ThemeService } from '../../core/theme.service';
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

    const isDark = signal(false);
    await TestBed.configureTestingModule({
      imports: [LoginPage],
      providers: [
        provideZonelessChangeDetection(),
        { provide: Router, useValue: router },
        { provide: AuthService, useValue: auth },
        {
          provide: ThemeService,
          useValue: { isDark, toggle: () => isDark.update((value) => !value) },
        },
        {
          provide: APP_CONFIG,
          useValue: {
            appName: 'Arc Admin',
            appShortName: 'Arc',
            loginTitle: '每一个团队，\n协作更简单。',
            loginSubtitle: '使用团队账号登录',
            apiBaseUrl: '/api/v1',
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(LoginPage);
    page = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('keeps branding and form state when switching the login theme', async () => {
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('header p')?.textContent).toBe('Arc Admin');
    expect(root.querySelector('h1 .accent')?.textContent).toBe('协作更简单。');
    expect(root.querySelector('.login-intro p')?.textContent).toBe('使用团队账号登录');
    page.loginModel.set({ username: 'admin', password: '', remember: false });
    root.querySelector<HTMLButtonElement>('[aria-label="切换到暗色模式"]')?.click();
    await fixture.whenStable();
    expect(root.querySelector('[aria-label="切换到亮色模式"]')).not.toBeNull();
    expect(root.querySelector<HTMLInputElement>('#username')?.value).toBe('admin');
    expect(root.querySelector<HTMLInputElement>('[type="checkbox"]')?.checked).toBe(false);
  });

  it('offers the passkey action only for a supported second-factor challenge', async () => {
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('.passkey')).toBeNull();
    page.step.set('totp');
    page.challengeToken.set('challenge');
    page.methods.set(['passkey', 'totp']);
    auth.supportsPasskeys.mockReturnValue(false);
    await fixture.whenStable();
    expect(root.querySelector('.passkey')).toBeNull();
    expect(root.querySelector('button[data-variant="brand"]')?.textContent).toContain('验证');

    auth.supportsPasskeys.mockReturnValue(true);
    page.methods.set(['passkey', 'totp', 'recoveryCode']);
    await fixture.whenStable();
    auth.authenticateWithPasskey.mockResolvedValue({
      status: 'authenticated',
      methods: [],
      recoveryCodes: [],
    } satisfies LoginResponse);
    const passkey = root.querySelector<HTMLButtonElement>('form button');
    expect(passkey?.textContent).toContain('使用通行密钥继续');
    passkey?.click();
    await vi.waitFor(() => expect(auth.authenticateWithPasskey).toHaveBeenCalledWith('challenge'));
    expect(auth.verifyTotp).not.toHaveBeenCalled();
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
    expect(fixture.nativeElement.querySelector('.passkey')).toBeNull();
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
      fixture.nativeElement.querySelectorAll(
        'button[data-variant="ghost"]',
      ) as NodeListOf<HTMLButtonElement>,
    );
    expect(totpTextButtons.length).toBe(2);
    expect(totpTextButtons.every((button) => button.disabled)).toBe(true);

    page.step.set('recovery');
    page.recoveryModel.set({ code: 'AAAA' });
    page.recoveryForm.code().markAsTouched();
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('form')?.noValidate).toBe(true);
    const recoveryBackButton = fixture.nativeElement.querySelector(
      'button[data-variant="ghost"]',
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

  it('submits password login via the inline circular button and renders configured optional header/announcement/footer items', async () => {
    const inlineBtn = fixture.nativeElement.querySelector(
      'button[type="submit"]',
    ) as HTMLButtonElement;
    expect(inlineBtn).not.toBeNull();
    expect(inlineBtn.getAttribute('aria-label')).toBe('登录');
    expect(fixture.nativeElement.querySelector('.announcement-pill')).toBeNull();
    expect(fixture.nativeElement.querySelectorAll('.header-link')).toHaveLength(0);

    TestBed.resetTestingModule();
    const isDark = signal(false);
    await TestBed.configureTestingModule({
      imports: [LoginPage],
      providers: [
        provideZonelessChangeDetection(),
        { provide: Router, useValue: router },
        { provide: AuthService, useValue: auth },
        {
          provide: ThemeService,
          useValue: { isDark, toggle: () => isDark.update((value) => !value) },
        },
        {
          provide: APP_CONFIG,
          useValue: {
            appName: 'Arc Admin',
            appShortName: 'Arc',
            appSlug: 'arc-admin',
            loginAnnouncement: '系统将于周日凌晨升级',
            docsUrl: 'https://docs.example.test',
            statusUrl: 'https://status.example.test',
            contactAdminUrl: 'mailto:admin@example.test',
            systemStatusText: '所有系统运行正常',
            privacyUrl: 'https://example.test/privacy',
            termsUrl: 'https://example.test/terms',
            apiBaseUrl: '/api/v1',
            themeStorageKey: 'arc-admin-theme',
            sidebarStorageKey: 'arc-admin-sidebar-collapsed',
          },
        },
      ],
    }).compileComponents();
    const configured = TestBed.createComponent(LoginPage);
    await configured.whenStable();
    const root: HTMLElement = configured.nativeElement;
    expect(root.querySelector('.announcement-pill')?.textContent).toContain('系统将于周日凌晨升级');
    expect(root.querySelectorAll('.header-link')).toHaveLength(3);
    expect(root.querySelector('footer')?.textContent).toContain('所有系统运行正常');
    expect(root.querySelector('footer a[href="https://example.test/privacy"]')).not.toBeNull();
    expect(root.querySelector('footer a[href="https://example.test/terms"]')).not.toBeNull();
  });

  it('submits on form enter and prevents duplicate submissions while loading', async () => {
    let resolveLogin!: (value: LoginResponse) => void;
    auth.login.mockImplementationOnce(
      () => new Promise<LoginResponse>((resolve) => (resolveLogin = resolve)),
    );

    const root: HTMLElement = fixture.nativeElement;
    page.loginModel.set({ username: 'admin', password: 'password123', remember: true });
    await fixture.whenStable();

    const form = root.querySelector('form') as HTMLFormElement;
    const inlineBtn = root.querySelector('button[type="submit"]') as HTMLButtonElement;
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await fixture.whenStable();

    expect(auth.login).toHaveBeenCalledTimes(1);
    expect(page.loading()).toBe(true);
    expect(inlineBtn.disabled).toBe(true);
    expect(inlineBtn.getAttribute('aria-label')).toBe('正在登录');

    inlineBtn.click();
    expect(auth.login).toHaveBeenCalledTimes(1);

    resolveLogin({ status: 'authenticated', methods: [], recoveryCodes: [] });
    await vi.waitFor(() => expect(router.navigate).toHaveBeenCalledWith(['/']));
    expect(page.loading()).toBe(false);
  });
});
