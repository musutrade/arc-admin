import { CdkTrapFocus } from '@angular/cdk/a11y';
import { NgOptimizedImage } from '@angular/common';
import {
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { MatIconModule } from '@angular/material/icon';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatMenuModule } from '@angular/material/menu';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ThemeService } from '../core/theme.service';
import { AuthService } from '../core/auth.service';
import { ChangePasswordDialog } from '../core/change-password.dialog';
import { APP_CONFIG } from '../core/runtime-config';
import { SidebarService } from '../core/sidebar.service';
import {
  APP_NAVIGATION,
  filterNavigationTree,
  findNavigationGroupLabel,
  flattenNavigationLinks,
  isRouteActive,
  NavigationGroup,
  NavigationLink,
} from '../app.navigation';
import { AvatarComponent, ButtonDirective } from '../shared/ui';

import { QuickSearch, SearchResult } from './quick-search';

const SECURITY: NavigationLink = {
  kind: 'link',
  id: 'security',
  label: '账号安全',
  icon: 'encrypted',
  route: '/security',
  permissions: [],
};

@Component({
  selector: 'app-layout',
  imports: [
    CdkTrapFocus,
    NgOptimizedImage,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    MatIconModule,
    MatDialogModule,
    MatMenuModule,
    MatSnackBarModule,
    MatTooltipModule,
    AvatarComponent,
    ButtonDirective,
  ],
  templateUrl: './layout.html',
  styleUrl: './layout.scss',
  host: {
    '(document:keydown.control.k)': 'openSearch($event)',
    '(document:keydown.meta.k)': 'openSearch($event)',
    '(document:keydown.escape)': 'onDocumentEscape($event)',
    '(window:resize)': 'onWindowResize()',
  },
})
export class LayoutComponent {
  readonly currentUrl = signal('');
  readonly collapsedGroups = signal<ReadonlySet<string>>(new Set());
  private readonly allLinks = flattenNavigationLinks(APP_NAVIGATION);
  readonly visibleNavigation = computed(() =>
    filterNavigationTree(APP_NAVIGATION, (codes) => this.auth.hasAllPermissions(codes)),
  );
  readonly navigationItems = computed(() => flattenNavigationLinks(this.visibleNavigation()));
  readonly canSearchMembers = computed(() =>
    this.navigationItems().some((item) => item.id === 'users'),
  );
  readonly mobileItems = computed(() => this.navigationItems().slice(0, 4));
  readonly moreItems = computed(() => [...this.navigationItems().slice(4), SECURITY]);
  readonly section = computed(() =>
    [...this.allLinks, SECURITY].find((link) => this.isActive(link)),
  );
  readonly groupLabel = computed(() => findNavigationGroupLabel(this.currentUrl(), APP_NAVIGATION));
  readonly moreActive = computed(() => this.moreItems().some((link) => this.isActive(link)));
  readonly security = SECURITY;
  readonly shortcut = /Mac|iPad|iPhone/.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
  private readonly mainContent = viewChild.required<ElementRef<HTMLElement>>('mainContent');
  private readonly sidebarToggle = viewChild<ElementRef<HTMLButtonElement>>('sidebarToggle');
  private readonly theme = inject(ThemeService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialog = inject(MatDialog);
  private readonly snackBar = inject(MatSnackBar);
  readonly auth = inject(AuthService);
  readonly appConfig = inject(APP_CONFIG);
  readonly sidebar = inject(SidebarService);
  readonly isDark = this.theme.isDark;

  constructor() {
    this.currentUrl.set(this.router.url);
    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((event) => {
        this.currentUrl.set(event.urlAfterRedirects);
        this.sidebar.closeDrawer();
      });
  }

  toggleTheme(): void {
    this.theme.toggle();
  }

  toggleSidebar(): void {
    this.sidebar.toggle();
  }

  onWindowResize(): void {
    this.sidebar.endTransition();
  }

  closeDrawer(restoreFocus = false): void {
    if (!this.sidebar.isOverlayDrawer()) {
      return;
    }
    this.sidebar.closeDrawer();
    if (restoreFocus) {
      this.sidebarToggle()?.nativeElement.focus();
    }
  }

  onDocumentEscape(event: Event): void {
    if (!this.sidebar.isOverlayDrawer() || event.defaultPrevented || this.hasActiveOverlay(event)) {
      return;
    }
    this.closeDrawer(true);
  }

  private hasActiveOverlay(event: Event): boolean {
    if (this.dialog.openDialogs.length > 0) {
      return true;
    }
    const target = event.target;
    return target instanceof Element && target.closest('.cdk-overlay-pane') !== null;
  }

  onNavLinkClick(): void {
    this.sidebar.closeDrawer();
  }

  isGroupExpanded(groupId: string): boolean {
    return !this.collapsedGroups().has(groupId);
  }

  toggleGroup(groupId: string): void {
    this.collapsedGroups.update((current) => {
      const next = new Set(current);
      if (next.has(groupId)) {
        next.delete(groupId);
      } else {
        next.add(groupId);
      }
      return next;
    });
  }

  isGroupActive(group: NavigationGroup): boolean {
    return group.children.some((child) => this.isActive(child));
  }

  isActive(link: NavigationLink): boolean {
    return isRouteActive(this.currentUrl(), link.route);
  }

  openSearch(event?: Event): void {
    if (!this.auth.currentUser() || this.dialog.openDialogs.length) return;
    event?.preventDefault();
    this.dialog
      .open<QuickSearch, readonly NavigationLink[], SearchResult>(QuickSearch, {
        data: [...this.navigationItems(), SECURITY],
        width: '600px',
        ariaLabel: '快速跳转',
        autoFocus: 'input',
      })
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((result) => {
        if (!result) return;
        const user = result.member;
        const queryParams = user ? { search: user.username, member: user.id } : undefined;
        void this.router.navigate([result.route], { queryParams });
      });
  }

  focusMainContent(event: MouseEvent): void {
    event.preventDefault();
    this.mainContent().nativeElement.focus();
  }

  openChangePassword(): void {
    this.dialog
      .open(ChangePasswordDialog)
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((changed: boolean | undefined) => {
        if (changed) {
          this.snackBar.open('密码修改成功，请重新登录', '关闭', { duration: 3000 });
          void this.router.navigate(['/login']);
        }
      });
  }

  async logout(): Promise<void> {
    try {
      await this.auth.logout();
    } catch {
      this.snackBar.open('退出请求未完成，请稍后重试', '关闭', { duration: 3000 });
    } finally {
      await this.router.navigate(['/login']);
    }
  }
}
