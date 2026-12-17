import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_BASE_URL } from './runtime-config';
import { LoginResponse } from '../generated/api/models/login-response';
import { UserResponse as ApiUser } from '../generated/api/models/user-response';
import { AuthService } from './auth.service';

const user: ApiUser = {
  id: 1,
  username: 'admin',
  displayName: 'Administrator',
  email: 'admin@example.test',
  departmentId: 1,
  status: 'active',
  roles: ['Super Admin'],
  mfaEnabled: false,
  mfaMethods: [],
  lastLoginAt: null,
  createdAt: '2026-08-01T00:00:00Z',
};

const loginResponse: LoginResponse = {
  status: 'authenticated',
  expiresAt: '2026-08-01T08:00:00Z',
  user,
  methods: [],
  recoveryCodes: [],
};

describe('AuthService', () => {
  let service: AuthService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: '/api/v1' },
      ],
    });
    service = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('creates a server session and loads permissions after login', async () => {
    const result = service.login('admin', 'secure-password', true);
    const loginRequest = http.expectOne('/api/v1/auth/login');
    expect(loginRequest.request.body).toEqual({
      username: 'admin',
      password: 'secure-password',
      remember: true,
    });
    loginRequest.flush(loginResponse);
    let permissionRequest: ReturnType<HttpTestingController['expectOne']> | undefined;
    await vi.waitFor(() => {
      const requests = http.match('/api/v1/auth/me/permissions');
      expect(requests).toHaveLength(1);
      permissionRequest = requests[0];
    });
    permissionRequest?.flush({ codes: ['user:directory:read'] });
    await result;

    expect(service.currentUser()).toEqual(user);
    expect(service.hasPermission('user:directory:read')).toBe(true);
  });

  it('does not create in-memory session state before MFA succeeds', async () => {
    const result = service.login('admin', 'secure-password', false);
    http.expectOne('/api/v1/auth/login').flush({
      status: 'mfaRequired',
      challengeToken: 'challenge-token',
      methods: ['totp', 'recoveryCode'],
      recoveryCodes: [],
    } satisfies LoginResponse);

    await expect(result).resolves.toMatchObject({ status: 'mfaRequired' });
    http.expectNone('/api/v1/auth/me/permissions');
    expect(service.currentUser()).toBeNull();
  });

  it('revokes a partial server session when permission loading fails', async () => {
    const result = service.login('admin', 'secure-password', false);
    http.expectOne('/api/v1/auth/login').flush(loginResponse);
    let permissionRequest: ReturnType<HttpTestingController['expectOne']> | undefined;
    await vi.waitFor(() => {
      const requests = http.match('/api/v1/auth/me/permissions');
      expect(requests).toHaveLength(1);
      permissionRequest = requests[0];
    });
    permissionRequest?.flush({ message: 'failed' }, { status: 500, statusText: 'Server Error' });
    let logoutRequest: ReturnType<HttpTestingController['expectOne']> | undefined;
    await vi.waitFor(() => {
      const requests = http.match('/api/v1/auth/logout');
      expect(requests).toHaveLength(1);
      logoutRequest = requests[0];
    });
    logoutRequest?.flush(null, { status: 204, statusText: 'No Content' });

    await expect(result).rejects.toBeTruthy();
    expect(service.currentUser()).toBeNull();
    expect(service.permissions().size).toBe(0);
  });

  it('checks an existing HttpOnly Cookie session on application startup', async () => {
    const result = service.ensureSession();
    http.expectOne('/api/v1/auth/me').flush(user);
    http.expectOne('/api/v1/auth/me/permissions').flush({ codes: ['dashboard:analytics:read'] });

    await expect(result).resolves.toBe(true);
    expect(service.currentUser()).toEqual(user);
  });

  it('coalesces concurrent permission refreshes', async () => {
    const first = service.refreshPermissions();
    const second = service.refreshPermissions();
    const requests = http.match('/api/v1/auth/me/permissions');

    expect(requests).toHaveLength(1);
    requests[0].flush({ codes: ['user:directory:read'] });
    await Promise.all([first, second]);
    expect(service.hasPermission('user:directory:read')).toBe(true);
  });

  it('changes the password and clears in-memory session state', async () => {
    const request = {
      currentPassword: 'current-password',
      newPassword: 'updated-password',
    };
    const result = service.changePassword(request, 'step-up-token');
    const apiRequest = http.expectOne('/api/v1/auth/me/password');

    expect(apiRequest.request.method).toBe('PUT');
    expect(apiRequest.request.body).toEqual(request);
    expect(apiRequest.request.headers.get('X-Step-Up-Token')).toBe('step-up-token');
    apiRequest.flush(null, { status: 204, statusText: 'No Content' });
    await result;
    expect(service.currentUser()).toBeNull();
  });

  it('issues a scoped step-up token with the current credentials', async () => {
    const result = service.issueStepUp('users.delete', 'current-password', '123456');
    const request = http.expectOne('/api/v1/auth/me/step-up');

    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      scope: 'users.delete',
      currentPassword: 'current-password',
      totpCode: '123456',
    });
    request.flush({ token: 'step-up-token', expiresAt: '2026-08-01T00:05:00Z' });

    await expect(result).resolves.toEqual(expect.objectContaining({ token: 'step-up-token' }));
  });

  it('coalesces concurrent MFA status requests and serves cached status afterwards', async () => {
    const mfaStatus = {
      required: true,
      totpEnabled: true,
      recoveryCodesRemaining: 8,
      passkeys: [],
    };
    const first = service.ensureMfaStatus();
    const second = service.ensureMfaStatus();
    const requests = http.match('/api/v1/auth/me/mfa');

    expect(requests).toHaveLength(1);
    requests[0].flush(mfaStatus);

    await expect(Promise.all([first, second])).resolves.toEqual([mfaStatus, mfaStatus]);
    await expect(service.ensureMfaStatus()).resolves.toEqual(mfaStatus);
    http.expectNone('/api/v1/auth/me/mfa');
  });

  it('unlocks a module with trimmed TOTP code and omits blank TOTP codes', async () => {
    const unlockResponse = {
      module: 'users' as const,
      unlocked: true,
      expiresAt: '2026-08-01T00:15:00Z',
    };

    const withCode = service.unlockModule('users', 'current-password', ' 654321 ');
    const req1 = http.expectOne('/api/v1/auth/me/module-unlocks');
    expect(req1.request.method).toBe('POST');
    expect(req1.request.body).toEqual({
      module: 'users',
      currentPassword: 'current-password',
      totpCode: '654321',
    });
    req1.flush(unlockResponse);
    await expect(withCode).resolves.toEqual(unlockResponse);

    const withoutCode = service.unlockModule('roles', 'current-password', '   ');
    const req2 = http.expectOne('/api/v1/auth/me/module-unlocks');
    expect(req2.request.body).toEqual({
      module: 'roles',
      currentPassword: 'current-password',
    });
    req2.flush({ ...unlockResponse, module: 'roles' });
    await expect(withoutCode).resolves.toEqual({ ...unlockResponse, module: 'roles' });
  });

  it('increments sessionEpoch on login and session clear', async () => {
    expect(service.sessionEpoch()).toBe(0);

    const loginPromise = service.login('admin', 'secure-password', false);
    http.expectOne('/api/v1/auth/login').flush(loginResponse);
    await vi.waitFor(() => {
      const reqs = http.match('/api/v1/auth/me/permissions');
      expect(reqs).toHaveLength(1);
      reqs[0].flush({ codes: ['user:directory:read'] });
    });
    await loginPromise;
    expect(service.sessionEpoch()).toBe(1);

    service.handleUnauthorized();
    expect(service.sessionEpoch()).toBe(2);
  });

  it('ignores stale ensureSession results when session changes mid-flight', async () => {
    const staleEnsure = service.ensureSession();
    const meReq = http.expectOne('/api/v1/auth/me');
    const permReq = http.expectOne('/api/v1/auth/me/permissions');

    service.handleUnauthorized();
    meReq.flush(user);
    permReq.flush({ codes: ['user:directory:read'] });

    await expect(staleEnsure).resolves.toBe(false);
    expect(service.currentUser()).toBeNull();
    expect(service.permissions().size).toBe(0);
  });

  it('does not clear a newer session when a stale ensureSession fails', async () => {
    const staleEnsure = service.ensureSession();
    const staleMe = http.expectOne('/api/v1/auth/me');
    const stalePerm = http.expectOne('/api/v1/auth/me/permissions');

    service.handleUnauthorized();
    const freshEnsure = service.ensureSession();
    const freshMe = http.expectOne('/api/v1/auth/me');
    const freshPerm = http.expectOne('/api/v1/auth/me/permissions');

    freshMe.flush(user);
    freshPerm.flush({ codes: ['role:directory:read'] });
    await expect(freshEnsure).resolves.toBe(true);

    staleMe.flush({ message: 'expired' }, { status: 401, statusText: 'Unauthorized' });
    stalePerm.flush({ message: 'expired' }, { status: 401, statusText: 'Unauthorized' });
    await expect(staleEnsure).resolves.toBe(false);

    expect(service.currentUser()).toEqual(user);
    expect(service.hasPermission('role:directory:read')).toBe(true);
  });

  it('verifies active session permissions and handles failure or stale epoch', async () => {
    const initial = service.ensureSession();
    http.expectOne('/api/v1/auth/me').flush(user);
    http.expectOne('/api/v1/auth/me/permissions').flush({ codes: ['user:directory:read'] });
    await expect(initial).resolves.toBe(true);

    const activeCheck = service.ensureSession();
    http.expectOne('/api/v1/auth/me/permissions').flush({ codes: ['audit:logs:read'] });
    await expect(activeCheck).resolves.toBe(true);
    expect(service.hasPermission('audit:logs:read')).toBe(true);

    const staleActive = service.ensureSession();
    const stalePermReq = http.expectOne('/api/v1/auth/me/permissions');
    service.handleUnauthorized();
    stalePermReq.flush({ codes: ['user:directory:read'] });
    await expect(staleActive).resolves.toBe(false);
    expect(service.currentUser()).toBeNull();

    const reauth = service.ensureSession();
    http.expectOne('/api/v1/auth/me').flush(user);
    http.expectOne('/api/v1/auth/me/permissions').flush({ codes: ['user:directory:read'] });
    await expect(reauth).resolves.toBe(true);

    const failingActive = service.ensureSession();
    http
      .expectOne('/api/v1/auth/me/permissions')
      .flush({ message: 'unauthorized' }, { status: 401, statusText: 'Unauthorized' });
    await expect(failingActive).resolves.toBe(false);
    expect(service.currentUser()).toBeNull();
  });

  it('skips stale refreshSession and MFA status writes after session clear', async () => {
    const refresh = service.refreshSession();
    const meReq = http.expectOne('/api/v1/auth/me');
    const permReq = http.expectOne('/api/v1/auth/me/permissions');
    service.handleUnauthorized();
    meReq.flush(user);
    permReq.flush({ codes: ['user:directory:read'] });
    await refresh;

    expect(service.currentUser()).toBeNull();
    expect(service.permissions().size).toBe(0);

    const staleMfa = service.ensureMfaStatus();
    const staleMfaReq = http.expectOne('/api/v1/auth/me/mfa');
    service.handleUnauthorized();

    const freshMfaStatus = {
      required: false,
      totpEnabled: false,
      recoveryCodesRemaining: 0,
      passkeys: [],
    };
    const freshMfa = service.ensureMfaStatus();
    const freshMfaReq = http.expectOne('/api/v1/auth/me/mfa');

    staleMfaReq.flush({
      required: true,
      totpEnabled: true,
      recoveryCodesRemaining: 10,
      passkeys: [],
    });
    await staleMfa;
    expect(service.mfaStatus()).toBeNull();

    freshMfaReq.flush(freshMfaStatus);
    await expect(freshMfa).resolves.toEqual(freshMfaStatus);
    expect(service.mfaStatus()).toEqual(freshMfaStatus);
  });
});
