import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthService } from '../../core/auth.service';
import { ErrorPage } from './error-page';

@Component({ template: '' })
class PermissionsStub {}

@Component({ template: '' })
class UsersStub {}

@Component({ template: '' })
class SecurityStub {}

describe('ErrorPage', () => {
  let harness: RouterTestingHarness;
  let granted: ReadonlySet<string>;

  beforeEach(async () => {
    granted = new Set(['permission:directory:read']);
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: AuthService,
          useValue: {
            hasAllPermissions: (codes: readonly string[]) =>
              codes.every((code) => granted.has(code)),
          },
        },
        provideRouter([
          { path: '403', component: ErrorPage, data: { status: 403 } },
          { path: '404', component: ErrorPage, data: { status: 404 } },
          { path: '500', component: ErrorPage, data: { status: 500 } },
          { path: 'error', component: ErrorPage },
          { path: 'permissions', component: PermissionsStub },
          { path: 'users', component: UsersStub },
          { path: 'security', component: SecurityStub },
        ]),
      ],
    });
    harness = await RouterTestingHarness.create();
  });

  it.each([
    ['/403', 403, '无权访问'],
    ['/404', 404, '页面不存在'],
    ['/500', 500, '服务器内部错误'],
  ] as const)('renders %s from route data', async (path, status, title) => {
    const page = await harness.navigateByUrl(path, ErrorPage);

    expect(page.status).toBe(status);
    expect(harness.routeNativeElement?.textContent).toContain(title);
  });

  it('uses unified appButton glass variant for the 404 secondary action and triggers history.back()', async () => {
    await harness.navigateByUrl('/404', ErrorPage);
    const backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => undefined);
    try {
      expect(harness.routeNativeElement?.querySelector('.btn-secondary')).toBeNull();
      const glassButton = harness.routeNativeElement?.querySelector<HTMLButtonElement>(
        'button[data-variant="glass"]',
      );
      expect(glassButton?.textContent).toContain('返回上一页');
      glassButton?.click();
      expect(backSpy).toHaveBeenCalledTimes(1);
    } finally {
      backSpy.mockRestore();
    }
  });

  it('falls back to the not-found view when route data is missing', async () => {
    const page = await harness.navigateByUrl('/error', ErrorPage);

    expect(page.status).toBe(404);
    expect(harness.routeNativeElement?.textContent).toContain('页面不存在');
  });

  it('navigates back to the application home page', async () => {
    await harness.navigateByUrl('/403', ErrorPage);
    const button = harness.routeNativeElement?.querySelector<HTMLButtonElement>(
      'button[data-variant="brand"]',
    );

    button?.click();
    await harness.fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe('/permissions');
  });

  it('navigates to an accessible route or security when lacking permission directory access', async () => {
    granted = new Set(['user:directory:read']);
    await harness.navigateByUrl('/403', ErrorPage);
    harness.routeNativeElement
      ?.querySelector<HTMLButtonElement>('button[data-variant="brand"]')
      ?.click();
    await harness.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/users');

    granted = new Set();
    await harness.navigateByUrl('/403', ErrorPage);
    harness.routeNativeElement
      ?.querySelector<HTMLButtonElement>('button[data-variant="brand"]')
      ?.click();
    await harness.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/security');
  });
});
