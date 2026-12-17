import { Component, computed, input, model } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { SearchInputComponent } from '../../shared/ui';
import { SegmentedComponent } from '../../shared/ui/segmented/segmented';

@Component({
  imports: [MatIconModule, MatTooltipModule, SearchInputComponent, SegmentedComponent],
  selector: 'app-role-filter-bar',
  host: { class: 'filter-bar' },
  template: `
    <app-segmented ariaLabel="按角色状态筛选" [options]="options()" [(value)]="status" />
    <app-search-input
      [(value)]="search"
      placeholder="搜索角色名称或编码"
      ariaLabel="搜索角色名称或编码"
      [compact]="true"
    />
    <button
      type="button"
      class="reset-filters"
      (click)="reset()"
      [disabled]="status() === 'all' && !search()"
      aria-label="重置角色筛选条件"
      matTooltip="重置筛选"
    >
      <mat-icon aria-hidden="true">restart_alt</mat-icon>
    </button>
  `,
  styles: `
    app-search-input {
      margin-inline-start: auto;
      max-width: 260px;
    }

    @container (max-width: 768px) {
      app-segmented {
        width: 100%;
      }
      app-search-input {
        flex: 1;
        min-width: 0;
        max-width: none;
        margin: 0;
      }
    }
  `,
})
export class RoleFilterBar {
  readonly active = input.required<number>();
  readonly total = input.required<number>();
  readonly status = model.required<string>();
  readonly search = model.required<string>();
  protected readonly options = computed(() => [
    { value: 'all', label: '全部', count: this.total() },
    { value: 'active', label: '启用', count: this.active() },
    { value: 'inactive', label: '停用', count: this.total() - this.active() },
  ]);

  reset(): void {
    this.status.set('all');
    this.search.set('');
  }
}

export function matchesRole(
  name: string,
  code: string,
  active: boolean,
  status: string,
  search: string,
): boolean {
  const matchesStatus = status === 'all' || (status === 'active') === active;
  return matchesStatus && `${name} ${code}`.toLowerCase().includes(search.trim().toLowerCase());
}
