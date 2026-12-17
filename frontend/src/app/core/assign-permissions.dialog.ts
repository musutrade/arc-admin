import { Component, computed, inject, signal } from '@angular/core';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { Permission, PermissionGroup, PermissionType, RolePermissionRow } from './models';
import {
  ButtonDirective,
  CodeBadgeComponent,
  DialogShellComponent,
  EmptyStateComponent,
  SearchInputComponent,
  StatusBadgeComponent,
  StatusBadgeTone,
} from '../shared/ui';

export interface AssignPermissionsData {
  role: RolePermissionRow;
  groups: PermissionGroup[];
  assigned: string[];
}

const PERMISSION_TYPE_META: Record<PermissionType, { label: string; tone: StatusBadgeTone }> = {
  menu: { label: '菜单', tone: 'info' },
  button: { label: '按钮', tone: 'feature' },
  api: { label: 'API', tone: 'success' },
};

@Component({
  selector: 'app-assign-permissions-dialog',
  imports: [
    ButtonDirective,
    CodeBadgeComponent,
    DialogShellComponent,
    EmptyStateComponent,
    MatCheckboxModule,
    MatDialogModule,
    MatIconModule,
    SearchInputComponent,
    StatusBadgeComponent,
  ],
  templateUrl: './assign-permissions.dialog.html',
  styleUrl: './assign-permissions.dialog.scss',
})
export class AssignPermissionsDialog {
  readonly data = inject<AssignPermissionsData>(MAT_DIALOG_DATA);
  private readonly dialogRef = inject(MatDialogRef<AssignPermissionsDialog>);

  readonly search = signal('');
  readonly assigned = signal<Set<string>>(new Set(this.data.assigned));

  /** 过滤后的权限分组(供模板渲染) */
  readonly filteredGroups = computed(() => {
    const term = this.search().trim().toLowerCase();
    return this.data.groups
      .map((g) => ({
        ...g,
        permissions: g.permissions.filter((p) => this.matchesTerm(p, term)),
      }))
      .filter((g) => g.permissions.length > 0);
  });

  /** 可见(过滤后)权限 id 列表 */
  readonly visibleIds = computed<string[]>(() =>
    this.filteredGroups().flatMap((g) => g.permissions.map((p) => p.id)),
  );

  readonly selectedCount = computed(() => this.assigned().size);
  readonly visibleCount = computed(() => this.visibleIds().length);
  readonly selectedVisibleCount = computed(
    () => this.visibleIds().filter((id) => this.assigned().has(id)).length,
  );

  readonly allVisibleChecked = computed(() => {
    const visible = this.visibleIds();
    return visible.length > 0 && visible.every((id) => this.assigned().has(id));
  });

  readonly someVisibleChecked = computed(() => {
    const visible = this.visibleIds();
    return visible.some((id) => this.assigned().has(id)) && !this.allVisibleChecked();
  });

  searchPermissions(value: string): void {
    this.search.set(value);
  }

  togglePermission(id: string, checked: boolean): void {
    this.assigned.update((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }

  selectAll(): void {
    this.applyIds(this.visibleIds(), true);
  }

  clearSelection(): void {
    this.applyIds(this.visibleIds(), false);
  }

  invertSelection(): void {
    this.assigned.update((current) => {
      const next = new Set(current);
      this.visibleIds().forEach((id) => {
        if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }
      });
      return next;
    });
  }

  groupSelectedCount(group: PermissionGroup): number {
    const assigned = this.assigned();
    return group.permissions.filter((p) => assigned.has(p.id)).length;
  }

  isGroupAllChecked(group: PermissionGroup): boolean {
    return (
      group.permissions.length > 0 && this.groupSelectedCount(group) === group.permissions.length
    );
  }

  isGroupSomeChecked(group: PermissionGroup): boolean {
    const count = this.groupSelectedCount(group);
    return count > 0 && count < group.permissions.length;
  }

  toggleGroup(group: PermissionGroup, checked: boolean): void {
    this.applyIds(
      group.permissions.map((p) => p.id),
      checked,
    );
  }

  isAssigned(p: Permission): boolean {
    return this.assigned().has(p.id);
  }

  permissionTypeLabel(type: PermissionType): string {
    return PERMISSION_TYPE_META[type].label;
  }

  permissionTypeTone(type: PermissionType): StatusBadgeTone {
    return PERMISSION_TYPE_META[type].tone;
  }

  onCancel(): void {
    this.dialogRef.close();
  }

  onSave(): void {
    this.dialogRef.close([...this.assigned()]);
  }

  private applyIds(ids: readonly string[], checked: boolean): void {
    this.assigned.update((current) => {
      const next = new Set(current);
      ids.forEach((id) => {
        if (checked) {
          next.add(id);
        } else {
          next.delete(id);
        }
      });
      return next;
    });
  }

  private matchesTerm(permission: Permission, term: string): boolean {
    if (!term) {
      return true;
    }
    return (
      permission.name.toLowerCase().includes(term) ||
      permission.code.toLowerCase().includes(term) ||
      permission.description.toLowerCase().includes(term)
    );
  }
}
