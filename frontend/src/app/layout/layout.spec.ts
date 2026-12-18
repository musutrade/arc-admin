import { BreakpointObserver, BreakpointState } from '@angular/cdk/layout';
import { Component, provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { provideRouter, Router } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { QuickSearch } from './quick-search';
import { AuthService } from '../core/auth.service';
import { APP_CONFIG } from '../core/runtime-config';
import {
  SIDEBAR_BREAKPOINTS,
  SIDEBAR_TRANSITION_MS,
  SidebarService,
  readSidebarCollapsed,
  resolveSidebarStorageKey,
  writeSidebarCollapsed,
} from '../core/sidebar.service';
import { ThemeService } from '../core/theme.service';
import { LayoutComponent } from './layout';

@Component({ selector: 'app-dummy-route', template: '' })
class DummyRouteComponent {}

function breakpointStateForWidth(width: number): BreakpointState {
  const breakpoints: Record<string, boolean> = {
    [SIDEBAR_BREAKPOINTS.mobile]: width <= 768,
    [SIDEBAR_BREAKPOINTS.tabletOrSmaller]: width <= 1024,
    [SIDEBAR_BREAKPOINTS.dockCollapsedPanel]: width >= 1281,
    [SIDEBAR_BREAKPOINTS.dockExpandedPanel]: width >= 1440,
  };
  return {
    matches: Object.values(breakpoints).some(Boolean),
    breakpoints,
  };
}

describe('LayoutComponent', () => {
  let fixture: ComponentFixture<LayoutComponent>;
  let component: LayoutComponent;
  let router: Router;
  let dialogOpen: ReturnType<typeof vi.fn>;
  let snackBarOpen: ReturnType<typeof vi.fn>;
  let logoutMock: ReturnType<typeof vi.fn>;
  let toggleThemeMock: ReturnType<typeof vi.fn>;
  let breakpoint$: BehaviorSubject<BreakpointState>;

  beforeEach(async () => {
    localStorage.clear();
    dialogOpen = vi.fn();
    snackBarOpen = vi.fn();
    logoutMock = vi.fn(async () => undefined);
    toggleThemeMock = vi.fn();
    breakpoint$ = new BehaviorSubject<BreakpointState>(breakpointStateForWidth(1440));

    await TestBed.configureTestingModule({
      imports: [LayoutComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([
          { path: 'users', component: DummyRouteComponent },
          { path: 'users/:id', component: DummyRouteComponent },
          { path: 'departments', component: DummyRouteComponent },
          { path: 'roles', component: DummyRouteComponent },
          { path: 'permissions', component: DummyRouteComponent },
          { path: 'role-permissions', component: DummyRouteComponent },
          { path: 'audit-logs', component: DummyRouteComponent },
          { path: 'login', component: DummyRouteComponent },
          { path: 'security', component: DummyRouteComponent },
        ]),
        {
          provide: BreakpointObserver,
          useValue: {
            observe: () => breakpoint$.asObservable(),
          },
        },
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
          useValue: {
            appName: 'Arc Admin',
            appShortName: 'Arc',
            appSlug: 'arc-admin',
            apiBaseUrl: '/api/v1',
            themeStorageKey: 'arc-admin-theme',
            sidebarStorageKey: 'arc-admin-sidebar-collapsed',
          },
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

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('tracks active navigation and data-driven breadcrumb across child routes', async () => {
    expect(component.section()?.label).toBe('成员');
    expect(component.groupLabel()).toBe('组织与成员');
    await router.navigateByUrl('/users/42');
    expect(component.section()?.id).toBe('users');
    await router.navigateByUrl('/departments');
    expect(component.section()?.label).toBe('部门管理');
    expect(component.groupLabel()).toBe('组织与成员');
    await router.navigateByUrl('/roles');
    expect(component.groupLabel()).toBe('角色与权限');
    await router.navigateByUrl('/audit-logs');
    expect(component.section()?.label).toBe('审计日志');
    expect(component.groupLabel()).toBe('');
    await router.navigateByUrl('/security');
    expect(component.section()?.label).toBe('账号安全');
    expect(component.groupLabel()).toBe('');
    expect(component.moreActive()).toBe(true);
    await router.navigateByUrl('/login');
    expect(component.section()).toBeUndefined();
    expect(component.groupLabel()).toBe('');
  });

  it('defaults to expanded desktop sidebar, toggles groups, and persists collapse preference', async () => {
    const root: HTMLElement = fixture.nativeElement;
    const shell = root.querySelector('.app-shell') as HTMLElement;
    const sidebar = root.querySelector('.sidebar') as HTMLElement;
    const toggleBtn = root.querySelector('.sidebar-toggle') as HTMLButtonElement;

    expect(shell.classList.contains('sidebar-expanded')).toBe(true);
    expect(sidebar.classList.contains('expanded')).toBe(true);
    expect(toggleBtn.getAttribute('aria-label')).toBe('收起侧边栏');
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
    expect(root.querySelector('.sidebar .brand-name')?.textContent?.trim()).toBe('Arc');

    // Groups default to expanded and can collapse/re-expand with active indicator
    const orgToggle = root.querySelector('.nav-group-toggle') as HTMLButtonElement;
    const orgPanel = root.querySelector('#nav-group-organization') as HTMLElement;
    expect(orgToggle.getAttribute('aria-expanded')).toBe('true');
    expect(orgPanel.classList.contains('is-open')).toBe(true);
    expect(orgPanel.hasAttribute('inert')).toBe(false);

    orgToggle.click();
    await fixture.whenStable();
    expect(orgToggle.getAttribute('aria-expanded')).toBe('false');
    expect(orgToggle.classList.contains('collapsed-active')).toBe(true);
    expect(orgPanel.classList.contains('is-open')).toBe(false);
    expect(orgPanel.hasAttribute('inert')).toBe(true);

    orgToggle.click();
    await fixture.whenStable();
    expect(orgToggle.getAttribute('aria-expanded')).toBe('true');
    expect(orgToggle.classList.contains('collapsed-active')).toBe(false);

    // Collapse desktop sidebar to 76px icon rail and persist preference
    toggleBtn.click();
    await fixture.whenStable();
    expect(localStorage.getItem('arc-admin-sidebar-collapsed')).toBe('true');
    expect(shell.classList.contains('sidebar-expanded')).toBe(false);
    expect(sidebar.classList.contains('expanded')).toBe(false);
    expect(toggleBtn.getAttribute('aria-label')).toBe('展开侧边栏');
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');

    const groupTriggers = Array.from(
      root.querySelectorAll('.nav-group-trigger'),
    ) as HTMLButtonElement[];
    expect(groupTriggers.map((btn) => btn.getAttribute('aria-label'))).toEqual([
      '组织与成员',
      '角色与权限',
    ]);
    expect(groupTriggers[0].classList.contains('active')).toBe(true);
    expect(groupTriggers[1].classList.contains('active')).toBe(false);

    // Expand back and verify persistence
    toggleBtn.click();
    await fixture.whenStable();
    expect(localStorage.getItem('arc-admin-sidebar-collapsed')).toBe('false');
    expect(shell.classList.contains('sidebar-expanded')).toBe(true);
  });

  it('handles tablet overlay drawer open, escape, backdrop, nav click, and breakpoint transitions', async () => {
    const root: HTMLElement = fixture.nativeElement;
    const sidebar = root.querySelector('.sidebar') as HTMLElement;
    const toggleBtn = root.querySelector('.sidebar-toggle') as HTMLButtonElement;

    breakpoint$.next(breakpointStateForWidth(900));
    await fixture.whenStable();

    expect(component.sidebar.isTablet()).toBe(true);
    expect(component.sidebar.dockedExpanded()).toBe(false);
    expect(component.sidebar.showingExpanded()).toBe(false);
    expect(root.querySelector('.sidebar-backdrop')).toBeNull();

    // Calling closeDrawer when already closed is a no-op
    component.closeDrawer(true);
    expect(component.sidebar.isOverlayDrawer()).toBe(false);

    // Clicking toggle in tablet opens overlay drawer without touching localStorage
    toggleBtn.click();
    await fixture.whenStable();
    expect(localStorage.getItem('arc-admin-sidebar-collapsed')).toBeNull();
    expect(component.sidebar.isOverlayDrawer()).toBe(true);
    expect(sidebar.classList.contains('drawer-overlay')).toBe(true);
    expect(sidebar.getAttribute('role')).toBe('dialog');
    expect(sidebar.getAttribute('aria-modal')).toBe('true');
    expect(root.querySelector('.sidebar-backdrop')).not.toBeNull();

    // Default-prevented Escape or Escape originating from an active CDK overlay menu does not close drawer
    const prevented = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    prevented.preventDefault();
    component.onDocumentEscape(prevented);
    expect(component.sidebar.isOverlayDrawer()).toBe(true);

    const overlayPane = document.createElement('div');
    overlayPane.className = 'cdk-overlay-pane';
    const menuItem = document.createElement('button');
    overlayPane.appendChild(menuItem);
    document.body.appendChild(overlayPane);
    try {
      const overlayEscape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
      menuItem.dispatchEvent(overlayEscape);
      expect(component.sidebar.isOverlayDrawer()).toBe(true);
    } finally {
      overlayPane.remove();
    }

    // Open MatDialog also prevents Escape from closing the underlying drawer
    const dialog = TestBed.inject(MatDialog);
    Object.assign(dialog, { openDialogs: [{}] });
    try {
      component.onDocumentEscape(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(component.sidebar.isOverlayDrawer()).toBe(true);
    } finally {
      Object.assign(dialog, { openDialogs: [] });
    }

    // Escape closes drawer and restores focus to toggle button
    const focusSpy = vi.spyOn(toggleBtn, 'focus');
    component.onDocumentEscape(new KeyboardEvent('keydown', { key: 'Escape' }));
    await fixture.whenStable();
    expect(component.sidebar.isOverlayDrawer()).toBe(false);
    expect(focusSpy).toHaveBeenCalledTimes(1);

    // Reopen and close via backdrop click
    toggleBtn.click();
    await fixture.whenStable();
    const backdrop = root.querySelector('.sidebar-backdrop') as HTMLButtonElement;
    backdrop.click();
    await fixture.whenStable();
    expect(component.sidebar.isOverlayDrawer()).toBe(false);

    // Reopen and close via nav link click
    toggleBtn.click();
    await fixture.whenStable();
    component.onNavLinkClick();
    await fixture.whenStable();
    expect(component.sidebar.isOverlayDrawer()).toBe(false);

    // Reopen and auto-close when resizing from tablet to desktop
    toggleBtn.click();
    await fixture.whenStable();
    expect(component.sidebar.isOverlayDrawer()).toBe(true);
    breakpoint$.next(breakpointStateForWidth(1280));
    await fixture.whenStable();
    expect(component.sidebar.isOverlayDrawer()).toBe(false);
  });

  it('coordinates member panel dockability across integer and fractional desktop breakpoints', () => {
    const sidebarService = TestBed.inject(SidebarService);

    // Fractional viewport boundaries match CSS media queries without gaps
    breakpoint$.next(breakpointStateForWidth(768));
    expect(sidebarService.isMobile()).toBe(true);
    expect(sidebarService.isTablet()).toBe(false);

    breakpoint$.next(breakpointStateForWidth(768.5));
    expect(sidebarService.isMobile()).toBe(false);
    expect(sidebarService.isTablet()).toBe(true);
    expect(sidebarService.isDesktop()).toBe(false);

    breakpoint$.next(breakpointStateForWidth(1024.5));
    expect(sidebarService.isTablet()).toBe(false);
    expect(sidebarService.isDesktop()).toBe(true);

    // 1440px+: expanded sidebar can dock member panel
    breakpoint$.next(breakpointStateForWidth(1440));
    expect(sidebarService.dockedExpanded()).toBe(true);
    expect(sidebarService.canDockMemberPanel()).toBe(true);

    // 1439.5px & 1439px: expanded sidebar forces overlay (no fractional gap); collapsed sidebar docks
    for (const width of [1439.5, 1439, 1281]) {
      breakpoint$.next(breakpointStateForWidth(width));
      sidebarService.setCollapsed(false);
      expect(sidebarService.dockedExpanded()).toBe(true);
      expect(sidebarService.canDockMemberPanel()).toBe(false);

      sidebarService.setCollapsed(true);
      expect(sidebarService.dockedExpanded()).toBe(false);
      expect(sidebarService.canDockMemberPanel()).toBe(true);
    }

    // 1280.5px & 1280px: even collapsed sidebar forces overlay (no fractional gap)
    for (const width of [1280.5, 1280]) {
      breakpoint$.next(breakpointStateForWidth(width));
      sidebarService.setCollapsed(true);
      expect(sidebarService.canDockMemberPanel()).toBe(false);
      sidebarService.setCollapsed(false);
      expect(sidebarService.canDockMemberPanel()).toBe(false);
    }
  });

  it('scopes layout transition class to desktop sidebar toggle and cancels immediately on resize', () => {
    vi.useFakeTimers();
    try {
      const shell = fixture.nativeElement.querySelector('.app-shell') as HTMLElement;
      expect(component.sidebar.isTransitioning()).toBe(false);
      expect(shell.classList.contains('sidebar-transitioning')).toBe(false);

      // Desktop toggle enables transition class and clears it after SIDEBAR_TRANSITION_MS
      component.toggleSidebar();
      fixture.detectChanges();
      expect(component.sidebar.isTransitioning()).toBe(true);
      expect(shell.classList.contains('sidebar-transitioning')).toBe(true);

      // Rapid second toggle resets timer cleanly
      vi.advanceTimersByTime(100);
      component.toggleSidebar();
      fixture.detectChanges();
      expect(component.sidebar.isTransitioning()).toBe(true);

      vi.advanceTimersByTime(SIDEBAR_TRANSITION_MS);
      fixture.detectChanges();
      expect(component.sidebar.isTransitioning()).toBe(false);
      expect(shell.classList.contains('sidebar-transitioning')).toBe(false);

      // Window resize immediately cancels an active sidebar toggle transition
      component.toggleSidebar();
      fixture.detectChanges();
      expect(component.sidebar.isTransitioning()).toBe(true);
      window.dispatchEvent(new Event('resize'));
      fixture.detectChanges();
      expect(component.sidebar.isTransitioning()).toBe(false);
      expect(shell.classList.contains('sidebar-transitioning')).toBe(false);

      // Tablet overlay drawer toggle does not trigger main grid layout transition
      breakpoint$.next(breakpointStateForWidth(900));
      fixture.detectChanges();
      component.toggleSidebar();
      fixture.detectChanges();
      expect(component.sidebar.isOverlayDrawer()).toBe(true);
      expect(component.sidebar.isTransitioning()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('resolves sidebar storage keys and tolerates private-mode storage errors', () => {
    expect(resolveSidebarStorageKey({ sidebarStorageKey: ' custom-key ' })).toBe('custom-key');
    expect(resolveSidebarStorageKey({ appSlug: 'stock-app' })).toBe('stock-app-sidebar-collapsed');
    expect(resolveSidebarStorageKey({})).toBe('arc-admin-sidebar-collapsed');

    localStorage.setItem('test-sidebar', 'true');
    expect(readSidebarCollapsed('test-sidebar')).toBe(true);
    writeSidebarCollapsed('test-sidebar', false);
    expect(readSidebarCollapsed('test-sidebar')).toBe(false);

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    expect(readSidebarCollapsed('test-sidebar')).toBe(false);
    expect(() => writeSidebarCollapsed('test-sidebar', true)).not.toThrow();
  });

  it('keeps permission filtering consistent across navigation groups and quick search', () => {
    const auth = TestBed.inject(AuthService);
    vi.spyOn(auth, 'hasAllPermissions').mockImplementation(
      (codes) => !codes.includes('user:directory:read'),
    );
    const filtered = TestBed.createComponent(LayoutComponent).componentInstance;
    expect(filtered.canSearchMembers()).toBe(false);
    expect(filtered.visibleNavigation().map((item) => item.id)).toEqual([
      'organization',
      'access-control',
      'audit-logs',
    ]);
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
