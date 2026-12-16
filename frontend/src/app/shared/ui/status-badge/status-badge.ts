import { Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

export type StatusBadgeTone =
  | 'active'
  | 'inactive'
  | 'suspended'
  | 'success'
  | 'warning'
  | 'danger'
  | 'info'
  | 'neutral'
  | 'feature';

@Component({
  selector: 'app-status-badge',
  imports: [MatIconModule],
  template: `
    <span
      class="status-badge"
      [class.st-active]="tone() === 'active' || tone() === 'success'"
      [class.st-suspended]="tone() === 'suspended' || tone() === 'warning'"
      [class.st-danger]="tone() === 'danger'"
      [class.st-info]="tone() === 'info'"
      [class.st-feature]="tone() === 'feature'"
      [class.is-compact]="size() === 'sm'"
    >
      @if (icon()) {
        <mat-icon class="badge-icon" aria-hidden="true">{{ icon() }}</mat-icon>
      } @else if (dot()) {
        <span class="status-dot" aria-hidden="true"></span>
      }
      <span>{{ label() }}</span>
    </span>
  `,
  styles: `
    :host {
      display: inline-flex;
      vertical-align: middle;
    }

    .status-badge.st-danger {
      background: var(--ui-color-error-soft);
      color: var(--ui-color-error);
    }

    .status-badge.st-info {
      background: var(--ui-color-info-soft);
      color: var(--ui-color-info);
    }

    .status-badge.st-feature {
      background: var(--ui-color-feature-soft);
      color: var(--ui-color-feature);
    }

    .status-badge.is-compact {
      padding: 2px var(--ui-space-2);
      font-size: 12px;
      gap: 4px;
    }

    .badge-icon {
      width: 14px;
      height: 14px;
      font-size: 14px;
      line-height: 14px;
    }
  `,
})
export class StatusBadgeComponent {
  readonly label = input.required<string>();
  readonly tone = input<StatusBadgeTone>('neutral');
  readonly dot = input(true);
  readonly icon = input<string | null>(null);
  readonly size = input<'sm' | 'md'>('md');
}
