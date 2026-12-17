import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { PermissionApiService } from '../../core/api/permission-api.service';
import { Permission, PermissionGroup, PermissionType } from '../../core/models';
import { SegmentedComponent } from '../../shared/ui/segmented/segmented';
import {
  CodeBadgeComponent,
  EmptyStateComponent,
  PageHeaderComponent,
  SearchInputComponent,
  StatusBadgeComponent,
  StatusBadgeTone,
  TableSkeletonComponent,
} from '../../shared/ui';

const TYPE_META: Record<PermissionType, { icon: string; tone: StatusBadgeTone; label: string }> = {
  menu: { icon: 'table_chart', tone: 'info', label: '菜单' },
  button: { icon: 'smart_button', tone: 'feature', label: '按钮' },
  api: { icon: 'api', tone: 'success', label: 'API' },
};

interface FilteredGroup extends PermissionGroup {
  collapsed: boolean;
}

@Component({
  selector: 'app-permissions',
  imports: [
    MatIconModule,
    MatTooltipModule,
    PageHeaderComponent,
    SearchInputComponent,
    SegmentedComponent,
    TableSkeletonComponent,
    EmptyStateComponent,
    CodeBadgeComponent,
    StatusBadgeComponent,
  ],
  templateUrl: './permissions.html',
  styleUrl: './permissions.scss',
})
export class PermissionsPage implements OnInit {
  readonly groups = signal<PermissionGroup[]>([]);
  readonly loading = signal(true);
  readonly hasLoaded = signal(false);
  readonly error = signal<string | null>(null);
  readonly search = signal('');
  readonly typeFilter = signal<'all' | PermissionType>('all');
  readonly collapsed = signal<Set<string>>(new Set());

  /** 类型元数据暴露给模板 */
  readonly typeMeta = TYPE_META;

  readonly typeOptions = computed(() => {
    const counts = { menu: 0, button: 0, api: 0 };
    for (const group of this.groups()) {
      for (const permission of group.permissions) {
        counts[permission.type]++;
      }
    }
    return [
      { value: 'all', label: '全部', count: counts.menu + counts.button + counts.api },
      { value: 'menu', label: TYPE_META.menu.label, count: counts.menu },
      { value: 'button', label: TYPE_META.button.label, count: counts.button },
      { value: 'api', label: TYPE_META.api.label, count: counts.api },
    ];
  });
  private requestSequence = 0;

  private readonly permissionApi = inject(PermissionApiService);

  readonly isSearching = computed(() => this.search().trim().length > 0);
  readonly isFiltering = computed(() => this.isSearching() || this.typeFilter() !== 'all');

  readonly filteredGroups = computed<FilteredGroup[]>(() => {
    const term = this.search().trim().toLowerCase();
    const type = this.typeFilter();
    const collapsedIds = this.collapsed();
    return this.groups()
      .map((group) => ({
        ...group,
        collapsed: term.length === 0 && collapsedIds.has(group.id),
        permissions: group.permissions.filter((permission) =>
          matchesPermission(permission, term, type),
        ),
      }))
      .filter((group) => group.permissions.length > 0);
  });

  /** 当前筛选结果中的权限总数 */
  readonly totalCount = computed(() =>
    this.filteredGroups().reduce((acc, g) => acc + g.permissions.length, 0),
  );

  ngOnInit(): void {
    void this.loadGroups();
  }

  retry(): void {
    void this.loadGroups();
  }

  private async loadGroups(): Promise<void> {
    const requestSequence = ++this.requestSequence;
    this.loading.set(true);
    this.error.set(null);
    try {
      const groups = await this.permissionApi.getPermissionGroups();
      if (requestSequence !== this.requestSequence) {
        return;
      }
      this.groups.set(groups);
      this.hasLoaded.set(true);
    } catch {
      if (requestSequence === this.requestSequence) {
        this.error.set('权限数据加载失败，请稍后重试');
      }
    } finally {
      if (requestSequence === this.requestSequence) {
        this.loading.set(false);
      }
    }
  }

  toggleGroup(id: string): void {
    if (this.isSearching()) {
      return;
    }
    this.collapsed.update((s) => {
      const next = new Set(s);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  searchPermissions(value: string): void {
    this.search.set(value);
  }

  applyTypeFilter(value: string): void {
    this.typeFilter.set(value as 'all' | PermissionType);
  }

  resetFilters(): void {
    this.search.set('');
    this.typeFilter.set('all');
  }
}

function matchesPermission(
  permission: Permission,
  term: string,
  type: 'all' | PermissionType,
): boolean {
  const matchType = type === 'all' || permission.type === type;
  const matchTerm =
    !term ||
    permission.name.toLowerCase().includes(term) ||
    permission.code.toLowerCase().includes(term) ||
    permission.description.toLowerCase().includes(term);
  return matchType && matchTerm;
}
