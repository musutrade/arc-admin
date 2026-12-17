import { CdkTrapFocus } from '@angular/cdk/a11y';
import { BreakpointObserver } from '@angular/cdk/layout';
import { DatePipe, formatDate } from '@angular/common';
import {
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormField, email, form, maxLength, required, submit } from '@angular/forms/signals';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuditLogApiService } from '../../core/api/audit-log-api.service';
import { AuthService } from '../../core/auth.service';
import { ConfirmDialog } from '../../core/confirm.dialog';
import { Role, User } from '../../core/models';
import { Department } from '../../features/departments/models/department.model';
import { AuditLogResponse } from '../../generated/api/models/audit-log-response';
import {
  AvatarComponent,
  ButtonDirective,
  RoleChipComponent,
  RolePicker,
  StatusBadgeComponent,
  StatusBadgeTone,
  TimelineComponent,
  TimelineItem,
} from '../../shared/ui';
import { ACTION_LABELS } from '../../core/audit-action-labels';

export interface MemberPanelSavePayload {
  displayName: string;
  email: string;
  departmentId: number;
  roleIds: string[];
  draftSnapshot?: string;
}

export function duplicateActiveRoleNames(roles: readonly Role[]): ReadonlySet<string> {
  const counts = new Map<string, number>();
  for (const role of roles) {
    if (!role.isActive) continue;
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

export function hasAmbiguousAssignedRole(user: User, allRoles: readonly Role[]): boolean {
  const duplicates = duplicateActiveRoleNames(allRoles);
  return user.roles.some((name) => duplicates.has(name));
}

@Component({
  selector: 'app-member-panel',
  imports: [
    AvatarComponent,
    ButtonDirective,
    CdkTrapFocus,
    DatePipe,
    FormField,
    MatDialogModule,
    MatIconModule,
    MatMenuModule,
    MatTooltipModule,
    RoleChipComponent,
    RolePicker,
    RouterLink,
    StatusBadgeComponent,
    TimelineComponent,
  ],
  templateUrl: './member-panel.html',
  styleUrl: './member-panel.scss',
})
export class MemberPanel {
  readonly user = input.required<User>();
  readonly initials = input.required<string>();
  readonly department = input<string | null>(null);
  readonly departments = input<readonly Department[]>([]);
  readonly roles = input<readonly Role[]>([]);
  readonly allRoles = input<readonly Role[]>([]);
  readonly roleColors = input.required<ReadonlyMap<string, Role['color']>>();
  readonly status = input.required<{ label: string; tone: StatusBadgeTone }>();
  readonly canWrite = input(false);
  readonly canResetPassword = input(false);
  readonly canManageStatus = input(false);
  readonly canManageRoles = input(false);
  readonly canManageDepartment = input(false);
  readonly canDelete = input(false);
  readonly busy = input(false);
  readonly closed = output<void>();
  readonly saved = output<MemberPanelSavePayload>();
  readonly passwordReset = output<void>();
  readonly statusChanged = output<void>();
  readonly deleted = output<void>();

  private readonly auth = inject(AuthService);
  private readonly auditApi = inject(AuditLogApiService);
  private readonly dialog = inject(MatDialog);
  private readonly sheet = viewChild.required<ElementRef<HTMLElement>>('sheet');
  private readonly compact = toSignal(inject(BreakpointObserver).observe('(max-width: 1280px)'));
  private loadedUserId: string | null = null;
  readonly expanded = signal(false);
  readonly overlay = computed(() => this.expanded() || this.compact()?.matches === true);
  readonly canReadAudit = computed(() => this.auth.hasPermission('audit:logs:read'));
  readonly isSelf = computed(() => String(this.auth.currentUser()?.id) === this.user().id);
  readonly roleNameAmbiguous = computed(() =>
    hasAmbiguousAssignedRole(this.user(), this.catalogRoles()),
  );
  readonly canEditRoles = computed(
    () => this.canWrite() && this.canManageRoles() && !this.isSelf() && !this.roleNameAmbiguous(),
  );
  readonly canEditDepartment = computed(
    () =>
      this.canWrite() &&
      this.canManageDepartment() &&
      !this.isSelf() &&
      this.departments().length > 0,
  );
  readonly totpEnabled = computed(() => this.user().mfaMethods.includes('totp'));
  readonly passkeyEnabled = computed(() => this.user().mfaMethods.includes('passkey'));
  readonly actions = ACTION_LABELS;
  readonly logs = signal<AuditLogResponse[]>([]);
  readonly activityState = signal<'loading' | 'ready' | 'error'>('loading');
  readonly auditTimelineItems = computed<readonly TimelineItem[]>(() =>
    this.canReadAudit()
      ? this.logs().map((log) => ({
          id: log.id,
          title: this.actions[log.action] ?? log.action,
          meta: `${formatDate(log.createdAt, 'yyyy-MM-dd HH:mm', 'en-US', '+0800')} · ${log.actorUsername || '系统任务'}`,
        }))
      : [],
  );
  readonly lastLoginTimelineItems = computed<readonly TimelineItem[]>(() => {
    const lastLogin = this.user().lastLogin;
    return [
      {
        id: 'last-login',
        title: '最近登录',
        meta: lastLogin ? formatDate(lastLogin, 'yyyy-MM-dd HH:mm', 'en-US', '+0800') : '从未登录',
      },
    ];
  });

  readonly rolePickerOpen = signal(false);
  readonly draftRoleIds = signal<string[]>([]);
  private readonly rolesTouched = signal(false);
  readonly editModel = signal({ displayName: '', email: '', departmentId: '' });
  readonly editForm = form(this.editModel, (path) => {
    required(path.displayName, { message: '请输入显示名称' });
    maxLength(path.displayName, 128, { message: '显示名称不能超过 128 个字符' });
    email(path.email, { message: '请输入有效的邮箱地址' });
  });

  readonly initialRoleIds = computed(() =>
    activeRoleIds(this.user(), this.roles(), this.catalogRoles()),
  );
  readonly displayedRoles = computed(() =>
    resolveRoleNames(
      this.user(),
      this.roles(),
      this.draftRoleIds(),
      this.canEditRoles() && this.rolesTouched(),
    ),
  );
  readonly dirty = computed(() =>
    hasDraftChanges(
      this.user(),
      this.editModel(),
      this.initialRoleIds(),
      this.draftRoleIds(),
      this.canEditRoles(),
      this.canEditDepartment(),
    ),
  );

  constructor() {
    effect(() => {
      const current = this.user();
      untracked(() => {
        if (this.loadedUserId !== current.id) {
          this.loadedUserId = current.id;
          this.resetDraftForUser(current);
        }
      });
    });

    effect(() => {
      const defaults = this.initialRoleIds();
      untracked(() => {
        if (!this.rolesTouched()) {
          this.draftRoleIds.set(defaults);
        }
      });
    });

    effect((cleanup) => {
      if (!this.canReadAudit()) return;
      const id = Number(this.user().id);
      let current = true;
      cleanup(() => {
        current = false;
      });
      this.activityState.set('loading');
      void this.auditApi
        .getAuditLogs(1, 3, '', '', undefined, { targetType: 'user', targetId: id })
        .then((result) => {
          if (!current) return;
          this.logs.set(result.items.slice(0, 3));
          this.activityState.set('ready');
        })
        .catch(() => {
          if (current) this.activityState.set('error');
        });
    });
  }

  focus(): void {
    this.sheet().nativeElement.focus({ preventScroll: true });
  }

  hasUnsavedChanges(): boolean {
    return this.dirty();
  }

  draftSnapshot(): string {
    const { displayName, email, departmentId } = this.editModel();
    return JSON.stringify([
      this.user().id,
      displayName,
      email,
      departmentId,
      [...this.draftRoleIds()].sort(),
    ]);
  }

  resetDraft(): void {
    this.loadedUserId = this.user().id;
    this.resetDraftForUser(this.user());
  }

  resetDraftIfMatches(freshUser: User, snapshot: string): boolean {
    if (this.user().id !== freshUser.id || this.draftSnapshot() !== snapshot) {
      return false;
    }
    this.loadedUserId = freshUser.id;
    this.resetDraftForUser(freshUser);
    return true;
  }

  toggleRolePicker(): void {
    this.rolePickerOpen.update((open) => !open);
  }

  updateRoles(roleIds: string[]): void {
    this.rolesTouched.set(true);
    this.draftRoleIds.set(roleIds);
  }

  save(): void {
    if (!this.canWrite() || this.busy()) {
      return;
    }
    void submit(this.editForm, async () => {
      const value = this.editModel();
      this.saved.emit({
        displayName: value.displayName.trim(),
        email: value.email.trim(),
        departmentId: Number(value.departmentId) || 0,
        roleIds: this.draftRoleIds(),
        draftSnapshot: this.draftSnapshot(),
      });
    });
  }

  async confirmDiscardIfDirty(): Promise<boolean> {
    if (!this.dirty()) {
      return true;
    }
    return Boolean(
      await firstValueFrom(
        this.dialog
          .open(ConfirmDialog, {
            data: {
              title: '放弃未保存的更改',
              message: '当前成员资料或角色有尚未保存的更改，离开后将丢失这些修改。',
              confirmLabel: '放弃更改',
              danger: true,
            },
          })
          .afterClosed(),
      ),
    );
  }

  async requestClose(): Promise<void> {
    if (await this.confirmDiscardIfDirty()) {
      this.resetDraft();
      this.closed.emit();
    }
  }

  private catalogRoles(): readonly Role[] {
    const full = this.allRoles();
    return full.length > 0 ? full : this.roles();
  }

  private resetDraftForUser(user: User): void {
    this.editForm().reset({
      displayName: user.name,
      email: user.email,
      departmentId: user.departmentId ? String(user.departmentId) : '',
    });
    this.rolesTouched.set(false);
    this.draftRoleIds.set(activeRoleIds(user, this.roles(), this.catalogRoles()));
    this.rolePickerOpen.set(false);
  }
}

function activeRoleIds(
  user: User,
  grantableRoles: readonly Role[],
  allRoles: readonly Role[],
): string[] {
  if (hasAmbiguousAssignedRole(user, allRoles)) {
    return [];
  }
  return grantableRoles
    .filter((role) => role.isActive && user.roles.includes(role.name))
    .map((role) => role.id);
}

function resolveRoleNames(
  user: User,
  roles: readonly Role[],
  draftRoleIds: readonly string[],
  useDraft: boolean,
): readonly string[] {
  if (!useDraft || roles.length === 0) {
    return user.roles;
  }
  const byId = new Map(roles.map((role) => [role.id, role.name]));
  return draftRoleIds.map((id) => byId.get(id)).filter((name): name is string => Boolean(name));
}

function hasDraftChanges(
  user: User,
  draft: { displayName: string; email: string; departmentId: string },
  initialRoles: readonly string[],
  draftRoles: readonly string[],
  canEditRoles: boolean,
  canEditDepartment: boolean,
): boolean {
  if (hasProfileChanges(user, draft, canEditDepartment)) {
    return true;
  }
  return canEditRoles && hasRoleSelectionChanges(initialRoles, draftRoles);
}

function hasProfileChanges(
  user: User,
  draft: { displayName: string; email: string; departmentId: string },
  canEditDepartment: boolean,
): boolean {
  if (draft.displayName.trim() !== user.name || draft.email.trim() !== user.email) {
    return true;
  }
  return canEditDepartment && (Number(draft.departmentId) || null) !== user.departmentId;
}

function hasRoleSelectionChanges(
  initialRoles: readonly string[],
  draftRoles: readonly string[],
): boolean {
  return (
    initialRoles.length !== draftRoles.length || initialRoles.some((id) => !draftRoles.includes(id))
  );
}
