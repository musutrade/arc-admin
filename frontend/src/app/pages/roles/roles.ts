import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { MatMenuModule } from '@angular/material/menu';
import { MatIconModule } from '@angular/material/icon';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import { PermissionApiService } from '../../core/api/permission-api.service';
import { RoleApiService } from '../../core/api/role-api.service';
import { UserApiService } from '../../core/api/user-api.service';
import { apiErrorMessage } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { ConfirmDialog } from '../../core/confirm.dialog';
import { ModuleUnlockService } from '../../core/module-unlock.service';
import { matchesRole } from '../../core/role-filter';
import { StepUpDialog } from '../../core/step-up.dialog';
import { DataScope, PermissionGroup, Role, RolePermissionRow, User } from '../../core/models';

export interface RoleMemberPreview {
  id: string;
  name: string;
  initials: string;
  avatarColor: string;
}
import { AssignPermissionsDialog } from '../../core/assign-permissions.dialog';
import { RoleEditorDialog, RoleEditorResult } from '../../core/role-editor.dialog';
import {
  AvatarComponent,
  ButtonDirective,
  CodeBadgeComponent,
  EmptyStateComponent,
  ListToolbarComponent,
  PageHeaderComponent,
  PaginationBarComponent,
  RoleIconComponent,
  StatusBadgeComponent,
  TableSkeletonComponent,
} from '../../shared/ui';

@Component({
  selector: 'app-roles',
  imports: [
    AvatarComponent,
    ButtonDirective,
    MatIconModule,
    MatMenuModule,
    MatDialogModule,
    MatSnackBarModule,
    MatTooltipModule,
    PageHeaderComponent,
    ListToolbarComponent,
    RoleIconComponent,
    TableSkeletonComponent,
    EmptyStateComponent,
    StatusBadgeComponent,
    CodeBadgeComponent,
    PaginationBarComponent,
  ],
  templateUrl: './roles.html',
  styleUrl: './roles.scss',
})
export class RolesPage implements OnInit {
  readonly roles = signal<Role[]>([]);
  readonly status = signal('all');
  readonly search = signal('');
  readonly filteredRoles = computed(() =>
    this.roles().filter((role) =>
      matchesRole(role.name, role.code, role.isActive, this.status(), this.search()),
    ),
  );
  readonly loading = signal(true);
  readonly hasLoaded = signal(false);
  readonly error = signal<string | null>(null);
  readonly view = signal<'grid' | 'list'>('grid');
  readonly busy = signal(false);
  readonly roleMembers = signal<ReadonlyMap<string, readonly RoleMemberPreview[]>>(new Map());
  private requestSequence = 0;

  private readonly permissionApi = inject(PermissionApiService);
  private readonly roleApi = inject(RoleApiService);
  private readonly userApi = inject(UserApiService, { optional: true });
  private readonly auth = inject(AuthService);
  private readonly moduleUnlock = inject(ModuleUnlockService);
  private readonly dialog = inject(MatDialog);
  private readonly snackBar = inject(MatSnackBar);

  readonly canWrite = computed(() => this.auth.hasPermission('role:write'));
  readonly canAssign = computed(() => this.auth.hasPermission('role:permissions:write'));
  readonly activeRoleCount = computed(() => this.roles().filter((role) => role.isActive).length);
  readonly statusOptions = computed(() => [
    { value: 'all', label: '全部', count: this.roles().length },
    { value: 'active', label: '启用', count: this.activeRoleCount() },
    { value: 'inactive', label: '停用', count: this.roles().length - this.activeRoleCount() },
  ]);
  readonly usedGroupCount = computed(
    () => new Set(this.roles().flatMap((role) => role.permissionGroupIds)).size,
  );
  readonly roleSummaryText = computed(
    () => `共 ${this.roles().length} 个角色，已启用 ${this.activeRoleCount()} 个`,
  );

  dataScopeLabel(dataScope: DataScope): string {
    return {
      all: '全部数据',
      organization: '当前组织',
      department_and_children: '部门及下级',
      department: '当前部门',
      self: '仅本人',
    }[dataScope];
  }

  ngOnInit(): void {
    void this.loadRoles();
    void this.loadRoleMemberSamples();
  }

  retry(): void {
    void this.loadRoles();
    void this.loadRoleMemberSamples();
  }

  readonly ambiguousRoleNames = computed(() => duplicateRoleNames(this.roles()));

  memberPreviews(role: Role): readonly RoleMemberPreview[] {
    if (role.members <= 0 || this.ambiguousRoleNames().has(role.name)) {
      return [];
    }
    return this.roleMembers().get(role.name) ?? [];
  }

  private async loadRoleMemberSamples(): Promise<void> {
    if (!this.userApi || !this.auth.hasPermission('user:directory:read')) {
      this.roleMembers.set(new Map());
      return;
    }
    try {
      const result = await this.userApi.getUsers({
        page: 1,
        pageSize: 100,
        sortBy: 'createdAt',
        sortDirection: 'desc',
      });
      this.roleMembers.set(groupRoleMemberPreviews(result.items));
    } catch {
      this.roleMembers.set(new Map());
    }
  }

  private async loadRoles(): Promise<void> {
    const requestSequence = ++this.requestSequence;
    this.loading.set(true);
    this.error.set(null);
    try {
      const roles = await this.roleApi.getRoles();
      if (requestSequence !== this.requestSequence) {
        return;
      }
      this.roles.set(roles);
      this.hasLoaded.set(true);
    } catch (error) {
      if (requestSequence === this.requestSequence) {
        this.error.set(apiErrorMessage(error, '角色数据加载失败，请稍后重试'));
      }
    } finally {
      if (requestSequence === this.requestSequence) {
        this.loading.set(false);
      }
    }
  }

  setView(v: 'grid' | 'list'): void {
    this.view.set(v);
  }

  resetFilters(): void {
    this.status.set('all');
    this.search.set('');
  }

  async onCreateRole(): Promise<void> {
    await this.openRoleEditor(null);
  }

  async onEditRole(role: Role): Promise<void> {
    await this.openRoleEditor(role);
  }

  async onToggleRoleStatus(role: Role): Promise<void> {
    const activating = !role.isActive;
    const action = activating ? '启用' : '停用';
    const message = toggleRoleStatusMessage(role, activating);
    const confirmed: boolean | undefined = await firstValueFrom(
      this.dialog
        .open(ConfirmDialog, {
          data: {
            title: `${action}角色`,
            message,
            confirmLabel: `${action}角色`,
            danger: !activating,
          },
        })
        .afterClosed(),
    );
    if (!confirmed) {
      return;
    }
    const stepUpToken = await this.stepUp(
      'roles.sensitive',
      '敏感操作需要再认证',
      `${action}角色前，请验证当前管理员身份。`,
    );
    if (!stepUpToken) {
      return;
    }
    await this.runMutation(
      () => this.roleApi.updateRole(role.id, { isActive: activating }, stepUpToken),
      `已${action} ${role.name}`,
    );
  }

  async onDeleteRole(role: Role): Promise<void> {
    if (role.members > 0) {
      this.snackBar.open('该角色仍有成员，请先迁移用户后再删除', '关闭', { duration: 5000 });
      return;
    }
    const confirmed: boolean | undefined = await firstValueFrom(
      this.dialog
        .open(ConfirmDialog, {
          data: {
            title: '删除角色',
            message: `确定删除 ${role.name} 吗？请先迁移已分配的用户。`,
            confirmLabel: '删除角色',
            danger: true,
          },
        })
        .afterClosed(),
    );
    if (!confirmed) {
      return;
    }
    const stepUpToken = await this.stepUp(
      'roles.delete',
      '删除角色需要再认证',
      '删除角色前，请验证当前管理员身份。',
    );
    if (!stepUpToken) {
      return;
    }
    await this.runMutation(
      () => this.roleApi.deleteRole(role.id, stepUpToken),
      `已删除 ${role.name}`,
    );
  }

  async onEditPermissions(role: Role): Promise<void> {
    const dialogData = await this.loadPermissionDialogData(role.id);
    if (!dialogData) {
      return;
    }
    const row: RolePermissionRow = {
      roleId: role.id,
      roleCode: role.code,
      roleName: role.name,
      icon: role.icon,
      color: role.color,
      usersAssigned: role.members,
      active: role.isActive,
      groupIds: role.permissionGroupIds,
    };
    const permissionIds: string[] | undefined = await firstValueFrom(
      this.dialog
        .open(AssignPermissionsDialog, {
          width: '960px',
          maxWidth: 'calc(100vw - 32px)',
          maxHeight: 'calc(100dvh - 32px)',
          panelClass: 'assign-dialog-panel',
          data: { role: row, groups: dialogData.groups, assigned: dialogData.assigned },
        })
        .afterClosed(),
    );
    if (!permissionIds) {
      return;
    }
    const stepUpToken = await this.stepUp(
      'roles.permissions.write',
      '权限变更需要再认证',
      '更新角色权限前，请验证当前管理员身份。',
    );
    if (!stepUpToken) {
      return;
    }
    await this.runMutation(
      () => this.roleApi.assignRolePermissions(role.id, permissionIds, stepUpToken),
      `已更新 ${role.name} 的权限`,
    );
  }

  private async loadPermissionDialogData(
    roleId: string,
  ): Promise<{ groups: PermissionGroup[]; assigned: string[] } | null> {
    if (this.busy()) {
      return null;
    }
    this.busy.set(true);
    try {
      const [groups, assigned] = await Promise.all([
        this.permissionApi.getPermissionGroups(),
        this.roleApi.getAssignedPermissionIds(roleId),
      ]);
      return { groups, assigned };
    } catch (error) {
      this.showError(error, '权限数据加载失败');
      return null;
    } finally {
      this.busy.set(false);
    }
  }

  private async openRoleEditor(role: Role | null): Promise<void> {
    const result: RoleEditorResult | undefined = await firstValueFrom(
      this.dialog.open(RoleEditorDialog, { data: role }).afterClosed(),
    );
    if (!result) {
      return;
    }
    if (role) {
      await this.saveUpdatedRole(role, result);
    } else {
      await this.saveCreatedRole(result);
    }
  }

  private async saveUpdatedRole(role: Role, result: RoleEditorResult): Promise<void> {
    const { payload, sensitiveChanged } = buildUpdateRolePayload(role, result);
    const authorization = await this.authorizeRoleUpdate(sensitiveChanged);
    if (!authorization.authorized) {
      return;
    }
    await this.runMutation(
      () => this.roleApi.updateRole(role.id, payload, authorization.stepUpToken),
      `已更新 ${result.name}`,
    );
  }

  private async authorizeRoleUpdate(
    sensitiveChanged: boolean,
  ): Promise<{ authorized: boolean; stepUpToken?: string }> {
    if (sensitiveChanged) {
      const stepUpToken = await this.stepUp(
        'roles.sensitive',
        '敏感操作需要再认证',
        '修改角色数据范围或状态前，请验证当前管理员身份。',
      );
      return { authorized: Boolean(stepUpToken), stepUpToken };
    }
    const unlocked = await this.moduleUnlock.ensure('roles', '角色管理');
    return { authorized: unlocked };
  }

  private async saveCreatedRole(result: RoleEditorResult): Promise<void> {
    if (!(await this.moduleUnlock.ensure('roles', '角色管理'))) {
      return;
    }
    const payload = buildCreateRolePayload(result);
    await this.runMutation(() => this.roleApi.createRole(payload), `已创建 ${result.name}`);
  }

  private async runMutation(action: () => Promise<unknown>, success: string): Promise<void> {
    this.busy.set(true);
    try {
      await action();
      await this.auth.refreshSession();
      this.snackBar.open(success, '关闭', { duration: 3000 });
      await Promise.all([this.loadRoles(), this.loadRoleMemberSamples()]);
    } catch (error) {
      this.showError(error, '操作失败，请稍后重试');
    } finally {
      this.busy.set(false);
    }
  }

  private showError(error: unknown, fallback: string): void {
    this.snackBar.open(apiErrorMessage(error, fallback), '关闭', { duration: 5000 });
  }

  private async stepUp(
    scope: import('../../core/auth.service').StepUpScope,
    title: string,
    message: string,
  ): Promise<string | undefined> {
    const credentials = await firstValueFrom(
      this.dialog.open(StepUpDialog, { data: { title, message } }).afterClosed(),
    );
    if (!credentials) {
      return undefined;
    }
    try {
      return (await this.auth.issueStepUp(scope, credentials.currentPassword, credentials.totpCode))
        .token;
    } catch (error) {
      this.showError(error, '身份再认证失败');
      return undefined;
    }
  }
}

function toggleRoleStatusMessage(role: Role, activating: boolean): string {
  if (!activating) {
    return `确定停用 ${role.name} 吗？该角色已分配给 ${role.members} 名成员。停用后，成员将立即失去该角色授予的权限，但绑定会保留。如果这是你当前使用的角色，你可能立即失去后续管理权限。`;
  }
  return role.members > 0
    ? `确定启用 ${role.name} 吗？启用后，已绑定的 ${role.members} 名成员将重新获得该角色授予的权限。`
    : `确定启用 ${role.name} 吗？该角色当前没有成员，启用后可以重新授予权限。`;
}

function buildUpdateRolePayload(role: Role, result: RoleEditorResult) {
  const dataScopeChanged = result.dataScope !== role.dataScope;
  const statusChanged = result.isActive !== role.isActive;
  return {
    sensitiveChanged: dataScopeChanged || statusChanged,
    payload: {
      name: result.name,
      category: result.category,
      icon: result.icon || null,
      color: result.color,
      description: result.description || null,
      ...(dataScopeChanged ? { dataScope: result.dataScope } : {}),
      ...(statusChanged ? { isActive: result.isActive } : {}),
    },
  };
}

function buildCreateRolePayload(result: RoleEditorResult) {
  return {
    code: result.code,
    name: result.name,
    category: result.category,
    icon: result.icon || null,
    color: result.color,
    description: result.description || null,
    dataScope: result.dataScope,
  };
}

function duplicateRoleNames(roles: readonly Role[]): ReadonlySet<string> {
  const counts = new Map<string, number>();
  for (const role of roles) {
    counts.set(role.name, (counts.get(role.name) ?? 0) + 1);
  }
  const duplicates = new Set<string>();
  for (const [name, count] of counts) {
    if (count > 1) {
      duplicates.add(name);
    }
  }
  return duplicates;
}

function groupRoleMemberPreviews(
  users: readonly User[],
): Map<string, readonly RoleMemberPreview[]> {
  const grouped = new Map<string, RoleMemberPreview[]>();
  for (const user of users) {
    const preview: RoleMemberPreview = {
      id: user.id,
      name: user.name,
      initials: userInitials(user.name),
      avatarColor: user.avatarColor,
    };
    for (const roleName of user.roles) {
      const existing = grouped.get(roleName) ?? [];
      if (existing.length < 3) {
        existing.push(preview);
        grouped.set(roleName, existing);
      }
    }
  }
  return grouped;
}

function userInitials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .map((part) => part[0] ?? '')
    .slice(0, 2)
    .join('')
    .toUpperCase();
}
