import { Component, provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { provideRouter, Router } from '@angular/router';
import { of } from 'rxjs';
import { QuickSearch } from './quick-search';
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
        { provide: MatSnackBar, useValue: { open: snackBarOpen } },
      ],
    })
      .overrideProvider(MatDialog, { useValue: { open: dialogOpen, openDialogs: [] } })
      .compileComponents();

    router = TestBed.inject(Router);
    await router.navigateByUrl('/users?page=1');
    fixture = TestBed.createComponent(LayoutComponent);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('tracks active navigation and breadcrumb across child routes', async () => {
    expect(component.section()?.label).toBe('成员');
    expect(component.groupLabel()).toBe('组织');
    await router.navigateByUrl('/users/42');
    expect(component.section()?.id).toBe('users');
    await router.navigateByUrl('/departments');
    expect(component.section()?.label).toBe('部门管理');
    await router.navigateByUrl('/security');
    expect(component.section()?.label).toBe('账号安全');
    expect(component.moreActive()).toBe(true);
    await router.navigateByUrl('/login');
    expect(component.section()).toBeUndefined();
  });

  it('keeps permission filtering consistent across navigation and quick search', () => {
    const auth = TestBed.inject(AuthService);
    vi.spyOn(auth, 'hasAllPermissions').mockImplementation(
      (codes) => !codes.includes('user:directory:read'),
    );
    const filtered = TestBed.createComponent(LayoutComponent).componentInstance;
    expect(filtered.canSearchMembers()).toBe(false);
    expect(filtered.mobileItems()).toHaveLength(4);
    expect(filtered.moreItems().map((link) => link.id)).toEqual(['audit-logs', 'security']);
    dialogOpen.mockReturnValue({ afterClosed: () => of(undefined) });
    const event = new KeyboardEvent('keydown', { cancelable: true });
    filtered.openSearch(event);
    expect(event.defaultPrevented).toBe(true);
    expect(dialogOpen).toHaveBeenCalledWith(
      QuickSearch,
      expect.objectContaining({ data: [...filtered.navigationItems(), filtered.security] }),
    );
  });

  it('opens member results with their search and selected ID, and can jump to a page', () => {
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    dialogOpen
      .mockReturnValueOnce({
        afterClosed: () => of({ route: '/users', member: { username: 'admin', id: '1' } }),
      })
      .mockReturnValueOnce({ afterClosed: () => of({ route: '/security' }) });
    component.openSearch();
    expect(navigate).toHaveBeenCalledWith(['/users'], {
      queryParams: { search: 'admin', member: '1' },
    });
    component.openSearch();
    expect(navigate).toHaveBeenCalledWith(['/security'], { queryParams: undefined });
  });

  it('does not stack quick search above an active dialog', () => {
    const dialog = TestBed.inject(MatDialog);
    Object.assign(dialog, { openDialogs: [{}] });
    component.openSearch();
    expect(dialogOpen).not.toHaveBeenCalled();
  });

  it('renders md (36px) avatars in both sidebar and mobile topbar account menus', () => {
    const sidebarAvatar = fixture.nativeElement.querySelector(
      '.sidebar .user-chip app-avatar',
    ) as HTMLElement | null;
    const mobileAvatar = fixture.nativeElement.querySelector(
      '.topbar .mobile-user app-avatar',
    ) as HTMLElement | null;

    expect(sidebarAvatar?.getAttribute('data-size')).toBe('md');
    expect(mobileAvatar?.getAttribute('data-size')).toBe('md');
  });

  it('switches themes from the top bar', () => {
    component.toggleTheme();
    expect(toggleThemeMock).toHaveBeenCalledOnce();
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
