import { DatePipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { MatMenuModule } from '@angular/material/menu';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { AuditLogApiService } from '../../core/api/audit-log-api.service';
import { apiErrorMessage } from '../../core/api-error';
import { AuditLogResponse } from '../../generated/api/models/audit-log-response';
import {
  CodeBadgeComponent,
  EmptyStateComponent,
  ListToolbarComponent,
  PageHeaderComponent,
  PaginationBarComponent,
  TableSkeletonComponent,
} from '../../shared/ui';
import { ACTION_LABELS } from '../../core/audit-action-labels';

const TARGET_LABELS: Record<string, string> = {
  user: '用户',
  role: '角色',
  department: '部门',
};

const ACTION_OPTIONS = Object.entries(ACTION_LABELS).map(([value, label]) => ({ value, label }));

@Component({
  selector: 'app-audit-logs',
  imports: [
    DatePipe,
    MatIconModule,
    MatMenuModule,
    MatTooltipModule,
    PageHeaderComponent,
    ListToolbarComponent,
    TableSkeletonComponent,
    EmptyStateComponent,
    CodeBadgeComponent,
    PaginationBarComponent,
  ],
  templateUrl: './audit-logs.html',
  styleUrl: './audit-logs.scss',
})
export class AuditLogs implements OnInit {
  private readonly auditLogApi = inject(AuditLogApiService);
  private requestSequence = 0;

  readonly logs = signal<AuditLogResponse[]>([]);
  readonly loading = signal(true);
  readonly hasLoaded = signal(false);
  readonly error = signal<string | null>(null);
  readonly keyword = signal('');
  readonly action = signal('');
  readonly page = signal(1);
  readonly pageSize = 20;
  readonly total = signal(0);
  readonly nextCursor = signal<string | null>(null);
  readonly expandedDetailIds = signal<ReadonlySet<number>>(new Set());
  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.total() / this.pageSize)));
  readonly hasActiveFilters = computed(
    () => this.keyword().trim().length > 0 || this.action().length > 0,
  );
  readonly actionOptions = ACTION_OPTIONS;
  private readonly pageCursors = new Map<number, string | undefined>([[1, undefined]]);

  ngOnInit(): void {
    void this.load();
  }

  search(value: string): void {
    this.keyword.set(value);
    this.resetPagination();
    void this.load();
  }

  filterAction(value: string): void {
    this.action.set(value);
    this.resetPagination();
    void this.load();
  }

  resetFilters(): void {
    this.keyword.set('');
    this.action.set('');
    this.resetPagination();
    void this.load();
  }

  retry(): void {
    void this.load();
  }

  goToPage(page: number): void {
    const next = Math.min(Math.max(1, page), this.totalPages());
    if (next === this.page()) {
      return;
    }
    if (next > this.page() && !this.nextCursor()) {
      return;
    }
    if (next > this.page()) {
      this.pageCursors.set(next, this.nextCursor() ?? undefined);
    }
    this.page.set(next);
    void this.load();
  }

  actionLabel(action: string): string {
    return ACTION_LABELS[action] ?? action;
  }

  targetLabel(log: AuditLogResponse): string {
    const type = TARGET_LABELS[log.targetType] ?? log.targetType;
    return log.targetId === null ? type : `${type} #${log.targetId}`;
  }

  hasDetails(details: Record<string, unknown>): boolean {
    return Object.keys(details).length > 0;
  }

  detailText(details: Record<string, unknown>): string {
    return this.hasDetails(details) ? JSON.stringify(details) : '无附加信息';
  }

  formattedDetails(details: Record<string, unknown>): string {
    return JSON.stringify(details, null, 2);
  }

  isDetailsExpanded(id: number): boolean {
    return this.expandedDetailIds().has(id);
  }

  toggleDetails(id: number): void {
    this.expandedDetailIds.update((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  private async load(): Promise<void> {
    const requestSequence = ++this.requestSequence;
    this.loading.set(true);
    this.error.set(null);
    try {
      const page = await this.auditLogApi.getAuditLogs(
        this.page(),
        this.pageSize,
        this.keyword(),
        this.action(),
        this.pageCursors.get(this.page()),
      );
      if (requestSequence !== this.requestSequence) {
        return;
      }
      this.logs.set(page.items);
      this.total.set(page.total);
      this.nextCursor.set(page.nextCursor ?? null);
      this.expandedDetailIds.set(new Set());
      this.hasLoaded.set(true);
    } catch (error) {
      if (requestSequence === this.requestSequence) {
        this.error.set(apiErrorMessage(error, '审计日志加载失败，请稍后重试'));
      }
    } finally {
      if (requestSequence === this.requestSequence) {
        this.loading.set(false);
      }
    }
  }

  private resetPagination(): void {
    this.page.set(1);
    this.pageCursors.clear();
    this.pageCursors.set(1, undefined);
    this.nextCursor.set(null);
  }
}
