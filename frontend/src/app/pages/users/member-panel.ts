import { CdkTrapFocus } from '@angular/cdk/a11y';
import { BreakpointObserver } from '@angular/cdk/layout';
import { DatePipe } from '@angular/common';
import {
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterLink } from '@angular/router';
import { AuditLogApiService } from '../../core/api/audit-log-api.service';
import { AuthService } from '../../core/auth.service';
import { Role, User } from '../../core/models';
import { AuditLogResponse } from '../../generated/api/models/audit-log-response';
import { StatusBadgeTone } from '../../shared/ui';
import { ACTION_LABELS } from '../audit-logs/audit-action-labels';

@Component({
  selector: 'app-member-panel',
  imports: [CdkTrapFocus, DatePipe, MatIconModule, MatMenuModule, MatTooltipModule, RouterLink],
  templateUrl: './member-panel.html',
  styleUrl: './member-panel.scss',
})
export class MemberPanel {
  readonly user = input.required<User>();
  readonly initials = input.required<string>();
  readonly department = input<string | null>(null);
  readonly roleColors = input.required<ReadonlyMap<string, Role['color']>>();
  readonly status = input.required<{ label: string; tone: StatusBadgeTone }>();
  readonly canWrite = input(false);
  readonly canResetPassword = input(false);
  readonly canManageStatus = input(false);
  readonly canManageRoles = input(false);
  readonly canDelete = input(false);
  readonly busy = input(false);
  readonly closed = output<void>();
  readonly edited = output<'roles' | 'profile'>();
  readonly passwordReset = output<void>();
  readonly statusChanged = output<void>();
  readonly deleted = output<void>();
  private readonly auth = inject(AuthService);
  private readonly auditApi = inject(AuditLogApiService);
  private readonly sheet = viewChild.required<ElementRef<HTMLElement>>('sheet');
  private readonly compact = toSignal(inject(BreakpointObserver).observe('(max-width: 1280px)'));
  readonly expanded = signal(false);
  readonly overlay = computed(() => this.expanded() || this.compact()?.matches === true);
  readonly canReadAudit = computed(() => this.auth.hasPermission('audit:logs:read'));
  readonly isSelf = computed(() => String(this.auth.currentUser()?.id) === this.user().id);
  readonly actions = ACTION_LABELS;
  readonly logs = signal<AuditLogResponse[]>([]);
  readonly activityState = signal<'loading' | 'ready' | 'error'>('loading');

  constructor() {
    effect((cleanup) => {
      if (!this.canReadAudit()) return;
      const id = Number(this.user().id);
      let current = true;
      cleanup(() => {
        current = false;
      });
      this.activityState.set('loading');
      // 接口仅支持关键字搜索，在可见的近期记录中精确匹配目标用户。
      void this.auditApi
        .getAuditLogs(1, 50, 'user')
        .then((result) => {
          if (!current) return;
          const matching = result.items.filter(
            (log) => log.targetType === 'user' && log.targetId === id,
          );
          this.logs.set(matching.slice(0, 3));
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
}
