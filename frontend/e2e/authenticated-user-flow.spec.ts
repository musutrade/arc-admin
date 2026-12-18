import { expect, test, type Page } from '@playwright/test';
import type {
  ChangePasswordRequest,
  CreateUserRequest,
  RoleResponse as ApiRole,
  StepUpRequest,
  UpdateRoleRequest,
  UpdateUserRequest,
  UserResponse as ApiUser,
} from '../src/app/generated/api/models';

const administrator: ApiUser = {
  id: 1,
  username: 'admin',
  displayName: '管理员',
  email: 'admin@example.test',
  departmentId: 1,
  status: 'active',
  roles: ['超级管理员'],
  mfaEnabled: true,
  mfaMethods: ['totp'],
  lastLoginAt: '2026-08-01T00:00:00Z',
  createdAt: '2026-08-01T00:00:00Z',
};

const permissions = [
  'dashboard:analytics:read',
  'organization:department:read',
  'permission:directory:read',
  'role:directory:read',
  'role:permissions:write',
  'role:write',
  'user:admin:deactivate',
  'user:admin:reset_password',
  'user:directory:read',
  'user:roles:write',
  'user:super_admin:grant',
  'user:write',
  'audit:logs:read',
];

let roles: ApiRole[] = [
  {
    id: 1,
    code: 'super_admin',
    name: '超级管理员',
    category: '系统核心',
    icon: 'shield',
    color: 'primary',
    description: '拥有所有系统权限',
    dataScope: 'all',
    isActive: true,
    members: 1,
    permissionGroupIds: [1],
  },
  {
    id: 2,
    code: 'viewer',
    name: '查看者',
    category: '只读',
    icon: 'visibility',
    color: 'success',
    description: '仅可查看系统内容',
    dataScope: 'self',
    isActive: true,
    members: 0,
    permissionGroupIds: [1],
  },
  {
    id: 3,
    code: 'operator',
    name: '运营专员',
    category: '业务',
    icon: 'work',
    color: 'warning',
    description: '管理日常业务运营',
    dataScope: 'department',
    isActive: true,
    members: 0,
    permissionGroupIds: [1],
  },
];

test('logs in, uses permission-aware navigation, and creates a user', async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  if (process.env['VISUAL_REVIEW']) await page.emulateMedia({ reducedMotion: 'reduce' });
  let users: ApiUser[] = [administrator];
  let createdRequest: Record<string, unknown> | null = null;
  let passwordChangeRequest: ChangePasswordRequest | null = null;
  const stepUpRequests: StepUpRequest[] = [];
  let roleStatusUpdateRequest: UpdateRoleRequest | null = null;
  let statusUpdateRequest: UpdateUserRequest | null = null;
  let roleAssignRequest: { userId: number; roleIds: number[]; stepUpToken: string | null } | null =
    null;

  await page.route('**/config.js', async (route) => {
    await route.fulfill({
      contentType: 'application/javascript',
      body: `window.__ARC_ADMIN_CONFIG__ = {
        appName: '股票分析系统',
        appShortName: '投研平台',
        appSlug: 'stock-analysis',
        apiBaseUrl: '/api/v1',
        themeStorageKey: 'stock-analysis-theme'
      };`,
    });
  });

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/v1/auth/login') {
      await route.fulfill({
        json: {
          status: 'authenticated',
          expiresAt: '2026-08-01T08:00:00Z',
          user: administrator,
          methods: [],
          recoveryCodes: [],
        },
      });
    } else if (path === '/api/v1/auth/me') {
      await route.fulfill({ json: administrator });
    } else if (path === '/api/v1/auth/me/permissions') {
      await route.fulfill({ json: { codes: permissions } });
    } else if (path === '/api/v1/auth/me/mfa') {
      await route.fulfill({
        json: {
          passkeys: [],
          recoveryCodesRemaining: 10,
          required: false,
          totpEnabled: true,
        },
      });
    } else if (path === '/api/v1/auth/me/module-unlocks' && request.method() === 'POST') {
      const payload = request.postDataJSON() as { module: string };
      await route.fulfill({
        json: {
          module: payload.module,
          unlocked: true,
          expiresAt: '2026-08-01T00:05:00Z',
        },
      });
    } else if (/^\/api\/v1\/auth\/me\/module-unlocks\/(users|roles)$/.test(path)) {
      const module = path.split('/').at(-1);
      await route.fulfill({
        json: {
          module,
          unlocked: request.method() === 'GET' ? false : true,
          expiresAt: request.method() === 'GET' ? null : '2026-08-01T00:05:00Z',
        },
      });
    } else if (path === '/api/v1/auth/logout') {
      await route.fulfill({ status: 204 });
    } else if (path === '/api/v1/auth/me/step-up' && request.method() === 'POST') {
      const payload = request.postDataJSON() as StepUpRequest;
      stepUpRequests.push(payload);
      if (payload.totpCode === '000000') {
        await route.fulfill({
          status: 422,
          json: {
            error: {
              code: 'VALIDATION_ERROR',
              message: '身份验证器验证码不正确',
              traceId: 'step-up-validation',
            },
          },
        });
      } else {
        await route.fulfill({
          json: { token: 'step-up-token', expiresAt: '2026-08-01T00:05:00Z' },
        });
      }
    } else if (path === '/api/v1/departments') {
      await route.fulfill({
        json: [
          {
            id: 1,
            organizationId: 1,
            parentId: null,
            code: 'headquarters',
            name: '总部',
            status: 'active',
            depth: 0,
            memberCount: 1,
            childCount: 0,
            createdAt: '2026-08-01T00:00:00Z',
            updatedAt: '2026-08-01T00:00:00Z',
          },
        ],
      });
    } else if (path === '/api/v1/auth/me/password' && request.method() === 'PUT') {
      passwordChangeRequest = request.postDataJSON() as ChangePasswordRequest;
      await route.fulfill({ status: 204 });
    } else if (path === '/api/v1/permissions/groups') {
      await route.fulfill({
        json: [
          {
            id: 1,
            code: 'user-management',
            name: '用户管理',
            icon: 'group',
            permissions: [
              {
                id: 1,
                code: 'user:directory:read',
                name: '查看用户目录',
                type: 'menu',
                description: '查看用户列表和基础资料',
              },
              {
                id: 2,
                code: 'user:write',
                name: '维护用户',
                type: 'button',
                description: '创建和编辑用户',
              },
              {
                id: 3,
                code: 'user:api:read',
                name: '读取用户接口',
                type: 'api',
                description: '调用用户查询接口',
              },
            ],
          },
        ],
      });
    } else if (path === '/api/v1/dashboard/stats') {
      const mfaEnabledUsers = users.filter((user) => user.mfaEnabled).length;
      const suspendedUsers = users.filter((user) => user.status === 'suspended').length;
      const activeUsers = users.filter((user) => user.status === 'active').length;
      await route.fulfill({
        json: {
          totalUsers: users.length,
          activeUsers,
          totalRoles: 2,
          totalPermissions: 9,
          suspendedUsers,
          mfaEnabledUsers,
          activeUsers30d: users.length,
          previousActiveUsers30d: 1,
          activeUsers30dChangePercent: users.length > 1 ? 100 : 0,
          dailyActiveTrend: [
            { date: '2026-08-03', count: 1 },
            { date: '2026-08-04', count: users.length },
          ],
          newUsers7d: users.length,
          dailyNewUsers: [
            { date: '2026-07-29', count: 0 },
            { date: '2026-07-30', count: 0 },
            { date: '2026-07-31', count: 0 },
            { date: '2026-08-01', count: 1 },
            { date: '2026-08-02', count: 0 },
            { date: '2026-08-03', count: 0 },
            { date: '2026-08-04', count: Math.max(0, users.length - 1) },
          ],
        },
      });
    } else if (path === '/api/v1/audit-logs') {
      await route.fulfill({
        json: {
          items: [
            {
              id: 1,
              actorUserId: 1,
              actorUsername: 'admin',
              action: 'user.roles.update',
              targetType: 'user',
              targetId: 2,
              details: { roleIds: [2] },
              traceId: 'audit-trace-e2e',
              createdAt: '2026-08-08T00:00:00Z',
            },
          ],
          total: 1,
          page: 1,
          pageSize: 20,
        },
      });
    } else if (path === '/api/v1/roles') {
      await route.fulfill({ json: roles });
    } else if (/^\/api\/v1\/roles\/\d+$/.test(path) && request.method() === 'PUT') {
      const roleId = Number(path.split('/').at(-1));
      const payload = request.postDataJSON() as UpdateRoleRequest;
      roleStatusUpdateRequest = payload;
      roles = roles.map((role) =>
        role.id === roleId ? { ...role, isActive: payload.isActive ?? role.isActive } : role,
      );
      await route.fulfill({ json: roles.find((role) => role.id === roleId) });
    } else if (path === '/api/v1/users' && request.method() === 'POST') {
      const payload = request.postDataJSON() as CreateUserRequest;
      createdRequest = payload as unknown as Record<string, unknown>;
      const created: ApiUser = {
        id: 2,
        username: payload.username,
        displayName: payload.displayName,
        email: payload.email ?? null,
        departmentId: payload.departmentId ?? null,
        status: payload.status ?? 'active',
        roles: ['查看者'],
        mfaEnabled: false,
        mfaMethods: [],
        lastLoginAt: null,
        createdAt: '2026-08-04T00:00:00Z',
      };
      users = [...users, created];
      roles = roles.map((role) => (role.id === 2 ? { ...role, members: role.members + 1 } : role));
      await route.fulfill({ status: 201, json: created });
    } else if (/^\/api\/v1\/users\/\d+\/roles$/.test(path) && request.method() === 'PUT') {
      const userId = Number(path.split('/').at(-2));
      const payload = request.postDataJSON() as { roleIds: number[] };
      roleAssignRequest = {
        userId,
        roleIds: payload.roleIds,
        stepUpToken: request.headers()['x-step-up-token'] ?? null,
      };
      const assignedNames = roles
        .filter((role) => payload.roleIds.includes(role.id))
        .map((role) => role.name);
      users = users.map((user) => (user.id === userId ? { ...user, roles: assignedNames } : user));
      roles = roles.map((role) => ({
        ...role,
        members: users.filter((user) => user.roles.includes(role.name)).length,
      }));
      await route.fulfill({ status: 204 });
    } else if (/^\/api\/v1\/users\/\d+$/.test(path) && request.method() === 'PUT') {
      const userId = Number(path.split('/').at(-1));
      const payload = request.postDataJSON() as UpdateUserRequest;
      statusUpdateRequest = payload;
      users = users.map((user) =>
        user.id === userId ? { ...user, status: payload.status ?? user.status } : user,
      );
      await route.fulfill({ json: users.find((user) => user.id === userId) });
    } else if (path === '/api/v1/users') {
      await route.fulfill({
        json: {
          items: users,
          total: users.length,
          page: 1,
          pageSize: 10,
          roleOptions: ['超级管理员', '查看者'],
        },
      });
    } else {
      await route.fulfill({
        status: 404,
        json: { error: { code: 'NOT_FOUND', message: path } },
      });
    }
  });

  const settlePageAnimation = async () => {
    const pageSurface = page.locator('.page').first();
    await pageSurface.evaluate(async (element) => {
      await Promise.allSettled(
        element.getAnimations({ subtree: true }).map((animation) => animation.finished),
      );
    });
  };

  await page.goto('/login');
  await expect(page).toHaveTitle('股票分析系统');
  await expect(page.locator('html')).toHaveAttribute('data-app-slug', 'stock-analysis');
  await expect(page.locator('.login-header p')).toContainText('股票分析系统');
  if (process.env['VISUAL_REVIEW']) {
    await page.locator('.login-card').evaluate(async (element) => {
      await Promise.allSettled(
        element.getAnimations({ subtree: true }).map((animation) => animation.finished),
      );
    });
    await page.screenshot({
      scale: 'css',
      animations: 'disabled',
      path: testInfo.outputPath('login.png'),
      fullPage: true,
    });
  }
  await page.getByLabel('用户名').fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('safe-password');
  await page.getByRole('button', { name: '登录' }).click();
  await expect(page.getByRole('heading', { name: '权限目录' })).toBeVisible();
  await expect(page.getByRole('table', { name: '权限目录列表' })).toBeVisible();
  await expect(page.locator('.sidebar .logo')).toHaveAttribute('alt', '投研平台');
  await expect(page.locator('.topbar-title')).toHaveText('股票分析系统');
  if (process.env['VISUAL_REVIEW']) {
    await settlePageAnimation();
    await page.screenshot({
      scale: 'css',
      animations: 'disabled',
      path: testInfo.outputPath('permissions.png'),
      fullPage: true,
    });
  }
  const skipLink = page.getByRole('link', { name: '跳到主要内容' });
  await skipLink.focus();
  await expect(skipLink).toBeFocused();
  await expect(skipLink).toBeVisible();
  await skipLink.press('Enter');
  await expect(page.locator('#main-content')).toBeFocused();

  await expect(page.getByRole('link', { name: '成员', exact: true })).toBeVisible();
  await page.keyboard.press('Control+k');
  const searchDialog = page.getByRole('dialog', { name: '快速跳转' });
  await expect(searchDialog.getByRole('combobox')).toBeFocused();
  await searchDialog.getByRole('combobox').fill('admin');
  await expect(searchDialog.getByRole('option', { name: /管理员/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(searchDialog).toBeHidden();
  await page.getByRole('button', { name: '账户菜单' }).click();
  await expect(page.getByRole('menuitem', { name: '修改密码' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: '退出登录' })).toBeVisible();
  if (process.env['VISUAL_REVIEW']) {
    await page.screenshot({
      scale: 'css',
      animations: 'disabled',
      path: testInfo.outputPath('account-menu.png'),
    });
  }
  await page.getByRole('menuitem', { name: '修改密码' }).click();

  const completeStepUp = async (title: string) => {
    const stepUpDialog = page.locator('mat-dialog-container');
    await expect(stepUpDialog.getByRole('heading', { name: title })).toBeVisible();
    await stepUpDialog.getByLabel('当前密码').fill('safe-password');
    await stepUpDialog.getByLabel('身份验证器验证码').fill('123456');
    await stepUpDialog.getByRole('button', { name: '继续' }).click();
    await expect(stepUpDialog).toBeHidden();
  };

  const changePasswordDialog = page.locator('mat-dialog-container');
  await expect(changePasswordDialog.getByRole('heading', { name: '修改密码' })).toBeVisible();
  await expect(changePasswordDialog).not.toHaveClass(/\bmdc-dialog--opening\b/);
  const currentPassword = changePasswordDialog.locator('#current-password');
  const newPassword = changePasswordDialog.locator('#new-password');
  const confirmPassword = changePasswordDialog.locator('#confirm-password');
  const totpCode = changePasswordDialog.locator('#totp-code');
  await expect(currentPassword).toBeFocused();
  await currentPassword.fill('safe-password');
  await newPassword.fill('updated-safe-password');
  await confirmPassword.fill('different-password');
  await confirmPassword.blur();
  await expect(changePasswordDialog.getByText('两次输入的新密码不一致')).toBeVisible();
  await confirmPassword.fill('updated-safe-password');
  await confirmPassword.blur();
  await expect(changePasswordDialog.getByText('两次输入的新密码不一致')).toBeHidden();
  await totpCode.fill('000000');
  await totpCode.blur();
  const savePassword = changePasswordDialog.getByRole('button', { name: '保存修改' });
  await expect(savePassword).toBeEnabled({ timeout: 10_000 });

  if (process.env['VISUAL_REVIEW']) {
    await page.screenshot({
      scale: 'css',
      animations: 'disabled',
      path: testInfo.outputPath('change-password-dialog.png'),
    });
  }

  const rejectedStepUp = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/v1/auth/me/step-up' && response.status() === 422,
  );
  await savePassword.click();
  await rejectedStepUp;
  await expect(changePasswordDialog.getByText('身份验证器验证码不正确')).toBeVisible();
  await expect(changePasswordDialog).toBeVisible();
  await expect(page).not.toHaveURL(/\/login$/);
  expect(passwordChangeRequest).toBeNull();
  await totpCode.fill('123456');
  await savePassword.click();
  await expect(changePasswordDialog).toBeHidden();
  expect(passwordChangeRequest).toEqual({
    currentPassword: 'safe-password',
    newPassword: 'updated-safe-password',
  });
  await expect(page.getByText('密码修改成功，请重新登录', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole('button', { name: '关闭' }).click();
  await page.getByLabel('用户名').fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('updated-safe-password');
  await page.getByRole('button', { name: '登录' }).click();
  await expect(page.getByRole('heading', { name: '权限目录' })).toBeVisible();

  const mobileMenu = page.getByRole('button', { name: '更多', exact: true });
  if (await mobileMenu.isVisible()) {
    await mobileMenu.click();
    await expect(mobileMenu).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(mobileMenu).toHaveAttribute('aria-expanded', 'false');
    await expect(mobileMenu).toBeFocused();
    await mobileMenu.click();
    await page.getByRole('menuitem', { name: '审计日志' }).click();
  } else {
    await page.getByRole('link', { name: '审计日志' }).click();
  }
  await expect(page.getByRole('heading', { name: '审计日志' })).toBeVisible();
  const auditList =
    page.viewportSize()!.width < 800
      ? page.locator('.audit-mobile-list')
      : page.getByRole('table', { name: '审计日志列表' });
  await expect(auditList.getByText('变更用户角色', { exact: true })).toBeVisible();
  await expect(auditList.getByText('用户 #2', { exact: true })).toBeVisible();
  await expect(auditList.getByText('audit-trace-e2e', { exact: true })).toBeVisible();
  const copyTraceId = auditList.getByRole('button', { name: '复制追踪号 audit-trace-e2e' });
  await copyTraceId.click();
  await expect(auditList.getByRole('button', { name: '已复制' })).toBeVisible();
  if (process.env['VISUAL_REVIEW']) {
    await page.screenshot({
      scale: 'css',
      animations: 'disabled',
      path: testInfo.outputPath('audit-logs.png'),
      fullPage: true,
    });
  }
  await page.getByRole('link', { name: '部门管理' }).click();
  await expect(page.getByRole('heading', { name: '部门管理' })).toBeVisible();
  await expect(page.getByRole('searchbox', { name: '搜索部门名称或编码' })).toBeVisible();
  await expect(page.getByRole('tablist', { name: '按状态筛选部门' })).toBeVisible();
  await expect(page.getByRole('table', { name: '组织部门列表' })).toBeVisible();
  await expect(page.getByRole('region', { name: '部门概览' })).toContainText('部门总数');
  if (process.env['VISUAL_REVIEW']) {
    await settlePageAnimation();
    await page.screenshot({
      scale: 'css',
      animations: 'disabled',
      path: testInfo.outputPath('departments.png'),
      fullPage: true,
    });
  }
  await page.getByRole('link', { name: '成员', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^成员/, level: 1 })).toBeVisible();
  await expect(page.getByRole('searchbox', { name: '按用户名或邮箱搜索用户' })).toBeVisible();
  await page.keyboard.press('/');
  await expect(page.getByRole('searchbox', { name: '按用户名或邮箱搜索用户' })).toBeFocused();
  await page.getByRole('button', { name: '筛选与排序' }).click();
  await expect(page.getByRole('combobox', { name: '按角色筛选用户' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: '按二次验证状态筛选用户' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: '按创建时间或姓名排序用户' })).toBeVisible();
  await page.getByRole('button', { name: '筛选与排序' }).click();
  await expect(page.getByRole('tablist', { name: '按状态筛选用户' })).toBeVisible();
  await page.getByRole('button', { name: '批量操作', exact: true }).click();
  await expect(page.getByRole('table', { name: '系统用户列表' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: '选择当前页全部可操作用户' })).toBeVisible();
  await page.getByRole('button', { name: '退出批量操作' }).click();
  const administratorRow = page.getByRole('row').filter({ hasText: '管理员' });
  await expect(administratorRow).toContainText('2026-08-01 08:00');
  if (await mobileMenu.isVisible()) {
    await expect(administratorRow.getByText('admin@example.test')).toBeVisible();
    await expect(administratorRow.getByText('超级管理员')).toBeVisible();
    await expect(administratorRow.getByText('启用', { exact: true })).toBeVisible();
    await expect
      .poll(() => page.locator('.table-scroll').evaluate((el) => el.scrollWidth <= el.clientWidth))
      .toBe(true);
  }
  const memberDetail = page.locator('app-member-panel aside');
  const openMember = administratorRow.getByRole('button', { name: '查看成员详情 管理员' });
  await openMember.click();
  await expect(memberDetail).toBeVisible();
  await expect(memberDetail.getByRole('button', { name: '暂停账号 管理员' })).toHaveCount(0);
  await expect(memberDetail.getByRole('button', { name: '更多操作' })).toHaveCount(0);
  await expect(memberDetail.getByRole('button', { name: '保存更改 管理员' })).toBeVisible();
  await expect(memberDetail.getByRole('button', { name: '重置用户密码 管理员' })).toBeVisible();
  await expect(page).toHaveURL(/member=1/);
  await page.keyboard.press('Escape');
  await expect(memberDetail).toBeHidden();
  await expect(openMember).toBeFocused();
  await page.getByRole('button', { name: '新增成员' }).click();

  const dialog = page.getByRole('dialog');
  const editor = dialog.locator('.editor-dialog');
  await expect(dialog).toBeVisible();
  await dialog.evaluate(async (element) => {
    await Promise.allSettled(
      element.getAnimations({ subtree: true }).map((animation) => animation.finished),
    );
  });
  const dialogBox = await dialog.boundingBox();
  const viewport = page.viewportSize();
  expect(dialogBox).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(dialogBox!.width).toBeLessThanOrEqual(viewport!.width - 16);
  expect(dialogBox!.height).toBeLessThanOrEqual(viewport!.height - 16);
  await expect
    .poll(() => editor.evaluate((element) => element.scrollWidth <= element.clientWidth))
    .toBe(true);
  if (viewport!.width >= 800) {
    expect(dialogBox!.width).toBeGreaterThanOrEqual(720);
  }

  if (process.env['VISUAL_REVIEW']) {
    await page.screenshot({
      scale: 'css',
      animations: 'disabled',
      path: testInfo.outputPath('add-user-dialog.png'),
      fullPage: true,
    });
  }

  await dialog.getByLabel('用户名', { exact: true }).fill('new_user');
  await dialog.getByLabel('密码', { exact: true }).fill('new-user-password');
  await dialog.getByLabel('显示名称', { exact: true }).fill('新用户');
  await dialog.getByLabel('邮箱', { exact: true }).fill('new.user@example.test');
  await dialog.getByRole('checkbox', { name: /查看者/ }).check();
  await dialog.getByRole('button', { name: '保存用户' }).click();
  await completeStepUp('敏感操作需要再认证');

  await expect(page.getByText('新用户', { exact: true })).toBeVisible();
  expect(createdRequest).toMatchObject({
    username: 'new_user',
    displayName: '新用户',
    roleIds: [2],
  });
  const snackBar = page.locator('mat-snack-bar-container');
  await expect(snackBar).toBeVisible();
  await snackBar.evaluate(async (element) => {
    await Promise.allSettled(
      element.getAnimations({ subtree: true }).map(({ finished }) => finished),
    );
  });
  await expect
    .poll(() =>
      snackBar
        .locator('.mdc-snackbar__surface')
        .evaluate((element) => getComputedStyle(element).backgroundColor),
    )
    .not.toBe('rgba(0, 0, 0, 0)');
  const snackBarBox = await snackBar.boundingBox();
  expect(snackBarBox).not.toBeNull();
  expect(snackBarBox!.y).toBeGreaterThanOrEqual(64);
  expect(snackBarBox!.width).toBeLessThanOrEqual(viewport!.width - 16);
  expect(snackBarBox!.x + snackBarBox!.width / 2).toBeCloseTo(viewport!.width / 2, 0);

  if (process.env['VISUAL_REVIEW']) {
    await page.screenshot({
      scale: 'css',
      animations: 'disabled',
      path: testInfo.outputPath('users-snackbar.png'),
      fullPage: true,
    });
  }

  const closeSnackBar = snackBar.getByRole('button', { name: '关闭' });
  if (await closeSnackBar.isVisible()) {
    await closeSnackBar.click();
    await expect(snackBar).toBeHidden();
  }

  const createdUserRow = page.getByRole('row').filter({ hasText: '新用户' });
  await createdUserRow.getByRole('button', { name: '查看成员详情 新用户' }).click();
  await memberDetail.getByRole('button', { name: '添加或调整成员角色' }).click();
  await memberDetail.getByRole('checkbox', { name: /运营专员/ }).check();
  const roleAssignResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      /\/api\/v1\/users\/2\/roles$/.test(new URL(response.url()).pathname) &&
      response.status() === 204,
  );
  await memberDetail.getByRole('button', { name: '保存更改 新用户' }).click();
  await completeStepUp('角色分配需要再认证');
  await roleAssignResponse;
  await expect(createdUserRow).toContainText('运营专员');
  await expect(memberDetail.locator('app-role-chip', { hasText: '运营专员' })).toBeVisible();
  await expect(memberDetail.getByRole('button', { name: '保存更改 新用户' })).toBeDisabled();
  expect(roleAssignRequest).toEqual({
    userId: 2,
    roleIds: [2, 3],
    stepUpToken: 'step-up-token',
  });
  expect(stepUpRequests.at(-1)?.scope).toBe('users.roles.write');
  const roleUpdateSnackBar = page.locator('mat-snack-bar-container');
  await expect(roleUpdateSnackBar).toContainText('已更新 新用户');
  await roleUpdateSnackBar.getByRole('button', { name: '关闭' }).click();
  await expect(roleUpdateSnackBar).toBeHidden();

  await memberDetail.getByRole('button', { name: '暂停账号 新用户' }).click();
  const deactivateDialog = page.locator('mat-dialog-container');
  await expect(deactivateDialog.getByRole('heading', { name: '暂停账号' })).toBeVisible();
  await deactivateDialog.evaluate(async (element) => {
    await Promise.allSettled(
      element.getAnimations({ subtree: true }).map((animation) => animation.finished),
    );
  });
  if (process.env['VISUAL_REVIEW']) {
    await page.screenshot({
      scale: 'css',
      animations: 'disabled',
      path: testInfo.outputPath('deactivate-user-dialog.png'),
    });
  }
  await deactivateDialog.getByRole('button', { name: '暂停账号' }).click();
  await completeStepUp('敏感操作需要再认证');
  await expect(createdUserRow.getByText('已暂停', { exact: true })).toBeVisible();
  expect(statusUpdateRequest).toEqual({ status: 'suspended' });
  await expect(memberDetail.getByRole('button', { name: '启用账号 新用户' })).toBeVisible();

  const statusSnackBar = page.locator('mat-snack-bar-container');
  await expect(statusSnackBar).toContainText('已暂停 新用户');
  await statusSnackBar.getByRole('button', { name: '关闭' }).click();
  await expect(statusSnackBar).toBeHidden();
  await memberDetail.getByRole('button', { name: '关闭成员详情' }).click();

  const rootToken = (name: string) =>
    page.evaluate((tokenName) => {
      return getComputedStyle(document.documentElement).getPropertyValue(tokenName).trim();
    }, name);

  await expect.poll(() => rootToken('--ui-color-surface-page')).toBe('#faf6f2');
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
    )
    .toBe(true);

  if (process.env['VISUAL_REVIEW']) {
    await page.screenshot({
      scale: 'css',
      animations: 'disabled',
      path: testInfo.outputPath('users-light.png'),
      fullPage: true,
    });
  }

  await page.getByRole('button', { name: '切换到暗色模式' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('stock-analysis-theme')))
    .toBe('dark');
  await expect.poll(() => rootToken('--ui-color-surface-page')).toBe('#0d0a08');

  if (process.env['VISUAL_REVIEW']) {
    await page.screenshot({
      scale: 'css',
      animations: 'disabled',
      path: testInfo.outputPath('users-dark.png'),
      fullPage: true,
    });
  }

  await page.getByRole('button', { name: '切换到亮色模式' }).click();
  await expect.poll(() => rootToken('--ui-color-surface-page')).toBe('#faf6f2');
  await page.getByRole('link', { name: '角色管理' }).click();
  await expect(page.getByRole('heading', { name: '角色管理' })).toBeVisible();

  const gridViewButton = page.getByRole('button', { name: '卡片视图' });
  const listViewButton = page.getByRole('button', { name: '列表视图' });
  await expect(gridViewButton).toHaveAttribute('aria-pressed', 'true');
  await expect(listViewButton).toHaveAttribute('aria-pressed', 'false');

  const viewerCard = page.locator('.role-card').filter({ hasText: '查看者' });
  const superAdminCard = page.locator('.role-card').filter({ hasText: '超级管理员' });
  await expect(viewerCard.getByText('启用', { exact: true })).toBeVisible();
  await expect(viewerCard).toContainText('1 名成员');
  await expect(superAdminCard.getByRole('button', { name: '停用角色 超级管理员' })).toHaveCount(0);

  await viewerCard.getByRole('button', { name: '更多操作 查看者' }).click();
  await page.getByRole('menuitem', { name: '停用角色 查看者' }).click();
  const deactivateRoleDialog = page.locator('mat-dialog-container');
  await expect(deactivateRoleDialog.getByRole('heading', { name: '停用角色' })).toBeVisible();
  await expect(deactivateRoleDialog).toContainText('1 名成员');
  await expect(deactivateRoleDialog).toContainText('成员将立即失去该角色授予的权限');
  await expect(deactivateRoleDialog).toContainText('可能立即失去后续管理权限');
  await deactivateRoleDialog.evaluate(async (element) => {
    await Promise.allSettled(
      element.getAnimations({ subtree: true }).map((animation) => animation.finished),
    );
  });
  if (process.env['VISUAL_REVIEW']) {
    await page.screenshot({
      scale: 'css',
      animations: 'disabled',
      path: testInfo.outputPath('deactivate-role-dialog.png'),
      fullPage: true,
    });
  }
  await deactivateRoleDialog.getByRole('button', { name: '停用角色' }).click();
  await completeStepUp('敏感操作需要再认证');
  await expect(deactivateRoleDialog).toBeHidden();
  await expect(viewerCard.getByText('停用', { exact: true })).toBeVisible();
  expect(roleStatusUpdateRequest).toEqual({ isActive: false });

  const roleSnackBar = page.locator('mat-snack-bar-container');
  await expect(roleSnackBar).toContainText('已停用 查看者');
  await roleSnackBar.getByRole('button', { name: '关闭' }).click();
  await expect(roleSnackBar).toBeHidden();
  if (process.env['VISUAL_REVIEW']) {
    await page.screenshot({
      scale: 'css',
      animations: 'disabled',
      path: testInfo.outputPath('roles-grid-inactive.png'),
      fullPage: true,
    });
  }

  await listViewButton.click();
  await expect(gridViewButton).toHaveAttribute('aria-pressed', 'false');
  await expect(listViewButton).toHaveAttribute('aria-pressed', 'true');

  const roleTable = page.locator('.roles-table');
  const roleTableScroll = page.locator('.role-table-scroll');
  await expect(roleTable).toBeVisible();
  await expect(roleTable.getByRole('columnheader', { name: '状态' })).toBeVisible();
  const viewerRow = roleTable.getByRole('row').filter({ hasText: '查看者' });
  await expect(viewerRow).toContainText('viewer');
  await expect(viewerRow.getByText('停用', { exact: true })).toBeVisible();
  await viewerRow.getByRole('button', { name: '启用角色 查看者' }).click();
  const activateRoleDialog = page.locator('mat-dialog-container');
  await expect(activateRoleDialog.getByRole('heading', { name: '启用角色' })).toBeVisible();
  await expect(activateRoleDialog).toContainText('1 名成员将重新获得该角色授予的权限');
  await activateRoleDialog.getByRole('button', { name: '启用角色' }).click();
  await completeStepUp('敏感操作需要再认证');
  await expect(activateRoleDialog).toBeHidden();
  await expect(viewerRow.getByText('启用', { exact: true })).toBeVisible();
  expect(roleStatusUpdateRequest).toEqual({ isActive: true });

  await expect(roleSnackBar).toContainText('已启用 查看者');
  await roleSnackBar.getByRole('button', { name: '关闭' }).click();
  await expect(roleSnackBar).toBeHidden();
  const superAdminRow = roleTable.getByRole('row').filter({ hasText: '超级管理员' });
  await expect(superAdminRow.getByRole('button', { name: '停用角色 超级管理员' })).toHaveCount(0);
  const editViewer = viewerRow.getByRole('button', { name: '编辑角色 查看者' });
  await expect(editViewer).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
    )
    .toBe(true);
  if (viewport!.width < 800) {
    // 窄屏把一行拆成多行，角色资料与操作无需横向滚动即可查看。
    await expect
      .poll(() => roleTableScroll.evaluate((element) => element.scrollWidth <= element.clientWidth))
      .toBe(true);
    await expect(viewerRow.getByText('仅可查看系统内容')).toBeVisible();
    await expect(viewerRow.getByText('仅本人')).toBeVisible();
    await editViewer.scrollIntoViewIfNeeded();
    await expect(editViewer).toBeInViewport({ ratio: 1 });
  }

  if (process.env['VISUAL_REVIEW']) {
    await expect(page.getByText('已创建 新用户', { exact: true })).toBeHidden();
    await page.screenshot({
      scale: 'css',
      animations: 'disabled',
      path: testInfo.outputPath('roles-list-light.png'),
      fullPage: true,
    });
  }

  await editViewer.click();
  const roleDialog = page.locator('mat-dialog-container');
  await expect(roleDialog.getByRole('heading', { name: '编辑角色' })).toBeVisible();
  const iconSelect = roleDialog.getByRole('combobox', { name: '角色图标' });
  await expect(iconSelect).toContainText('只读');
  await iconSelect.click();
  await expect(page.getByRole('option', { name: '管理员', exact: true })).toBeVisible();
  if (process.env['VISUAL_REVIEW']) {
    await page.screenshot({
      scale: 'css',
      animations: 'disabled',
      path: testInfo.outputPath('role-icon-picker.png'),
      fullPage: true,
    });
  }
  await page.getByRole('option', { name: '审核', exact: true }).click();
  await expect(iconSelect).toContainText('审核');
  await roleDialog.getByRole('button', { name: '取消' }).click();

  await page.goto('/role-permissions');
  await expect(page.getByRole('heading', { name: '权限分配' })).toBeVisible();
  await expect(page.getByRole('table', { name: '角色权限分配列表' })).toBeVisible();
  await expect(page.getByRole('button', { name: '编辑权限 查看者' })).toBeVisible();
  if (process.env['VISUAL_REVIEW']) {
    await settlePageAnimation();
    await page.screenshot({
      scale: 'css',
      animations: 'disabled',
      path: testInfo.outputPath('role-permissions.png'),
      fullPage: true,
    });
  }

  await page.getByRole('button', { name: '账户菜单' }).click();
  await page.getByRole('menuitem', { name: '账号安全' }).click();
  await expect(page.getByRole('heading', { name: '账号安全' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '身份验证器已启用' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '通行密钥', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: '恢复码', exact: true })).toBeVisible();
  if (process.env['VISUAL_REVIEW']) {
    await settlePageAnimation();
    await page.screenshot({
      scale: 'css',
      animations: 'disabled',
      path: testInfo.outputPath('security.png'),
      fullPage: true,
    });
  }
});

test('redirects an unauthenticated deep link to login', async ({ page }) => {
  await page.goto('/users');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('button', { name: '登录' })).toBeVisible();
});

test('renders the public error page with one main landmark', async ({ page }, testInfo) => {
  await page.goto('/404');
  await expect(page.getByRole('heading', { name: '页面不存在' })).toBeVisible();
  await expect(page.locator('main')).toHaveCount(1);
  await expect(page.getByRole('button', { name: '返回首页' })).toBeVisible();
  await expect(page.getByRole('button', { name: '返回上一页' })).toBeVisible();
  if (process.env['VISUAL_REVIEW']) {
    await page.locator('.error-content').evaluate(async (element) => {
      await Promise.allSettled(
        element.getAnimations({ subtree: true }).map((animation) => animation.finished),
      );
    });
    await page.screenshot({
      scale: 'css',
      animations: 'disabled',
      path: testInfo.outputPath('error-404.png'),
      fullPage: true,
    });
  }
});

async function setupSidebarTestRoutes(page: Page): Promise<void> {
  const longUsers: ApiUser[] = [
    administrator,
    ...Array.from({ length: 14 }, (_, index): ApiUser => ({
      id: index + 2,
      username: `member_${index + 2}`,
      displayName: `测试成员 ${index + 2}`,
      email: `member${index + 2}@example.test`,
      departmentId: 1,
      status: 'active',
      roles: ['查看者'],
      mfaEnabled: index % 2 === 0,
      mfaMethods: index % 2 === 0 ? ['totp'] : [],
      lastLoginAt: '2026-08-01T00:00:00Z',
      createdAt: '2026-08-01T00:00:00Z',
    })),
  ];

  await page.route('**/config.js', async (route) => {
    await route.fulfill({
      contentType: 'application/javascript',
      body: `window.__ARC_ADMIN_CONFIG__ = {
        appName: '股票分析系统',
        appShortName: '投研平台',
        appSlug: 'stock-analysis',
        apiBaseUrl: '/api/v1',
        themeStorageKey: 'stock-analysis-theme'
      };`,
    });
  });

  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/auth/me') {
      await route.fulfill({ json: administrator });
    } else if (path === '/api/v1/auth/me/permissions') {
      await route.fulfill({ json: { codes: permissions } });
    } else if (path === '/api/v1/permissions/groups') {
      await route.fulfill({ json: [] });
    } else if (path === '/api/v1/users') {
      await route.fulfill({
        json: {
          items: longUsers.slice(0, 10),
          total: longUsers.length,
          page: 1,
          pageSize: 10,
          roleOptions: ['超级管理员', '查看者'],
        },
      });
    } else if (path === '/api/v1/dashboard/stats') {
      await route.fulfill({
        json: {
          totalUsers: longUsers.length,
          activeUsers: longUsers.length,
          totalRoles: 2,
          totalPermissions: 3,
          suspendedUsers: 0,
          mfaEnabledUsers: 8,
          activeUsers30d: longUsers.length,
          previousActiveUsers30d: 10,
          activeUsers30dChangePercent: 50,
          dailyActiveTrend: [{ date: '2026-08-04', count: longUsers.length }],
          newUsers7d: 3,
          dailyNewUsers: [{ date: '2026-08-04', count: 3 }],
        },
      });
    } else if (path === '/api/v1/departments') {
      await route.fulfill({ json: [] });
    } else if (path === '/api/v1/roles') {
      await route.fulfill({ json: roles });
    } else if (path === '/api/v1/audit-logs') {
      await route.fulfill({ json: { items: [], total: 0, page: 1, pageSize: 20 } });
    } else {
      await route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: path } } });
    }
  });
}

test('supports expandable desktop sidebar, grouped menus, preference persistence, and tablet overlay drawer', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === 'mobile-chromium', '桌面与中屏侧边栏交互仅在桌面项目验证');
  await setupSidebarTestRoutes(page);

  const shell = page.locator('.app-shell');
  await page.goto('/permissions');
  await expect(page.getByRole('heading', { name: '权限目录' })).toBeVisible();

  const sidebar = page.locator('aside.sidebar');
  const collapseBtn = page.getByRole('button', { name: '收起侧边栏' });
  await expect(collapseBtn).toHaveAttribute('aria-expanded', 'true');
  await expect(sidebar).toHaveClass(/\bexpanded\b/);
  const expandedBox = await sidebar.boundingBox();
  expect(expandedBox).not.toBeNull();
  expect(expandedBox!.width).toBeGreaterThanOrEqual(220);

  // Expanded state: groups are expanded by default and can collapse/re-expand
  const accessGroupToggle = page.getByRole('button', { name: '角色与权限' });
  await expect(accessGroupToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('link', { name: '权限目录', exact: true })).toBeVisible();
  await accessGroupToggle.click();
  await expect(accessGroupToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(accessGroupToggle).toHaveClass(/\bcollapsed-active\b/);
  await accessGroupToggle.click();
  await expect(accessGroupToggle).toHaveAttribute('aria-expanded', 'true');

  // Collapse to 76px icon rail, persist in localStorage, and survive reload
  await collapseBtn.click();
  const expandBtn = page.getByRole('button', { name: '展开侧边栏' });
  await expect(expandBtn).toHaveAttribute('aria-expanded', 'false');
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('stock-analysis-sidebar-collapsed')))
    .toBe('true');

  await page.reload();
  await expect(page.getByRole('button', { name: '展开侧边栏' })).toBeVisible();
  await expect
    .poll(() =>
      shell.evaluate((el) => parseFloat(getComputedStyle(el).gridTemplateColumns.split(' ')[0])),
    )
    .toBeCloseTo(76, 0);

  // Collapsed state: active group popover shows aria-current="page" and opens rightward (xPosition="after")
  const accessTrigger = page.getByRole('button', { name: '角色与权限' });
  const triggerBox = await accessTrigger.boundingBox();
  await accessTrigger.click();
  const activeMenuItem = page.getByRole('menuitem', { name: '权限目录' });
  await expect(activeMenuItem).toHaveAttribute('aria-current', 'page');
  const menuPanel = page.locator('.mat-mdc-menu-panel');
  await menuPanel.evaluate(async (element) => {
    await Promise.allSettled(
      element.getAnimations({ subtree: true }).map((animation) => animation.finished),
    );
  });
  const menuBox = await menuPanel.boundingBox();
  expect(triggerBox).not.toBeNull();
  expect(menuBox).not.toBeNull();
  expect(menuBox!.x).toBeGreaterThanOrEqual(triggerBox!.x - 2);
  expect(menuBox!.x + menuBox!.width).toBeGreaterThan(triggerBox!.x + triggerBox!.width);
  await page.keyboard.press('Escape');

  // Click another collapsed group icon to open popover menu and navigate to /users
  await page.getByRole('button', { name: '组织与成员' }).click();
  await page.getByRole('menuitem', { name: '成员' }).click();
  await expect(page).toHaveURL(/\/users/);
  await expect(page.getByRole('heading', { name: /^成员/, level: 1 })).toBeVisible();

  // Re-expand desktop sidebar so entering 900px verifies automatic fallback from expanded rail to 76px
  await page.getByRole('button', { name: '展开侧边栏' }).click();
  await expect(page.getByRole('button', { name: '收起侧边栏' })).toBeVisible();
  await expect(sidebar).toHaveClass(/\bexpanded\b/);
  await expect(shell).not.toHaveClass(/\bsidebar-transitioning\b/);

  // Tablet (769px–1024px): fixed 76px rail + overlay drawer with stacked Esc / backdrop / link auto-close
  await page.setViewportSize({ width: 900, height: 800 });
  const tabletExpand = page.getByRole('button', { name: '展开侧边栏' });
  await expect(tabletExpand).toBeVisible();
  await expect
    .poll(() =>
      shell.evaluate((el) => parseFloat(getComputedStyle(el).gridTemplateColumns.split(' ')[0])),
    )
    .toBeCloseTo(76, 0);
  const pageWidthBeforeDrawer = await page
    .locator('.page')
    .evaluate((el) => el.getBoundingClientRect().width);

  await tabletExpand.click();
  await expect(sidebar).toHaveAttribute('role', 'dialog');
  await expect(page.locator('.sidebar-backdrop')).toBeVisible();
  const pageWidthWithDrawer = await page
    .locator('.page')
    .evaluate((el) => el.getBoundingClientRect().width);
  expect(pageWidthWithDrawer).toBeCloseTo(pageWidthBeforeDrawer, 0);

  // Open account menu inside tablet drawer: first Esc closes only menu, second Esc closes drawer & restores focus
  await sidebar.getByRole('button', { name: '账户菜单' }).click();
  await expect(page.getByRole('menuitem', { name: '修改密码' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitem', { name: '修改密码' })).toBeHidden();
  await expect(sidebar).toHaveAttribute('role', 'dialog');
  await expect(page.locator('.sidebar-backdrop')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.locator('.sidebar-backdrop')).toBeHidden();
  await expect(sidebar).not.toHaveAttribute('role', 'dialog');
  await expect(tabletExpand).toBeFocused();

  await tabletExpand.click();
  await page.locator('.sidebar-backdrop').click();
  await expect(page.locator('.sidebar-backdrop')).toBeHidden();

  await tabletExpand.click();
  await page.getByRole('link', { name: '审计日志' }).click();
  await expect(page).toHaveURL(/\/audit-logs/);
  await expect(page.locator('.sidebar-backdrop')).toBeHidden();
});

test('protects desktop table-card width across breakpoints, transitions, resizes, and reduced motion', async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name === 'mobile-chromium',
    '桌面断点宽度保护与动效采样仅在桌面项目验证',
  );
  await setupSidebarTestRoutes(page);

  const shell = page.locator('.app-shell');

  const expectDesktopTableLayout = async () => {
    await expect
      .poll(() =>
        page.evaluate(() => {
          const pageEl = document.querySelector('.page') as HTMLElement | null;
          const cardEl = document.querySelector('.table-card') as HTMLElement | null;
          const theadEl = document.querySelector('.users-table thead') as HTMLElement | null;
          const rowEl = document.querySelector(
            '.users-table tbody tr.member-row',
          ) as HTMLElement | null;
          if (!pageEl || !cardEl || !theadEl || !rowEl) return null;
          return {
            pageWidth: pageEl.getBoundingClientRect().width,
            tableCardClientWidth: cardEl.clientWidth,
            theadHeight: theadEl.getBoundingClientRect().height,
            rowDisplay: getComputedStyle(rowEl).display,
          };
        }),
      )
      .toMatchObject({
        rowDisplay: 'table-row',
      });
    const metrics = await page.evaluate(() => {
      const pageEl = document.querySelector('.page') as HTMLElement;
      const cardEl = document.querySelector('.table-card') as HTMLElement;
      const theadEl = document.querySelector('.users-table thead') as HTMLElement;
      const rowEl = document.querySelector('.users-table tbody tr.member-row') as HTMLElement;
      return {
        pageWidth: pageEl.getBoundingClientRect().width,
        tableCardClientWidth: cardEl.clientWidth,
        theadHeight: theadEl.getBoundingClientRect().height,
        rowDisplay: getComputedStyle(rowEl).display,
      };
    });
    expect(metrics.pageWidth).toBeGreaterThanOrEqual(769);
    expect(metrics.tableCardClientWidth).toBeGreaterThanOrEqual(769);
    expect(metrics.theadHeight).toBeGreaterThan(10);
    expect(metrics.rowDisplay).toBe('table-row');
  };

  const sampleSidebarToggleTransition = async (buttonName: '收起侧边栏' | '展开侧边栏') => {
    const toggleButton = page.getByRole('button', { name: buttonName });
    await expect(toggleButton).toBeVisible();
    await expect(toggleButton).toBeEnabled();
    await expect(shell).not.toHaveClass(/\bsidebar-transitioning\b/);

    const sampling = page.evaluate(
      () =>
        new Promise<{
          sawStateChange: boolean;
          framesAfterToggle: number;
          minPageWidth: number;
          minTableCardClientWidth: number;
          sawNonTableRow: boolean;
        }>((resolve) => {
          const shellEl = document.querySelector('.app-shell') as HTMLElement;
          const pageEl = document.querySelector('.page') as HTMLElement;
          const cardEl = document.querySelector('.table-card') as HTMLElement;
          const rowEl = document.querySelector('.users-table tbody tr.member-row') as HTMLElement;
          const initialExpanded = shellEl.classList.contains('sidebar-expanded');
          let sawStateChange = false;
          let changeAt = 0;
          let framesAfterToggle = 0;
          let minPageWidth = Infinity;
          let minTableCardClientWidth = Infinity;
          let sawNonTableRow = false;
          const startedAt = performance.now();
          const tick = () => {
            const now = performance.now();
            if (
              !sawStateChange &&
              shellEl.classList.contains('sidebar-expanded') !== initialExpanded
            ) {
              sawStateChange = true;
              changeAt = now;
            }
            if (sawStateChange) {
              framesAfterToggle += 1;
              minPageWidth = Math.min(minPageWidth, pageEl.getBoundingClientRect().width);
              minTableCardClientWidth = Math.min(minTableCardClientWidth, cardEl.clientWidth);
              if (getComputedStyle(rowEl).display !== 'table-row') {
                sawNonTableRow = true;
              }
            }
            const doneAfterChange = sawStateChange && now - changeAt >= 260;
            const timedOut = now - startedAt >= 1500;
            if (doneAfterChange || timedOut) {
              resolve({
                sawStateChange,
                framesAfterToggle,
                minPageWidth,
                minTableCardClientWidth,
                sawNonTableRow,
              });
            } else {
              requestAnimationFrame(tick);
            }
          };
          requestAnimationFrame(tick);
        }),
    );
    await toggleButton.click();
    const result = await sampling;
    await expect(shell).not.toHaveClass(/\bsidebar-transitioning\b/);
    return result;
  };

  const sampleViewportResize = async (targetWidth: number, targetHeight: number) => {
    await expect(shell).not.toHaveClass(/\bsidebar-transitioning\b/);
    await expectDesktopTableLayout();

    const sampling = page.evaluate(
      (expectedWidth) =>
        new Promise<{
          sawTargetWidth: boolean;
          framesAtTarget: number;
          minPageWidth: number;
          minTableCardClientWidth: number;
          sawNonTableRow: boolean;
        }>((resolve) => {
          const pageEl = document.querySelector('.page') as HTMLElement;
          const cardEl = document.querySelector('.table-card') as HTMLElement;
          const rowEl = document.querySelector('.users-table tbody tr.member-row') as HTMLElement;
          let sawTargetWidth = false;
          let reachedAt = 0;
          let framesAtTarget = 0;
          let minPageWidth = Infinity;
          let minTableCardClientWidth = Infinity;
          let sawNonTableRow = false;
          const startedAt = performance.now();
          const tick = () => {
            const now = performance.now();
            minPageWidth = Math.min(minPageWidth, pageEl.getBoundingClientRect().width);
            minTableCardClientWidth = Math.min(minTableCardClientWidth, cardEl.clientWidth);
            if (getComputedStyle(rowEl).display !== 'table-row') {
              sawNonTableRow = true;
            }
            if (!sawTargetWidth && Math.abs(window.innerWidth - expectedWidth) <= 1) {
              sawTargetWidth = true;
              reachedAt = now;
            }
            if (sawTargetWidth) {
              framesAtTarget += 1;
            }
            const doneAfterTarget = sawTargetWidth && now - reachedAt >= 260;
            const timedOut = now - startedAt >= 1500;
            if (doneAfterTarget || timedOut) {
              resolve({
                sawTargetWidth,
                framesAtTarget,
                minPageWidth,
                minTableCardClientWidth,
                sawNonTableRow,
              });
            } else {
              requestAnimationFrame(tick);
            }
          };
          requestAnimationFrame(tick);
        }),
      targetWidth,
    );
    await page.setViewportSize({ width: targetWidth, height: targetHeight });
    return sampling;
  };

  await page.setViewportSize({ width: 1328, height: 640 });
  await page.goto('/users');
  await expect(page.getByRole('heading', { name: /^成员/, level: 1 })).toBeVisible();

  // Collapse sidebar first, then verify 1328px -> 1281px shrink with collapsed sidebar + docked MemberPanel
  await page.getByRole('button', { name: '收起侧边栏' }).click();
  await expect(shell).not.toHaveClass(/\bsidebar-transitioning\b/);
  const openMember = page.getByRole('button', { name: '查看成员详情 管理员' });
  await openMember.click();
  const memberAside = page.locator('app-member-panel aside');
  await expect(memberAside).toHaveAttribute('role', 'complementary');
  const shrink1328To1281 = await sampleViewportResize(1281, 640);
  expect(shrink1328To1281.sawTargetWidth).toBe(true);
  expect(shrink1328To1281.framesAtTarget).toBeGreaterThanOrEqual(3);
  expect(shrink1328To1281.minPageWidth).toBeGreaterThanOrEqual(769);
  expect(shrink1328To1281.minTableCardClientWidth).toBeGreaterThanOrEqual(769);
  expect(shrink1328To1281.sawNonTableRow).toBe(false);

  // Expand at 1281px while MemberPanel is docked (docked -> overlay transition) under normal motion
  const transition1281 = await sampleSidebarToggleTransition('展开侧边栏');
  expect(transition1281.sawStateChange).toBe(true);
  expect(transition1281.framesAfterToggle).toBeGreaterThanOrEqual(3);
  expect(transition1281.minPageWidth).toBeGreaterThanOrEqual(769);
  expect(transition1281.minTableCardClientWidth).toBeGreaterThanOrEqual(769);
  expect(transition1281.sawNonTableRow).toBe(false);
  await expect(page.getByRole('button', { name: '收起侧边栏' })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('stock-analysis-sidebar-collapsed')))
    .toBe('false');
  await expect(memberAside).toHaveAttribute('role', 'dialog');
  await expectDesktopTableLayout();

  // 1366px + expanded sidebar + MemberPanel -> overlay, desktop table intact
  await page.setViewportSize({ width: 1366, height: 640 });
  await expect(memberAside).toHaveAttribute('role', 'dialog');
  await expectDesktopTableLayout();

  // 1496px -> 1440px shrink with expanded sidebar + docked 3-column MemberPanel (zero intermediate card dip)
  await page.setViewportSize({ width: 1496, height: 640 });
  await expect(memberAside).toHaveAttribute('role', 'complementary');
  const shrink1496To1440 = await sampleViewportResize(1440, 640);
  expect(shrink1496To1440.sawTargetWidth).toBe(true);
  expect(shrink1496To1440.framesAtTarget).toBeGreaterThanOrEqual(3);
  expect(shrink1496To1440.minPageWidth).toBeGreaterThanOrEqual(769);
  expect(shrink1496To1440.minTableCardClientWidth).toBeGreaterThanOrEqual(769);
  expect(shrink1496To1440.sawNonTableRow).toBe(false);

  // Collapse at 1440px while 3-column docked under normal motion -> zero intermediate dips below 769px
  const transition1440 = await sampleSidebarToggleTransition('收起侧边栏');
  expect(transition1440.sawStateChange).toBe(true);
  expect(transition1440.framesAfterToggle).toBeGreaterThanOrEqual(3);
  expect(transition1440.minPageWidth).toBeGreaterThanOrEqual(769);
  expect(transition1440.minTableCardClientWidth).toBeGreaterThanOrEqual(769);
  expect(transition1440.sawNonTableRow).toBe(false);
  await page.getByRole('button', { name: '展开侧边栏' }).click();
  await expect(page.getByRole('button', { name: '收起侧边栏' })).toBeVisible();
  await expect(shell).not.toHaveClass(/\bsidebar-transitioning\b/);
  await page.getByRole('button', { name: '关闭成员详情' }).click();

  // 1081px expanded sidebar with long list + scrollbar -> desktop table intact
  await page.setViewportSize({ width: 1081, height: 640 });
  await expectDesktopTableLayout();

  // 1100px -> 1025px shrink without MemberPanel (zero intermediate card dip) + collapse transition sampling
  await page.setViewportSize({ width: 1100, height: 640 });
  const shrink1100To1025 = await sampleViewportResize(1025, 640);
  expect(shrink1100To1025.sawTargetWidth).toBe(true);
  expect(shrink1100To1025.framesAtTarget).toBeGreaterThanOrEqual(3);
  expect(shrink1100To1025.minPageWidth).toBeGreaterThanOrEqual(769);
  expect(shrink1100To1025.minTableCardClientWidth).toBeGreaterThanOrEqual(769);
  expect(shrink1100To1025.sawNonTableRow).toBe(false);

  const transition1025 = await sampleSidebarToggleTransition('收起侧边栏');
  expect(transition1025.sawStateChange).toBe(true);
  expect(transition1025.framesAfterToggle).toBeGreaterThanOrEqual(3);
  expect(transition1025.minPageWidth).toBeGreaterThanOrEqual(769);
  expect(transition1025.minTableCardClientWidth).toBeGreaterThanOrEqual(769);
  expect(transition1025.sawNonTableRow).toBe(false);
  await page.getByRole('button', { name: '展开侧边栏' }).click();
  await expect(shell).not.toHaveClass(/\bsidebar-transitioning\b/);

  // Reduced motion: layout elements disable transition-property both at rest and during active toggle
  const expectNoLayoutTransitions = async () => {
    const props = await page.evaluate(() =>
      ['.app-shell', '.sidebar', '.topbar', '.content', '.page'].map((selector) => {
        const element = document.querySelector(selector) as HTMLElement | null;
        return [selector, element ? getComputedStyle(element).transitionProperty : null] as const;
      }),
    );
    expect(props).toEqual([
      ['.app-shell', 'none'],
      ['.sidebar', 'none'],
      ['.topbar', 'none'],
      ['.content', 'none'],
      ['.page', 'none'],
    ]);
  };
  await page.emulateMedia({ reducedMotion: 'reduce' });
  try {
    await expect(shell).not.toHaveClass(/\bsidebar-transitioning\b/);
    await expectNoLayoutTransitions();

    await page.getByRole('button', { name: '收起侧边栏' }).click();
    await expectNoLayoutTransitions();
    await expect(shell).not.toHaveClass(/\bsidebar-transitioning\b/);
    await expectNoLayoutTransitions();

    await page.getByRole('button', { name: '展开侧边栏' }).click();
    await expect(shell).not.toHaveClass(/\bsidebar-transitioning\b/);
  } finally {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  }
});
