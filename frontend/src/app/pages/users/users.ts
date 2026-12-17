import {
  Component,
  OnInit,
  computed,
  inject,
  signal,
  DestroyRef,
  viewChild,
  Injector,
  afterNextRender,
} from '@angular/core';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import { DashboardApiService } from '../../core/api/dashboard-api.service';
import { RoleApiService } from '../../core/api/role-api.service';
import { UserApiService, UserListQuery } from '../../core/api/user-api.service';
import { Role, StatCard, User, UserStatus } from '../../core/models';
import { AuthService } from '../../core/auth.service';
import { apiErrorMessage } from '../../core/api-error';
import { ConfirmDialog } from '../../core/confirm.dialog';
import { ModuleUnlockService } from '../../core/module-unlock.service';
import { SidebarService } from '../../core/sidebar.service';
import { StepUpCredentials, StepUpDialog } from '../../core/step-up.dialog';
import { DepartmentApiService } from '../../features/departments/data-access/department-api.service';
import { DEPARTMENT_PERMISSIONS } from '../../features/departments/departments.permissions';
import { Department } from '../../features/departments/models/department.model';
import { DashboardStats } from '../../generated/api/models/dashboard-stats';
import { CreateUserRequest } from '../../generated/api/models/create-user-request';
import { UpdateUserRequest } from '../../generated/api/models/update-user-request';
import { HasUnsavedChanges } from '../../app.routes';
import { MemberPanel, MemberPanelSavePayload, hasAmbiguousAssignedRole } from './member-panel';
import { PasswordDialog } from './password.dialog';
import { RoleSelectionDialog } from './role-selection.dialog';
import { UserEditorDialog, UserEditorResult } from './user-editor.dialog';
import {
  AvatarComponent,
  ButtonDirective,
  EmptyStateComponent,
  ListToolbarComponent,
  PageHeaderComponent,
  PaginationBarComponent,
  RoleChipComponent,
  StatsGridComponent,
  StatusBadgeComponent,
  StatusBadgeTone,
  TableSkeletonComponent,
} from '../../shared/ui';

interface UserEditorCapabilities {
  canManageRoles: boolean;
  canManageStatus: boolean;
  canResetPassword: boolean;
  canManageDepartment: boolean;
}

interface UserEditorContext extends UserEditorCapabilities {
  roles: Role[];
  departments: Department[];
}

interface UserEditChanges {
  basicChanged: boolean;
  statusChanged: boolean;
  passwordChanged: boolean;
  departmentChanged: boolean;
  rolesChanged: boolean;
}

interface UserEditPlan {
  updateRequest: UpdateUserRequest;
  updateNeeded: boolean;
  updateNeedsStepUp: boolean;
  rolesChanged: boolean;
}

interface UserEditAuthorization {
  updateToken?: string;
  roleToken?: string;
}

interface UserCreatePlan {
  createRequest: CreateUserRequest;
  needsStepUp: boolean;
}

interface AcceptedMemberMutation {
  userId: string;
  snapshot: string | null;
  serverUser: User;
  resetOnMatch: boolean;
}

const STATUS_META: Record<UserStatus, { tone: StatusBadgeTone; label: string }> = {
  active: { tone: 'active', label: '启用' },
  inactive: { tone: 'inactive', label: '停用' },
  suspended: { tone: 'suspended', label: '已暂停' },
};

@Component({
  selector: 'app-users',
  imports: [
    AvatarComponent,
    ButtonDirective,
    MatIconModule,
    MatCheckboxModule,
    MatDialogModule,
    MatSnackBarModule,
    MatTooltipModule,
    DatePipe,
    PageHeaderComponent,
    ListToolbarComponent,
    RoleChipComponent,
    TableSkeletonComponent,
    EmptyStateComponent,
    StatusBadgeComponent,
    PaginationBarComponent,
    StatsGridComponent,
    MemberPanel,
  ],
  templateUrl: './users.html',
  styleUrl: './users.scss',
})
export class UsersPage implements OnInit, HasUnsavedChanges {
  readonly users = signal<User[]>([]);
  readonly stats = signal<StatCard[]>([]);
  readonly dashboardStats = signal<DashboardStats | null>(null);
  readonly loading = signal(true);
  readonly hasLoaded = signal(false);
  readonly error = signal<string | null>(null);
  readonly search = signal('');
  readonly roleFilter = signal('all');
  readonly statusFilter = signal('all');
  readonly mfaFilter = signal<'all' | 'enabled' | 'disabled'>('all');
  readonly sortOption = signal('createdAt:desc');
  readonly selected = signal<Set<string>>(new Set());
  readonly page = signal(1);
  readonly pageSize = 10;
  readonly total = signal(0);
  readonly roleOptions = signal<string[]>([]);
  readonly busy = signal(false);

  readonly mfaOptions: readonly { value: 'all' | 'enabled' | 'disabled'; label: string }[] = [
    { value: 'all', label: '全部验证状态' },
    { value: 'enabled', label: '已启用二次验证' },
    { value: 'disabled', label: '未启用二次验证' },
  ];
  readonly sortOptions = [
    { value: 'createdAt:desc', label: '最新创建' },
    { value: 'createdAt:asc', label: '最早创建' },
    { value: 'displayName:asc', label: '姓名升序' },
    { value: 'displayName:desc', label: '姓名降序' },
    { value: 'lastLoginAt:desc', label: '最近登录' },
    { value: 'username:asc', label: '用户名升序' },
  ];
  readonly batchMode = signal(false);
  readonly filtersOpen = signal(false);
  readonly memberId = signal<string | null>(null);
  private readonly detachedMember = signal<User | null>(null);
  readonly member = computed(() =>
    findSelectedMember(this.users(), this.memberId(), this.detachedMember()),
  );
  readonly departments = signal<ReadonlyMap<number, string>>(new Map());
  readonly departmentList = signal<readonly Department[]>([]);
  readonly allRoles = signal<readonly Role[]>([]);
  readonly grantableRoles = signal<readonly Role[]>([]);
  readonly roleColors = signal<ReadonlyMap<string, Role['color']>>(new Map());
  readonly canSelect = computed(() => this.canDeactivate() || this.canManageRoles());
  readonly statusOptions = computed(() => {
    const counts = this.statusCounts();
    return [
      { value: 'all', label: '全部', count: counts.all },
      { value: 'active', label: '启用', count: counts.active },
      { value: 'suspended', label: '已暂停', count: counts.suspended },
      { value: 'inactive', label: '停用', count: counts.inactive },
    ];
  });
  readonly summary = computed(() => {
    if (this.hasActiveFilters()) return `当前筛选找到 ${this.total()} 名成员`;
    const summary = this.dashboardStats();
    if (summary) {
      const unprotected = Math.max(0, summary.totalUsers - summary.mfaEnabledUsers);
      return `近 7 天新增 ${summary.newUsers7d} 人 · ${unprotected} 人尚未启用二次验证`;
    }
    return '管理成员资料、角色与账号安全。';
  });

  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly panel = viewChild(MemberPanel);
  private readonly toolbar = viewChild(ListToolbarComponent);
  private lastTrigger?: HTMLButtonElement;
  private requestSequence = 0;
  private mutationSequence = 0;
  private committedSearch = '';
  private internalNavigation = false;
  private acceptedMutation: AcceptedMemberMutation | null = null;

  private readonly dashboardApi = inject(DashboardApiService);
  private readonly departmentApi = inject(DepartmentApiService);
  private readonly roleApi = inject(RoleApiService);
  private readonly userApi = inject(UserApiService);
  private readonly auth = inject(AuthService);
  private readonly moduleUnlock = inject(ModuleUnlockService);
  readonly sidebar = inject(SidebarService);
  private readonly dialog = inject(MatDialog);
  private readonly snackBar = inject(MatSnackBar);

  readonly canWrite = computed(() => this.auth.hasPermission('user:write'));
  readonly canResetPassword = computed(
    () => this.canWrite() && this.auth.hasPermission('user:admin:reset_password'),
  );
  readonly canDeactivate = computed(() => this.auth.hasPermission('user:admin:deactivate'));
  readonly canManageStatus = computed(() => this.canWrite() && this.canDeactivate());
  readonly canManageRoles = computed(() => this.auth.hasPermission('user:roles:write'));
  readonly canGrantSuperAdmin = computed(() => this.auth.hasPermission('user:super_admin:grant'));
  readonly canManageDepartment = computed(() =>
    this.auth.hasPermission(DEPARTMENT_PERMISSIONS.read),
  );

  /** 状态展示元数据暴露给模板 */
  readonly statusMeta = STATUS_META;

  /** 总页数 */
  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.total() / this.pageSize)));

  /** 当前页数据 */
  readonly pagedUsers = computed(() => this.users());

  readonly selectedCount = computed(() => this.selected().size);

  readonly allChecked = computed(() => {
    const rows = this.users().filter((user) => !this.isCurrentUser(user));
    return rows.length > 0 && rows.every((u) => this.selected().has(u.id));
  });

  readonly someChecked = computed(() => {
    const rows = this.users().filter((user) => !this.isCurrentUser(user));
    return rows.some((u) => this.selected().has(u.id)) && !this.allChecked();
  });

  readonly activeFilterCount = computed(
    () =>
      [
        this.search().trim().length > 0,
        this.roleFilter() !== 'all',
        this.statusFilter() !== 'all',
        this.mfaFilter() !== 'all',
      ].filter(Boolean).length,
  );

  readonly hasActiveFilters = computed(
    () => this.activeFilterCount() > 0 || this.sortOption() !== 'createdAt:desc',
  );

  canLeavePage(): boolean | Promise<boolean> {
    return this.auth.currentUser() ? this.confirmDiscardIfDirty() : true;
  }

  retry(): void {
    void this.loadData();
    void this.loadStats();
  }

  ngOnInit(): void {
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => this.applyRoute(params));
    void this.loadStats();
    this.loadDirectoryLabels();
  }

  private statusCounts(): Partial<Record<UserStatus | 'all', number>> {
    if (this.search().trim() || this.roleFilter() !== 'all' || this.mfaFilter() !== 'all') {
      return {};
    }
    const summary = this.dashboardStats();
    if (!summary) {
      return this.statusFilter() === 'all' ? { all: this.total() } : {};
    }
    const inactive = Math.max(0, summary.totalUsers - summary.activeUsers - summary.suspendedUsers);
    return {
      all: summary.totalUsers,
      active: summary.activeUsers,
      suspended: summary.suspendedUsers,
      inactive,
    };
  }

  private loadDirectoryLabels(): void {
    if (this.canManageDepartment()) {
      void this.departmentApi
        .list()
        .then((rows) => {
          this.departmentList.set(rows);
          this.departments.set(new Map(rows.map((row) => [row.id, row.name])));
        })
        .catch(() => {
          this.departmentList.set([]);
          this.departments.set(new Map());
        });
    }
    if (this.auth.hasPermission('role:directory:read') || this.canManageRoles()) {
      void this.roleApi
        .getRoles()
        .then((roles) => {
          this.allRoles.set(roles);
          this.roleColors.set(new Map(roles.map((role) => [role.name, role.color])));
          this.grantableRoles.set(this.filterGrantableRoles(roles));
        })
        .catch(() => {
          this.allRoles.set([]);
          this.roleColors.set(new Map());
          this.grantableRoles.set([]);
        });
    }
  }

  private applyRoute(params: ParamMap): void {
    const parsed = parseRouteState(params, this.statusOptions(), this.mfaOptions, this.sortOptions);
    const sameQuery = this.isSameQuery(parsed);
    const unchanged = this.requestSequence > 0 && sameQuery && parsed.member === this.memberId();
    const internal = this.consumeInternalNavigation();
    if (unchanged) {
      return;
    }
    if (!internal && this.hasDirtyRouteDraft()) {
      void this.handleDirtyRouteChange(parsed, sameQuery);
      return;
    }
    this.commitRouteState(parsed, sameQuery);
  }

  private consumeInternalNavigation(): boolean {
    const wasInternal = this.internalNavigation;
    this.internalNavigation = false;
    return wasInternal;
  }

  private hasDirtyRouteDraft(): boolean {
    return this.requestSequence > 0 && this.panel()?.hasUnsavedChanges() === true;
  }

  private isSameQuery(parsed: ParsedRouteState): boolean {
    return (
      parsed.search === this.committedSearch &&
      parsed.page === this.page() &&
      parsed.role === this.roleFilter() &&
      parsed.status === this.statusFilter() &&
      parsed.mfa === this.mfaFilter() &&
      parsed.sort === this.sortOption()
    );
  }

  private async handleDirtyRouteChange(
    parsed: ParsedRouteState,
    sameQuery: boolean,
  ): Promise<void> {
    if (!(await this.confirmDiscardIfDirty())) {
      this.navigateToMember(this.memberId(), true);
      return;
    }
    this.panel()?.resetDraft();
    this.commitRouteState(parsed, sameQuery);
  }

  private commitRouteState(parsed: ParsedRouteState, sameQuery: boolean): void {
    this.acceptedMutation = null;
    this.detachedMember.set(null);
    this.memberId.set(parsed.member);
    if (this.requestSequence > 0 && sameQuery) return;
    this.committedSearch = parsed.search;
    this.search.set(parsed.search);
    this.page.set(parsed.page);
    this.roleFilter.set(parsed.role);
    this.statusFilter.set(parsed.status);
    this.mfaFilter.set(parsed.mfa);
    this.sortOption.set(parsed.sort);
    void this.loadData();
  }

  private navigateToMember(id: string | null, replaceUrl: boolean): void {
    this.internalNavigation = true;
    void this.router
      .navigate([], {
        relativeTo: this.route,
        replaceUrl,
        queryParams: {
          member: id,
          search: this.committedSearch || null,
          page: this.page() > 1 ? this.page() : null,
          role: this.roleFilter() !== 'all' ? this.roleFilter() : null,
          status: this.statusFilter() !== 'all' ? this.statusFilter() : null,
          mfa: this.mfaFilter() !== 'all' ? this.mfaFilter() : null,
          sort: this.sortOption() !== 'createdAt:desc' ? this.sortOption() : null,
        },
      })
      .finally(() => {
        this.internalNavigation = false;
      });
  }

  onRowClick(user: User, event: MouseEvent, trigger: HTMLButtonElement): void {
    if (this.busy()) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, a, input, mat-checkbox, label')) {
      return;
    }
    void this.showMember(user, trigger);
  }

  async showMember(user: User, trigger: HTMLButtonElement): Promise<void> {
    const switching = this.memberId() !== user.id;
    if (switching && !(await this.confirmDiscardIfDirty())) {
      return;
    }
    this.lastTrigger = trigger;
    this.rememberPanel(true);
    if (switching) {
      this.acceptedMutation = null;
      this.detachedMember.set(null);
      this.panel()?.resetDraft();
      this.memberId.set(user.id);
    }
    if (this.route.snapshot.queryParamMap.get('member') !== user.id) {
      this.navigateToMember(user.id, !switching);
    }
    afterNextRender(() => this.panel()?.focus(), { injector: this.injector });
  }

  closeMember(): void {
    this.acceptedMutation = null;
    this.detachedMember.set(null);
    this.memberId.set(null);
    this.rememberPanel(false);
    this.navigateToMember(null, true);
    this.lastTrigger?.focus();
  }

  private confirmDiscardIfDirty(): boolean | Promise<boolean> {
    const panel = this.panel();
    return panel?.hasUnsavedChanges() ? panel.confirmDiscardIfDirty() : true;
  }

  private runGuardedQueryChange(apply: () => void, onCancel?: () => void): void {
    const decision = this.confirmDiscardIfDirty();
    if (decision === true) {
      apply();
      this.refreshList();
      return;
    }
    void Promise.resolve(decision).then((confirmed) => {
      if (!confirmed) {
        onCancel?.();
        return;
      }
      this.panel()?.resetDraft();
      apply();
      this.refreshList();
    });
  }

  private refreshList(): void {
    this.acceptedMutation = null;
    this.detachedMember.set(null);
    this.memberId.set(null);
    if (this.route.snapshot.queryParamMap.keys.length) {
      this.navigateToMember(null, true);
    }
    void this.loadData();
  }

  private rememberPanel(open: boolean): void {
    try {
      window.sessionStorage.setItem('arc-admin-member-panel', open ? 'open' : 'closed');
    } catch {
      // 禁用浏览器存储时，本页的选择仍然生效。
    }
  }

  private showFirstMember(): boolean {
    if (
      this.hasLoaded() ||
      this.memberId() ||
      window.innerWidth < this.sidebar.memberPanelMinDockWidth()
    ) {
      return false;
    }
    try {
      return window.sessionStorage.getItem('arc-admin-member-panel') !== 'closed';
    } catch {
      return true;
    }
  }

  private async loadData(): Promise<boolean> {
    const requestSequence = ++this.requestSequence;
    const startedMutationSequence = this.mutationSequence;
    const previousMember = this.member();
    this.loading.set(true);
    this.error.set(null);
    try {
      const result = await this.userApi.getUsers(this.userQuery());
      if (this.isStaleLoad(requestSequence, startedMutationSequence)) {
        return false;
      }
      this.applyLoadedUsers(result, previousMember);
      return true;
    } catch (error) {
      if (!this.isStaleLoad(requestSequence, startedMutationSequence)) {
        this.error.set(apiErrorMessage(error, '用户数据加载失败，请稍后重试'));
      }
      return false;
    } finally {
      if (requestSequence === this.requestSequence) {
        this.loading.set(false);
      }
    }
  }

  private isStaleLoad(requestSequence: number, startedMutationSequence: number): boolean {
    return (
      requestSequence !== this.requestSequence || startedMutationSequence !== this.mutationSequence
    );
  }

  private applyLoadedUsers(
    result: { items: User[]; total: number; page: number; roleOptions: string[] },
    previousMember: User | undefined,
  ): void {
    const accepted = this.consumeAcceptedMutation();
    this.users.set(result.items);
    this.total.set(result.total);
    this.page.set(result.page);
    this.roleOptions.set(result.roleOptions);
    this.selected.set(new Set());
    this.reconcileSelectedMember(result.items, previousMember, accepted);
    this.hasLoaded.set(true);
  }

  private recordAcceptedMutation(
    userId: string,
    snapshot: string | null | undefined,
    serverUser: User,
    resetOnMatch: boolean,
  ): void {
    this.syncLocalUserBaseline(userId, serverUser);
    if (snapshot !== undefined) {
      this.acceptedMutation = { userId, snapshot, serverUser, resetOnMatch };
    }
  }

  private syncLocalUserBaseline(userId: string, serverUser: User): void {
    if (serverUser.id !== userId) {
      return;
    }
    this.users.update((items) => items.map((item) => (item.id === userId ? serverUser : item)));
    if (this.detachedMember()?.id === userId) {
      this.detachedMember.set(serverUser);
    }
  }

  private consumeAcceptedMutation(): AcceptedMemberMutation | null {
    const accepted = this.acceptedMutation;
    this.acceptedMutation = null;
    return accepted;
  }

  private reconcileSelectedMember(
    items: readonly User[],
    previousMember: User | undefined,
    accepted: AcceptedMemberMutation | null,
  ): void {
    const activeId = this.memberId();
    if (!activeId) {
      this.selectDefaultMemberIfNeeded(items);
      return;
    }
    const freshUser = items.find((item) => item.id === activeId);
    if (freshUser) {
      this.detachedMember.set(null);
      this.applyAcceptedReset(freshUser, accepted);
      return;
    }
    const retained = this.resolveDetachedMember(activeId, previousMember, accepted);
    if (retained) {
      this.detachedMember.set(retained);
      return;
    }
    this.clearRemovedMember(activeId);
  }

  private resolveDetachedMember(
    activeId: string,
    previousMember: User | undefined,
    accepted: AcceptedMemberMutation | null,
  ): User | null {
    if (previousMember?.id !== activeId || !this.hasUnacceptedDraft(activeId, accepted)) {
      return null;
    }
    return accepted?.userId === activeId ? accepted.serverUser : previousMember;
  }

  private applyAcceptedReset(freshUser: User, accepted: AcceptedMemberMutation | null): void {
    if (accepted?.resetOnMatch && accepted.snapshot !== null && accepted.userId === freshUser.id) {
      this.panel()?.resetDraftIfMatches(freshUser, accepted.snapshot);
    }
  }

  private selectDefaultMemberIfNeeded(items: readonly User[]): void {
    this.detachedMember.set(null);
    if (this.showFirstMember()) {
      this.memberId.set(items[0]?.id ?? null);
    }
  }

  private hasUnacceptedDraft(activeId: string, accepted: AcceptedMemberMutation | null): boolean {
    const panel = this.panel();
    if (!panel || panel.user().id !== activeId) {
      return false;
    }
    if (accepted?.userId === activeId && accepted.snapshot !== null) {
      return panel.draftSnapshot() !== accepted.snapshot;
    }
    return panel.hasUnsavedChanges();
  }

  private clearRemovedMember(activeId: string): void {
    this.acceptedMutation = null;
    this.detachedMember.set(null);
    this.memberId.set(null);
    if (this.route.snapshot.queryParamMap.get('member') === activeId) {
      this.navigateToMember(null, true);
    }
  }

  private clearDeletedMembers(deletedIds: readonly string[]): void {
    if (this.acceptedMutation && deletedIds.includes(this.acceptedMutation.userId)) {
      this.acceptedMutation = null;
    }
    const activeId = this.memberId();
    if (activeId && deletedIds.includes(activeId)) {
      this.clearRemovedMember(activeId);
    }
  }

  private async loadStats(): Promise<void> {
    if (!this.auth.hasPermission('dashboard:analytics:read')) {
      this.dashboardStats.set(null);
      this.stats.set([]);
      return;
    }
    try {
      const summary = await this.dashboardApi.getDashboardSummary();
      this.dashboardStats.set(summary.stats);
      this.stats.set(summary.cards);
    } catch {
      this.dashboardStats.set(null);
      this.stats.set([]);
    }
  }

  searchUsers(value: string): void {
    this.runGuardedQueryChange(
      () => {
        this.committedSearch = value;
        this.search.set(value);
        this.page.set(1);
      },
      () => this.search.set(this.committedSearch),
    );
  }

  applyRoleFilter(value: string, select?: HTMLSelectElement): void {
    this.runGuardedQueryChange(
      () => {
        this.roleFilter.set(value);
        this.page.set(1);
      },
      () => {
        if (select) select.value = this.roleFilter();
      },
    );
  }

  applyStatusFilter(value: string): void {
    if (value === this.statusFilter()) {
      return;
    }
    this.runGuardedQueryChange(
      () => {
        this.statusFilter.set(value);
        this.page.set(1);
      },
      () => this.toolbar()?.restoreSegmentSelection(this.statusFilter()),
    );
  }

  applyMfaFilter(value: string, select?: HTMLSelectElement): void {
    const next = selectedOption([...this.mfaOptions], value) as 'all' | 'enabled' | 'disabled';
    this.runGuardedQueryChange(
      () => {
        this.mfaFilter.set(next);
        this.page.set(1);
      },
      () => {
        if (select) select.value = this.mfaFilter();
      },
    );
  }

  applySort(value: string, select?: HTMLSelectElement): void {
    this.runGuardedQueryChange(
      () => {
        this.sortOption.set(value);
        this.page.set(1);
      },
      () => {
        if (select) select.value = this.sortOption();
      },
    );
  }

  resetFilters(): void {
    this.runGuardedQueryChange(() => {
      this.committedSearch = '';
      this.search.set('');
      this.roleFilter.set('all');
      this.statusFilter.set('all');
      this.mfaFilter.set('all');
      this.sortOption.set('createdAt:desc');
      this.page.set(1);
    });
  }

  goToPage(p: number): void {
    const next = Math.min(Math.max(1, p), this.totalPages());
    if (next !== this.page()) {
      this.runGuardedQueryChange(() => this.page.set(next));
    }
  }

  departmentName(user: User): string {
    if (user.departmentId === null) return '未分配';
    return this.departments().get(user.departmentId) ?? `部门 #${user.departmentId}`;
  }

  mfaTooltip(user: User): string {
    if (!user.mfaEnabled) {
      return '尚未启用二次验证';
    }
    const labels = user.mfaMethods.map((method) => (method === 'totp' ? '身份验证器' : '通行密钥'));
    return `已启用二次验证：${labels.join('、') || '已保护'}`;
  }

  toggleBatchMode(): void {
    this.batchMode.update((value) => !value);
    this.selected.set(new Set());
  }

  toggleRow(id: string, checked: boolean): void {
    if (this.isCurrentUserId(id)) {
      return;
    }
    this.selected.update((s) => {
      const next = new Set(s);
      if (checked) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }

  toggleAll(checked: boolean): void {
    this.selected.update((s) => {
      const next = new Set(s);
      this.users().forEach((u) => {
        if (this.isCurrentUser(u)) {
          return;
        }
        if (checked) {
          next.add(u.id);
        } else {
          next.delete(u.id);
        }
      });
      return next;
    });
  }

  async onCreate(): Promise<void> {
    await this.openCreateEditor();
  }

  async onSaveMember(user: User, payload: MemberPanelSavePayload): Promise<void> {
    const snapshot = payload.draftSnapshot ?? this.panel()?.draftSnapshot();
    await this.saveEditedUser(
      user,
      toMemberEditorResult(user, payload),
      this.buildMemberEditorContext(user),
      snapshot,
    );
  }

  private buildMemberEditorContext(user: User): UserEditorContext {
    const catalog = this.allRoles().length > 0 ? this.allRoles() : this.grantableRoles();
    const roleAmbiguous = hasAmbiguousAssignedRole(user, catalog);
    const isOther = !this.isCurrentUser(user);
    return {
      roles: [...this.grantableRoles()],
      departments: [...this.departmentList()],
      canManageRoles: this.canManageRoles() && isOther && !roleAmbiguous,
      canManageStatus: false,
      canResetPassword: false,
      canManageDepartment: this.canManageDepartment() && isOther,
    };
  }

  async onResetPassword(user: User): Promise<void> {
    const password: string | undefined = await firstValueFrom(
      this.dialog.open(PasswordDialog, { data: user.username }).afterClosed(),
    );
    if (!password) {
      return;
    }
    const stepUpToken = await this.stepUp(
      'users.sensitive',
      '敏感操作需要再认证',
      '重置用户密码前，请验证当前管理员身份。',
    );
    if (!stepUpToken) {
      return;
    }
    await this.runMutation(
      () => this.userApi.updateUser(user.id, { password }, stepUpToken),
      `已重置 ${user.name} 的密码`,
    );
  }

  async onToggleStatus(user: User): Promise<void> {
    const activating = user.status !== 'active';
    const nextStatus = activating ? 'active' : 'suspended';
    const action = activating ? '启用' : '暂停';
    const discardConfirmed = this.willLeaveStatusFilter(user, nextStatus);
    if (!(await this.confirmDiscardIfRemovedByStatus(discardConfirmed, action))) {
      return;
    }
    if (!(await this.confirmStatusToggle(user, activating, action))) {
      return;
    }
    const acceptedSnapshot = this.statusAcceptedSnapshot(user.id, discardConfirmed);
    const stepUpToken = await this.stepUp(
      'users.sensitive',
      '敏感操作需要再认证',
      `${action}账号前，请验证当前管理员身份。`,
    );
    if (!stepUpToken) {
      return;
    }
    await this.runMutation(
      () => this.userApi.updateUser(user.id, { status: nextStatus }, stepUpToken),
      `已${action} ${user.name}`,
      (serverUser) => this.recordToggleMutation(user.id, acceptedSnapshot, serverUser),
    );
  }

  private statusAcceptedSnapshot(userId: string, discardConfirmed: boolean): string | null {
    if (this.memberId() !== userId) {
      return null;
    }
    const panel = this.panel();
    if (!panel) {
      return null;
    }
    const snapshot = panel.draftSnapshot();
    if (discardConfirmed || !panel.hasUnsavedChanges()) {
      return snapshot;
    }
    return this.isAlreadyAcceptedSnapshot(userId, snapshot) ? snapshot : null;
  }

  private isAlreadyAcceptedSnapshot(userId: string, snapshot: string): boolean {
    return this.acceptedMutation?.userId === userId && this.acceptedMutation.snapshot === snapshot;
  }

  private recordToggleMutation(userId: string, snapshot: string | null, serverUser: User): void {
    if (this.memberId() === userId) {
      this.recordAcceptedMutation(userId, snapshot, serverUser, false);
    }
  }

  private confirmStatusToggle(user: User, activating: boolean, action: string): Promise<boolean> {
    const message = activating
      ? `确定重新启用 ${user.name} 吗？启用后该账号可以正常登录。`
      : `确定暂停 ${user.name} 吗？暂停后该账号将无法登录。`;
    return this.confirm(`${action}账号`, message, `${action}账号`, !activating);
  }

  private confirmDiscardIfRemovedByStatus(
    willLeave: boolean,
    action: string,
  ): boolean | Promise<boolean> {
    if (!willLeave || !this.panel()?.hasUnsavedChanges()) {
      return true;
    }
    return this.confirm(
      '放弃未保存的更改',
      `当前成员资料或角色有尚未保存的更改，${action}后该成员将从当前筛选列表中移除并丢失这些修改。`,
      '放弃更改',
      true,
    );
  }

  private willLeaveStatusFilter(user: User, nextStatus: 'active' | 'suspended'): boolean {
    const filter = this.statusFilter();
    return this.memberId() === user.id && filter !== 'all' && filter !== nextStatus;
  }

  isCurrentUser(user: User): boolean {
    return String(this.auth.currentUser()?.id ?? '') === user.id;
  }

  async onDelete(user: User): Promise<void> {
    const confirmed = await this.confirm('删除用户', this.deleteConfirmMessage(user), '删除用户');
    if (!confirmed) {
      return;
    }
    const stepUpToken = await this.stepUp(
      'users.delete',
      '删除用户需要再认证',
      '删除后账号将立即停用，请验证当前管理员身份。',
    );
    if (!stepUpToken) {
      return;
    }
    await this.runMutation(
      () => this.userApi.deleteUser(user.id, stepUpToken),
      `已删除 ${user.name}`,
      () => this.clearDeletedMembers([user.id]),
    );
  }

  private deleteConfirmMessage(user: User): string {
    const dirtyCurrent = this.memberId() === user.id && this.panel()?.hasUnsavedChanges();
    return dirtyCurrent
      ? `确定删除 ${user.name} 吗？删除后该账号将立即停用，当前未保存的更改也将一并丢弃。`
      : `确定删除 ${user.name} 吗？删除后该账号将立即停用。`;
  }

  async deleteSelected(): Promise<void> {
    const ids = [...this.selected()].filter((id) => !this.isCurrentUserId(id));
    if (ids.length === 0) {
      this.snackBar.open('请选择可删除的用户，当前登录账号不能删除', '关闭', { duration: 5000 });
      return;
    }
    if (
      !(await this.confirm('删除所选用户', `确定删除选中的 ${ids.length} 个账号吗？`, '删除用户'))
    ) {
      return;
    }
    const credentials = await this.stepUpCredentials(
      '删除用户需要再认证',
      '批量删除前，请验证当前管理员身份。',
    );
    if (!credentials) {
      return;
    }
    await this.runBatchMutation(
      'users.delete',
      credentials,
      (token) => this.userApi.batchDeleteUsers(ids, token),
      `已删除 ${ids.length} 个用户`,
      () => this.clearDeletedMembers(ids),
    );
  }

  async changeSelectedRoles(): Promise<void> {
    const ids = [...this.selected()];
    if (ids.length === 0) {
      return;
    }
    const roles = await this.fetchGrantableRoles();
    if (!roles) {
      return;
    }
    const roleIds: string[] | undefined = await firstValueFrom(
      this.dialog.open(RoleSelectionDialog, { data: roles }).afterClosed(),
    );
    if (!roleIds) {
      return;
    }
    const credentials = await this.stepUpCredentials(
      '角色分配需要再认证',
      '批量更新角色前，请验证当前管理员身份。',
    );
    if (!credentials) {
      return;
    }
    await this.runBatchMutation(
      'users.roles.write',
      credentials,
      (token) => this.userApi.batchAssignUserRoles(ids, roleIds, token),
      `已更新 ${ids.length} 个用户的角色`,
    );
  }

  private async fetchGrantableRoles(): Promise<Role[] | null> {
    if (this.busy()) {
      return null;
    }
    this.busy.set(true);
    try {
      return this.filterGrantableRoles(await this.roleApi.getRoles());
    } catch (error) {
      this.showError(error, '角色数据加载失败');
      return null;
    } finally {
      this.busy.set(false);
    }
  }

  private async openCreateEditor(): Promise<void> {
    const context = await this.fetchEditorContext();
    if (!context) {
      return;
    }
    const result: UserEditorResult | undefined = await firstValueFrom(
      this.dialog
        .open(UserEditorDialog, {
          closePredicate: (result, _config, component) =>
            !(component instanceof UserEditorDialog) || component.canDismiss(result),
          data: {
            roles: context.roles,
            departments: context.departments,
            defaultDepartmentId: this.currentDepartmentId(),
            canManageRoles: context.canManageRoles,
            canManageStatus: context.canManageStatus,
            canResetPassword: context.canResetPassword,
            canManageDepartment: context.canManageDepartment,
          },
        })
        .afterClosed(),
    );
    if (!result) {
      return;
    }
    await this.saveCreatedUser(result, context);
  }

  private async fetchEditorContext(): Promise<UserEditorContext | null> {
    if (this.busy()) {
      return null;
    }
    this.busy.set(true);
    try {
      return await this.loadEditorContext();
    } catch (error) {
      this.showError(error, '用户编辑器加载失败');
      return null;
    } finally {
      this.busy.set(false);
    }
  }

  private async loadEditorContext(): Promise<UserEditorContext> {
    const canManageRoles = this.canManageRoles();
    const canManageStatus = this.canManageStatus();
    const canResetPassword = this.canResetPassword();
    const canManageDepartment = this.canManageDepartment();
    const [loadedRoles, departments] = await Promise.all([
      canManageRoles ? this.roleApi.getRoles() : Promise.resolve([]),
      canManageDepartment ? this.departmentApi.list() : Promise.resolve([]),
    ]);
    return {
      roles: this.filterGrantableRoles(loadedRoles),
      departments,
      canManageRoles,
      canManageStatus,
      canResetPassword,
      canManageDepartment,
    };
  }

  private async saveEditedUser(
    user: User,
    result: UserEditorResult,
    context: UserEditorContext,
    acceptedSnapshot?: string,
  ): Promise<boolean> {
    const plan = buildUserEditPlan(user, result, context);
    if (!plan.updateNeeded && !plan.rolesChanged) {
      this.snackBar.open('未检测到需要保存的变更', '关闭', { duration: 3000 });
      return false;
    }
    const authorization = await this.authorizeUserEdit(plan);
    if (!authorization) {
      return false;
    }
    return this.runMutation(
      () => this.applyUserEdit(user, result.roleIds, plan, authorization),
      `已更新 ${result.displayName}`,
      (serverUser) => this.recordAcceptedMutation(user.id, acceptedSnapshot, serverUser, true),
    );
  }

  private async authorizeUserEdit(plan: UserEditPlan): Promise<UserEditAuthorization | null> {
    const profileAuth = await this.authorizeUserProfileUpdate(plan);
    if (!profileAuth.authorized) {
      return null;
    }
    if (!plan.rolesChanged) {
      return { updateToken: profileAuth.token };
    }
    const roleToken = await this.stepUp(
      'users.roles.write',
      '角色分配需要再认证',
      '更新用户角色前，请验证当前管理员身份。',
    );
    return roleToken ? { updateToken: profileAuth.token, roleToken } : null;
  }

  private async authorizeUserProfileUpdate(
    plan: UserEditPlan,
  ): Promise<{ authorized: boolean; token?: string }> {
    if (plan.updateNeedsStepUp) {
      const token = await this.stepUp(
        'users.sensitive',
        '敏感操作需要再认证',
        '修改用户密码、状态或所属部门前，请验证当前管理员身份。',
      );
      return { authorized: Boolean(token), token };
    }
    if (!plan.updateNeeded) {
      return { authorized: true };
    }
    return { authorized: await this.moduleUnlock.ensure('users', '用户管理') };
  }

  private async applyUserEdit(
    user: User,
    roleIds: string[],
    plan: UserEditPlan,
    authorization: UserEditAuthorization,
  ): Promise<User> {
    let updated = user;
    if (plan.updateNeeded) {
      updated = await this.userApi.updateUser(
        user.id,
        plan.updateRequest,
        authorization.updateToken,
      );
    }
    if (plan.rolesChanged) {
      await this.assignRolesWithRollbackRefresh(user.id, roleIds, plan.updateNeeded, authorization);
      updated = { ...updated, roles: this.resolveAssignedRoleNames(roleIds) };
    }
    return updated;
  }

  private async assignRolesWithRollbackRefresh(
    userId: string,
    roleIds: string[],
    refreshOnError: boolean,
    authorization: UserEditAuthorization,
  ): Promise<void> {
    try {
      await this.userApi.assignUserRoles(userId, roleIds, authorization.roleToken!);
    } catch (error) {
      if (refreshOnError) {
        await this.loadData();
      }
      throw error;
    }
  }

  private resolveAssignedRoleNames(roleIds: readonly string[]): string[] {
    const byId = new Map(this.grantableRoles().map((role) => [role.id, role.name]));
    return roleIds.map((id) => byId.get(id)).filter((name): name is string => Boolean(name));
  }

  private async saveCreatedUser(
    result: UserEditorResult,
    context: UserEditorContext,
  ): Promise<void> {
    const plan = buildUserCreatePlan(result, context, this.currentDepartmentId());
    const authorization = await this.authorizeUserCreate(plan.needsStepUp);
    if (!authorization.authorized) {
      return;
    }
    await this.runMutation(
      () => this.userApi.createUser(plan.createRequest, authorization.token),
      `已创建 ${result.displayName}`,
    );
  }

  private async authorizeUserCreate(
    needsStepUp: boolean,
  ): Promise<{ authorized: boolean; token?: string }> {
    if (needsStepUp) {
      const token = await this.stepUp(
        'users.sensitive',
        '敏感操作需要再认证',
        '创建带有角色、非启用状态或跨部门归属的用户前，请验证当前管理员身份。',
      );
      return { authorized: Boolean(token), token };
    }
    return { authorized: await this.moduleUnlock.ensure('users', '用户管理') };
  }

  private currentDepartmentId(): number | null {
    return this.auth.currentUser()?.departmentId ?? null;
  }

  private async runMutation<T>(
    action: () => Promise<T>,
    success: string,
    onWritten?: (result: T) => void,
  ): Promise<boolean> {
    this.busy.set(true);
    try {
      const result = await action();
      this.mutationSequence += 1;
      onWritten?.(result);
      await this.auth.refreshSession();
      this.snackBar.open(success, '关闭', { duration: 3000 });
      const [refreshed] = await Promise.all([this.loadData(), this.loadStats()]);
      return refreshed;
    } catch (error) {
      this.showError(error, '操作失败，请稍后重试');
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  private async stepUp(
    scope: import('../../core/auth.service').StepUpScope,
    title: string,
    message: string,
  ): Promise<string | undefined> {
    const credentials = await this.stepUpCredentials(title, message);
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

  private stepUpCredentials(
    title: string,
    message: string,
  ): Promise<StepUpCredentials | undefined> {
    return firstValueFrom(
      this.dialog.open(StepUpDialog, { data: { title, message } }).afterClosed(),
    );
  }

  private userQuery(): UserListQuery {
    const [sortBy, sortDirection] = this.sortOption().split(':') as [
      UserListQuery['sortBy'],
      UserListQuery['sortDirection'],
    ];
    const keyword = this.search().trim();
    return {
      page: this.page(),
      pageSize: this.pageSize,
      ...(keyword ? { keyword } : {}),
      ...(this.roleFilter() !== 'all' ? { role: this.roleFilter() } : {}),
      ...(this.statusFilter() !== 'all'
        ? { status: this.statusFilter() as UserListQuery['status'] }
        : {}),
      ...(this.mfaFilter() !== 'all' ? { mfaEnabled: this.mfaFilter() === 'enabled' } : {}),
      sortBy,
      sortDirection,
    };
  }

  private filterGrantableRoles(roles: Role[]): Role[] {
    return roles.filter((role) => this.canGrantSuperAdmin() || role.code !== 'super_admin');
  }

  private async runBatchMutation(
    scope: import('../../core/auth.service').StepUpScope,
    credentials: StepUpCredentials,
    action: (token: string) => Promise<unknown>,
    success: string,
    onWritten?: () => void,
  ): Promise<void> {
    this.busy.set(true);
    try {
      const token = await this.auth.issueStepUp(
        scope,
        credentials.currentPassword,
        credentials.totpCode,
      );
      await action(token.token);
      this.mutationSequence += 1;
      onWritten?.();
      await this.auth.refreshSession();
      await Promise.all([this.loadData(), this.loadStats()]);
      this.snackBar.open(success, '关闭', { duration: 3000 });
    } catch (error) {
      this.showError(error, '批量操作失败，未保存任何变更');
    } finally {
      this.busy.set(false);
    }
  }

  private confirm(
    title: string,
    message: string,
    confirmLabel: string,
    danger = true,
  ): Promise<boolean> {
    return firstValueFrom(
      this.dialog
        .open(ConfirmDialog, {
          data: { title, message, confirmLabel, danger },
        })
        .afterClosed(),
    ).then(Boolean);
  }

  private showError(error: unknown, fallback: string): void {
    this.snackBar.open(apiErrorMessage(error, fallback), '关闭', { duration: 5000 });
  }

  private isCurrentUserId(id: string): boolean {
    return String(this.auth.currentUser()?.id ?? '') === id;
  }

  initials(name: string): string {
    return name
      .split(' ')
      .map((n) => n[0])
      .slice(0, 2)
      .join('')
      .toUpperCase();
  }
}

interface ParsedRouteState {
  member: string | null;
  search: string;
  page: number;
  role: string;
  status: string;
  mfa: 'all' | 'enabled' | 'disabled';
  sort: string;
}

function parseRouteState(
  params: ParamMap,
  statusOptions: readonly { value: string }[],
  mfaOptions: readonly { value: 'all' | 'enabled' | 'disabled' }[],
  sortOptions: readonly { value: string }[],
): ParsedRouteState {
  const page = Number(params.get('page'));
  return {
    member: params.get('member'),
    search: params.get('search') ?? '',
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
    role: params.get('role') || 'all',
    status: selectedOption(statusOptions, params.get('status')),
    mfa: selectedOption(mfaOptions, params.get('mfa')) as 'all' | 'enabled' | 'disabled',
    sort: selectedOption(sortOptions, params.get('sort')),
  };
}

function selectedOption(options: readonly { value: string }[], value: string | null): string {
  return options.find((option) => option.value === value)?.value ?? options[0].value;
}

function buildUserEditPlan(
  user: User,
  result: UserEditorResult,
  context: UserEditorContext,
): UserEditPlan {
  const changes = buildUserEditChanges(user, result, context);
  const updateNeedsStepUp =
    changes.statusChanged || changes.passwordChanged || changes.departmentChanged;
  const updateNeeded = changes.basicChanged || updateNeedsStepUp;
  return {
    updateRequest: buildUpdateUserRequest(result, changes),
    updateNeeded,
    updateNeedsStepUp,
    rolesChanged: changes.rolesChanged,
  };
}

function buildUserEditChanges(
  user: User,
  result: UserEditorResult,
  context: UserEditorContext,
): UserEditChanges {
  const email = result.email || null;
  return {
    basicChanged: result.displayName !== user.name || (email ?? '') !== user.email,
    statusChanged: context.canManageStatus && result.status !== user.status,
    passwordChanged: context.canResetPassword && Boolean(result.password),
    departmentChanged: isDepartmentChanged(
      context.canManageDepartment,
      result.departmentId,
      user.departmentId,
    ),
    rolesChanged: hasRolesChanged(user, result, context),
  };
}

function buildUpdateUserRequest(
  result: UserEditorResult,
  changes: UserEditChanges,
): UpdateUserRequest {
  const request: UpdateUserRequest = {
    displayName: result.displayName,
    email: result.email || null,
  };
  if (changes.statusChanged) {
    request.status = result.status;
  }
  if (changes.passwordChanged) {
    request.password = result.password;
  }
  if (changes.departmentChanged) {
    request.departmentId = result.departmentId;
  }
  return request;
}

function buildUserCreatePlan(
  result: UserEditorResult,
  context: UserEditorCapabilities,
  currentDepartmentId: number | null,
): UserCreatePlan {
  const departmentChanged = isDepartmentChanged(
    context.canManageDepartment,
    result.departmentId,
    currentDepartmentId,
  );
  const needsStepUp =
    (context.canManageStatus && result.status !== 'active') ||
    (context.canManageRoles && result.roleIds.length > 0) ||
    departmentChanged;
  return {
    createRequest: buildCreateUserRequest(result, context),
    needsStepUp,
  };
}

function buildCreateUserRequest(
  result: UserEditorResult,
  context: UserEditorCapabilities,
): CreateUserRequest {
  const request: CreateUserRequest = {
    username: result.username,
    password: result.password,
    displayName: result.displayName,
    email: result.email || null,
  };
  if (context.canManageStatus) {
    request.status = result.status;
  }
  if (context.canManageRoles) {
    request.roleIds = result.roleIds.map(Number);
  }
  if (context.canManageDepartment && result.departmentId > 0) {
    request.departmentId = result.departmentId;
  }
  return request;
}

function isDepartmentChanged(
  canManageDepartment: boolean,
  nextDepartmentId: number,
  currentDepartmentId: number | null,
): boolean {
  return canManageDepartment && nextDepartmentId > 0 && nextDepartmentId !== currentDepartmentId;
}

function hasRolesChanged(
  user: User,
  result: UserEditorResult,
  context: UserEditorContext,
): boolean {
  if (!context.canManageRoles) {
    return false;
  }
  const currentRoleIds = context.roles
    .filter((role) => role.isActive && user.roles.includes(role.name))
    .map((role) => role.id);
  return !sameValues(currentRoleIds, result.roleIds);
}

function sameValues(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value) => right.includes(value));
}

function toMemberEditorResult(user: User, payload: MemberPanelSavePayload): UserEditorResult {
  return {
    username: user.username,
    password: '',
    displayName: payload.displayName,
    email: payload.email,
    status: user.status,
    roleIds: payload.roleIds,
    departmentId: payload.departmentId,
  };
}

function findSelectedMember(
  users: readonly User[],
  memberId: string | null,
  detached: User | null,
): User | undefined {
  if (!memberId) {
    return undefined;
  }
  return (
    users.find((user) => user.id === memberId) ?? (detached?.id === memberId ? detached : undefined)
  );
}
