import { BreakpointObserver } from '@angular/cdk/layout';
import { computed, DestroyRef, effect, inject, Service, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { APP_CONFIG, AppRuntimeConfig, DEFAULT_APP_CONFIG } from './runtime-config';

export const SIDEBAR_BREAKPOINTS = {
  mobile: '(max-width: 768px)',
  tabletOrSmaller: '(max-width: 1024px)',
  dockCollapsedPanel: '(min-width: 1281px)',
  dockExpandedPanel: '(min-width: 1440px)',
} as const;

export const SIDEBAR_TRANSITION_MS = 220;

export function resolveSidebarStorageKey(config: Partial<AppRuntimeConfig>): string {
  const explicit = config.sidebarStorageKey?.trim();
  if (explicit) {
    return explicit;
  }
  const slug = config.appSlug?.trim() || DEFAULT_APP_CONFIG.appSlug;
  return `${slug}-sidebar-collapsed`;
}

export function readSidebarCollapsed(storageKey: string): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(storageKey) === 'true';
  } catch {
    return false;
  }
}

export function writeSidebarCollapsed(storageKey: string, collapsed: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(storageKey, collapsed ? 'true' : 'false');
    }
  } catch {
    // 隐私模式或存储受限时保留内存态切换，不阻断导航交互。
  }
}

/** 侧边栏展开/收起状态、偏好记忆与响应断点协调服务。 */
@Service()
export class SidebarService {
  private readonly storageKey = resolveSidebarStorageKey(inject(APP_CONFIG));
  private readonly destroyRef = inject(DestroyRef);
  private readonly breakpoints = toSignal(
    inject(BreakpointObserver).observe([
      SIDEBAR_BREAKPOINTS.mobile,
      SIDEBAR_BREAKPOINTS.tabletOrSmaller,
      SIDEBAR_BREAKPOINTS.dockCollapsedPanel,
      SIDEBAR_BREAKPOINTS.dockExpandedPanel,
    ]),
  );
  private transitionTimer: ReturnType<typeof setTimeout> | null = null;

  readonly collapsed = signal(readSidebarCollapsed(this.storageKey));
  readonly drawerOpen = signal(false);
  readonly isTransitioning = signal(false);

  readonly isMobile = computed(
    () => this.breakpoints()?.breakpoints[SIDEBAR_BREAKPOINTS.mobile] === true,
  );
  readonly isTablet = computed(
    () =>
      !this.isMobile() &&
      this.breakpoints()?.breakpoints[SIDEBAR_BREAKPOINTS.tabletOrSmaller] === true,
  );
  readonly isDesktop = computed(() => !this.isMobile() && !this.isTablet());
  readonly dockedExpanded = computed(() => this.isDesktop() && !this.collapsed());
  readonly showingExpanded = computed(
    () => this.dockedExpanded() || (this.isTablet() && this.drawerOpen()),
  );
  readonly isOverlayDrawer = computed(() => this.isTablet() && this.drawerOpen());
  readonly canDockMemberPanel = computed(() => {
    const query = this.dockedExpanded()
      ? SIDEBAR_BREAKPOINTS.dockExpandedPanel
      : SIDEBAR_BREAKPOINTS.dockCollapsedPanel;
    return this.breakpoints()?.breakpoints[query] === true;
  });

  constructor() {
    effect(() => {
      this.breakpoints();
      this.endTransition();
      if (!this.isTablet()) {
        this.drawerOpen.set(false);
      }
    });
    this.destroyRef.onDestroy(() => this.clearTransitionTimer());
  }

  toggle(): void {
    if (this.isTablet()) {
      this.drawerOpen.update((open) => !open);
      return;
    }
    this.startTransition();
    this.setCollapsed(!this.collapsed());
  }

  setCollapsed(collapsed: boolean): void {
    this.collapsed.set(collapsed);
    writeSidebarCollapsed(this.storageKey, collapsed);
  }

  closeDrawer(): void {
    this.drawerOpen.set(false);
  }

  endTransition(): void {
    this.clearTransitionTimer();
    this.isTransitioning.set(false);
  }

  private startTransition(): void {
    this.clearTransitionTimer();
    this.isTransitioning.set(true);
    this.transitionTimer = setTimeout(() => {
      this.transitionTimer = null;
      this.isTransitioning.set(false);
    }, SIDEBAR_TRANSITION_MS);
  }

  private clearTransitionTimer(): void {
    if (this.transitionTimer !== null) {
      clearTimeout(this.transitionTimer);
      this.transitionTimer = null;
    }
  }
}
