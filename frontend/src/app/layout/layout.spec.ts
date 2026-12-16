import { Component, provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { provideRouter, Router } from '@angular/router';
import { of } from 'rxjs';
import { APP_NAVIGATION, NavigationGroup } from '../app.navigation';
import { AuthService } from '../core/auth.service';
import { APP_CONFIG } from '../core/runtime-config';
import { ThemeService } from '../core/theme.service';
import { LayoutComponent } from './layout';

@Component({ selector: 'app-dummy-route', template: '' })
class DummyRouteComponent {}

describe('LayoutComponent', () => {
  let fixture: ComponentFixture<LayoutComponent>;
  let component: LayoutComponent;
  let router: Router;
  let dialogOpen: ReturnType<typeof vi.fn>;
  let snackBarOpen: ReturnType<typeof vi.fn>;
  let logoutMock: ReturnType<typeof vi.fn>;
  let toggleThemeMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    dialogOpen = vi.fn();
    snackBarOpen = vi.fn();
    logoutMock = vi.fn(async () => undefined);
    toggleThemeMock = vi.fn();

    await TestBed.configureTestingModule({
      imports: [LayoutComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([
          { path: 'users', component: DummyRouteComponent },
          { path: 'users/:id', component: DummyRouteComponent },
          { path: 'departments', component: DummyRouteComponent },
          { path: 'login', component: DummyRouteComponent },
          { path: 'security', component: DummyRouteComponent },
        ]),
        {
          provide: AuthService,
          useValue: {
            currentUser: signal({
              id: 1,
              username: 'admin',
              displayName: '管理员',
              email: 'admin@example.test',
              departmentId: 1,
              status: 'active',
              roles: ['Super Admin'],
              lastLoginAt: null,
              createdAt: '2026-08-01T00:00:00Z',
            }).asReadonly(),
            hasAllPermissions: () => true,
            logout: logoutMock,
          },
        },
        {
          provide: ThemeService,
          useValue: {
            isDark: signal(false).asReadonly(),
            toggle: toggleThemeMock,
          },
        },
        {
          provide: APP_CONFIG,
          useValue: { appName: 'Arc Admin', appShortName: 'Arc', apiBaseUrl: '/api/v1' },
        },
        { provide: MatDialog, useValue: { open: dialogOpen } },
        { provide: MatSnackBar, useValue: { open: snackBarOpen } },
      ],
    }).compileComponents();

    router = TestBed.inject(Router);
    await router.navigateByUrl('/users?page=1');
    fixture = TestBed.createComponent(LayoutComponent);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('expands active navigation groups on initial load and route transitions', async () => {
    const userGroup = APP_NAVIGATION[0] as NavigationGroup;
    expect(component.isGroupExpanded(userGroup.id)).toBe(true);
    expect(component.isNavigationActive(userGroup)).toBe(true);

    await router.navigateByUrl('/users/42');
    await fixture.whenStable();
    expect(component.isNavigationActive(userGroup)).toBe(true);

    await router.navigateByUrl('/departments');
    await fixture.whenStable();
    expect(component.isNavigationActive(APP_NAVIGATION[1])).toBe(true);
    expect(component.isNavigationActive(userGroup)).toBe(false);
  });

  it('toggles theme, sidebar collapse, and navigation group expansion', () => {
    component.toggleTheme();
    expect(toggleThemeMock).toHaveBeenCalledTimes(1);

    component.toggleSidebar();
    expect(component.collapsed()).toBe(true);

    const userGroup = APP_NAVIGATION[0] as NavigationGroup;
    component.toggleNavigationGroup(userGroup);
    expect(component.collapsed()).toBe(false);
    expect(component.isGroupExpanded(userGroup.id)).toBe(true);

    component.toggleNavigationGroup(userGroup);
    expect(component.isGroupExpanded(userGroup.id)).toBe(false);

    component.toggleNavigationGroup(userGroup);
    expect(component.isGroupExpanded(userGroup.id)).toBe(true);
  });

  it('tracks current section label for topbar breadcrumb across routes', async () => {
    expect(component.currentSectionLabel()).toBe('用户列表');

    await router.navigateByUrl('/departments');
    await fixture.whenStable();
    expect(component.currentSectionLabel()).toBe('部门管理');

    await router.navigateByUrl('/security');
    await fixture.whenStable();
    expect(component.currentSectionLabel()).toBe('账号安全');
  });

  it('sets aria-expanded to false on navigation groups while sidebar is collapsed', async () => {
    const groupButton = fixture.nativeElement.querySelector(
      '.nav-group .nav-item',
    ) as HTMLButtonElement;
    expect(groupButton.getAttribute('aria-expanded')).toBe('true');

    component.toggleSidebar();
    await fixture.whenStable();
    expect(groupButton.getAttribute('aria-expanded')).toBe('false');

    component.toggleSidebar();
    await fixture.whenStable();
    expect(groupButton.getAttribute('aria-expanded')).toBe('true');
  });

  it('opens and closes mobile navigation with optional focus restoration', () => {
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0);
      return 1;
    });

    component.toggleMobileNavigation();
    expect(component.sidebarOpen()).toBe(true);

    component.closeMobileNavigation();
    expect(component.sidebarOpen()).toBe(false);

    component.toggleMobileNavigation();
    component.closeMobileNavigationOnEscape();
    expect(component.sidebarOpen()).toBe(false);

    component.toggleMobileNavigation();
    component.toggleMobileNavigation();
    expect(component.sidebarOpen()).toBe(false);

    raf.mockRestore();
  });

  it('focuses main content when activating the skip link', () => {
    const event = { preventDefault: vi.fn() } as unknown as MouseEvent;
    component.focusMainContent(event);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
  });

  it('redirects to login after password change succeeds', async () => {
    const navigateSpy = vi.spyOn(router, 'navigate');
    const dialog = (component as unknown as { dialog: MatDialog }).dialog;
    const snackBar = (component as unknown as { snackBar: MatSnackBar }).snackBar;
    const openDialog = vi
      .spyOn(dialog, 'open')
      .mockReturnValue({ afterClosed: () => of(true) } as never);
    const openSnackBar = vi.spyOn(snackBar, 'open').mockImplementation(() => null as never);

    component.openChangePassword();
    await fixture.whenStable();

    expect(openDialog).toHaveBeenCalledTimes(1);
    expect(openSnackBar).toHaveBeenCalledWith(
      '密码修改成功，请重新登录',
      '关闭',
      expect.objectContaining({ duration: 3000 }),
    );
    expect(navigateSpy).toHaveBeenCalledWith(['/login']);
  });

  it('logs out and still navigates to login when logout request fails', async () => {
    const navigateSpy = vi.spyOn(router, 'navigate');
    const snackBar = (component as unknown as { snackBar: MatSnackBar }).snackBar;
    const openSnackBar = vi.spyOn(snackBar, 'open').mockImplementation(() => null as never);

    await component.logout();
    expect(logoutMock).toHaveBeenCalledTimes(1);
    expect(navigateSpy).toHaveBeenCalledWith(['/login']);

    logoutMock.mockRejectedValueOnce(new Error('network error'));
    await component.logout();
    expect(openSnackBar).toHaveBeenCalledWith(
      '退出请求未完成，请稍后重试',
      '关闭',
      expect.objectContaining({ duration: 3000 }),
    );
  });
});
