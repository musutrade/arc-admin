import { DEPARTMENT_ROUTE_ACCESS } from './features/departments/departments.permissions';

export const ROUTE_ACCESS = {
  permissionDirectory: ['permission:directory:read'],
  users: ['user:directory:read'],
  departments: DEPARTMENT_ROUTE_ACCESS,
  roles: ['role:directory:read'],
  rolePermissions: ['role:permissions:write', 'role:directory:read', 'permission:directory:read'],
  auditLogs: ['audit:logs:read'],
} as const satisfies Record<string, readonly string[]>;

export interface NavigationLink {
  readonly kind: 'link';
  readonly id: string;
  readonly label: string;
  readonly icon?: string;
  readonly route: string;
  readonly permissions: readonly string[];
}

export interface NavigationGroup {
  readonly kind: 'group';
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  readonly children: readonly NavigationLink[];
}

export type NavigationItem = NavigationLink | NavigationGroup;

export const APP_NAVIGATION = [
  {
    kind: 'group',
    id: 'organization',
    label: '组织与成员',
    icon: 'group',
    children: [
      {
        kind: 'link',
        id: 'users',
        label: '成员',
        icon: 'person',
        route: '/users',
        permissions: ROUTE_ACCESS.users,
      },
      {
        kind: 'link',
        id: 'departments',
        label: '部门管理',
        icon: 'account_tree',
        route: '/departments',
        permissions: ROUTE_ACCESS.departments,
      },
    ],
  },
  {
    kind: 'group',
    id: 'access-control',
    label: '角色与权限',
    icon: 'admin_panel_settings',
    children: [
      {
        kind: 'link',
        id: 'roles',
        label: '角色管理',
        icon: 'badge',
        route: '/roles',
        permissions: ROUTE_ACCESS.roles,
      },
      {
        kind: 'link',
        id: 'permissions',
        label: '权限目录',
        icon: 'key',
        route: '/permissions',
        permissions: ROUTE_ACCESS.permissionDirectory,
      },
      {
        kind: 'link',
        id: 'role-permissions',
        label: '权限分配',
        icon: 'shield',
        route: '/role-permissions',
        permissions: ROUTE_ACCESS.rolePermissions,
      },
    ],
  },
  {
    kind: 'link',
    id: 'audit-logs',
    label: '审计日志',
    icon: 'receipt_long',
    route: '/audit-logs',
    permissions: ROUTE_ACCESS.auditLogs,
  },
] as const satisfies readonly NavigationItem[];

export function isRouteActive(url: string, route: string): boolean {
  const path = url.split(/[?#]/, 1)[0];
  return path === route || path.startsWith(route + '/');
}

export function linksOfNavigationItem(item: NavigationItem): readonly NavigationLink[] {
  if (item.kind === 'link') {
    return [item];
  }
  return item.children.map((child) => ({ ...child, icon: child.icon ?? item.icon }));
}

export function flattenNavigationLinks(
  items: readonly NavigationItem[] = APP_NAVIGATION,
): readonly NavigationLink[] {
  return items.flatMap(linksOfNavigationItem);
}

function filterNavigationItem(
  item: NavigationItem,
  hasAllPermissions: (permissions: readonly string[]) => boolean,
): NavigationItem | null {
  if (item.kind === 'link') {
    return hasAllPermissions(item.permissions) ? item : null;
  }
  const children = item.children.filter((child) => hasAllPermissions(child.permissions));
  return children.length > 0 ? { ...item, children } : null;
}

export function filterNavigationTree(
  items: readonly NavigationItem[],
  hasAllPermissions: (permissions: readonly string[]) => boolean,
): readonly NavigationItem[] {
  const visible: NavigationItem[] = [];
  for (const item of items) {
    const filtered = filterNavigationItem(item, hasAllPermissions);
    if (filtered) {
      visible.push(filtered);
    }
  }
  return visible;
}

export function findNavigationGroupLabel(
  url: string,
  items: readonly NavigationItem[] = APP_NAVIGATION,
): string {
  for (const item of items) {
    if (item.kind === 'group' && item.children.some((child) => isRouteActive(url, child.route))) {
      return item.label;
    }
  }
  return '';
}

export function defaultLandingRoute(
  hasAllPermissions: (permissions: readonly string[]) => boolean,
): string {
  if (hasAllPermissions(ROUTE_ACCESS.permissionDirectory)) {
    return '/permissions';
  }
  for (const item of APP_NAVIGATION) {
    const links = item.kind === 'group' ? item.children : [item];
    const match = links.find((link) => hasAllPermissions(link.permissions));
    if (match) {
      return match.route;
    }
  }
  return '/security';
}
