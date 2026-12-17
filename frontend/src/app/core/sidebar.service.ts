import { BreakpointObserver } from '@angular/cdk/layout';
import { computed, effect, inject, Service, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { APP_CONFIG, AppRuntimeConfig, DEFAULT_APP_CONFIG } from './runtime-config';

export const SIDEBAR_BREAKPOINTS = {
  mobile: '(max-width: 768px)',
  tablet: '(min-width: 769px) and (max-width: 1024px)',
  compactCollapsedPanel: '(max-width: 1280px)',
  compactExpandedPanel: '(max-width: 1439px)',
} as const;

export const MEMBER_PANEL_DOCK_WIDTH = {
  collapsedSidebar: 1281,
  expandedSidebar: 1440,
} as const;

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
  private readonly breakpoints = toSignal(
    inject(BreakpointObserver).observe([
      SIDEBAR_BREAKPOINTS.mobile,
      SIDEBAR_BREAKPOINTS.tablet,
      SIDEBAR_BREAKPOINTS.compactCollapsedPanel,
      SIDEBAR_BREAKPOINTS.compactExpandedPanel,
    ]),
  );

  readonly collapsed = signal(readSidebarCollapsed(this.storageKey));
  readonly drawerOpen = signal(false);

  readonly isMobile = computed(
    () => this.breakpoints()?.breakpoints[SIDEBAR_BREAKPOINTS.mobile] === true,
  );
  readonly isTablet = computed(
    () => this.breakpoints()?.breakpoints[SIDEBAR_BREAKPOINTS.tablet] === true,
  );
  readonly isDesktop = computed(() => !this.isMobile() && !this.isTablet());
  readonly dockedExpanded = computed(() => this.isDesktop() && !this.collapsed());
  readonly showingExpanded = computed(
    () => this.dockedExpanded() || (this.isTablet() && this.drawerOpen()),
  );
  readonly isOverlayDrawer = computed(() => this.isTablet() && this.drawerOpen());
  readonly canDockMemberPanel = computed(() => {
    const query = this.dockedExpanded()
      ? SIDEBAR_BREAKPOINTS.compactExpandedPanel
      : SIDEBAR_BREAKPOINTS.compactCollapsedPanel;
    return this.breakpoints()?.breakpoints[query] !== true;
  });
  readonly memberPanelMinDockWidth = computed(() =>
    this.dockedExpanded()
      ? MEMBER_PANEL_DOCK_WIDTH.expandedSidebar
      : MEMBER_PANEL_DOCK_WIDTH.collapsedSidebar,
  );

  constructor() {
    effect(() => {
      if (!this.isTablet()) {
        this.drawerOpen.set(false);
      }
    });
  }

  toggle(): void {
    if (this.isTablet()) {
      this.drawerOpen.update((open) => !open);
      return;
    }
    this.setCollapsed(!this.collapsed());
  }

  setCollapsed(collapsed: boolean): void {
    this.collapsed.set(collapsed);
    writeSidebarCollapsed(this.storageKey, collapsed);
  }

  closeDrawer(): void {
    this.drawerOpen.set(false);
  }
}
