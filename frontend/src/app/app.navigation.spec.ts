import {
  APP_NAVIGATION,
  NavigationItem,
  NavigationLink,
  ROUTE_ACCESS,
  defaultLandingRoute,
  filterNavigationTree,
  findNavigationGroupLabel,
  flattenNavigationLinks,
  isRouteActive,
} from './app.navigation';
import { routes } from './app.routes';

function navigationLinks(): readonly NavigationLink[] {
  return flattenNavigationLinks(APP_NAVIGATION);
}

describe('application navigation', () => {
  it('uses unique navigation ids and routes across grouped and direct entries', () => {
    const items: NavigationItem[] = [];
    for (const item of APP_NAVIGATION) {
      items.push(item, ...(item.kind === 'group' ? item.children : []));
    }
    const links = navigationLinks();

    expect(
      APP_NAVIGATION.map((item) => ({ kind: item.kind, id: item.id, label: item.label })),
    ).toEqual([
      { kind: 'group', id: 'organization', label: '组织与成员' },
      { kind: 'group', id: 'access-control', label: '角色与权限' },
      { kind: 'link', id: 'audit-logs', label: '审计日志' },
    ]);
    expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
    expect(new Set(links.map((item) => item.route)).size).toBe(links.length);
  });

  it('shares route access requirements with every navigation entry', () => {
    const accessByRoute = new Map<string, readonly string[]>([
      ['/permissions', ROUTE_ACCESS.permissionDirectory],
      ['/users', ROUTE_ACCESS.users],
      ['/departments', ROUTE_ACCESS.departments],
      ['/roles', ROUTE_ACCESS.roles],
      ['/role-permissions', ROUTE_ACCESS.rolePermissions],
      ['/audit-logs', ROUTE_ACCESS.auditLogs],
    ]);

    for (const item of navigationLinks()) {
      expect(item.permissions).toBe(accessByRoute.get(item.route));
      expect(item.permissions.length).toBeGreaterThan(0);
    }
  });

  it('uses the navigation access requirements on protected routes', () => {
    const protectedRoutes = routes.find((route) => route.path === '')?.children ?? [];

    for (const item of navigationLinks()) {
      const route = protectedRoutes.find((candidate) => candidate.path === item.route.slice(1));
      expect(route?.data?.['permissions']).toBe(item.permissions);
    }
  });

  it('filters grouped navigation by child permissions and hides empty groups', () => {
    const allow = (granted: readonly string[]) => (required: readonly string[]) =>
      required.every((code) => granted.includes(code));

    const onlyUsers = filterNavigationTree(APP_NAVIGATION, allow(['user:directory:read']));
    expect(onlyUsers).toHaveLength(1);
    expect(onlyUsers[0].kind).toBe('group');
    if (onlyUsers[0].kind === 'group') {
      expect(onlyUsers[0].id).toBe('organization');
      expect(onlyUsers[0].children.map((child) => child.id)).toEqual(['users']);
    }

    const onlyAudit = filterNavigationTree(APP_NAVIGATION, allow(['audit:logs:read']));
    expect(onlyAudit.map((item) => item.id)).toEqual(['audit-logs']);

    expect(filterNavigationTree(APP_NAVIGATION, allow([]))).toEqual([]);
  });

  it('resolves active routes and parent group labels from navigation data', () => {
    expect(isRouteActive('/users?page=1#top', '/users')).toBe(true);
    expect(isRouteActive('/users/42', '/users')).toBe(true);
    expect(isRouteActive('/users-extra', '/users')).toBe(false);

    expect(findNavigationGroupLabel('/users?page=1')).toBe('组织与成员');
    expect(findNavigationGroupLabel('/departments')).toBe('组织与成员');
    expect(findNavigationGroupLabel('/roles')).toBe('角色与权限');
    expect(findNavigationGroupLabel('/permissions')).toBe('角色与权限');
    expect(findNavigationGroupLabel('/role-permissions')).toBe('角色与权限');
    expect(findNavigationGroupLabel('/audit-logs')).toBe('');
    expect(findNavigationGroupLabel('/security')).toBe('');
    expect(findNavigationGroupLabel('/login')).toBe('');
  });

  it('falls back to group icons when flattening links without child icons', () => {
    const custom: readonly NavigationItem[] = [
      {
        kind: 'group',
        id: 'custom',
        label: '自定义',
        icon: 'folder',
        children: [
          {
            kind: 'link',
            id: 'child',
            label: '子项',
            route: '/custom',
            permissions: ['custom:read'],
          },
        ],
      },
    ];
    expect(flattenNavigationLinks(custom)[0].icon).toBe('folder');
  });

  it('resolves the default landing route from granted permissions with security fallback', () => {
    const allow = (granted: readonly string[]) => (required: readonly string[]) =>
      required.every((code) => granted.includes(code));

    expect(defaultLandingRoute(allow(['user:directory:read', 'permission:directory:read']))).toBe(
      '/permissions',
    );
    expect(defaultLandingRoute(allow(['user:directory:read']))).toBe('/users');
    expect(defaultLandingRoute(allow(['audit:logs:read']))).toBe('/audit-logs');
    expect(defaultLandingRoute(allow([]))).toBe('/security');
  });
});
