import { Component, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { ButtonDirective } from '../button/button';

@Component({
  selector: 'app-empty-state',
  imports: [ButtonDirective, MatIconModule],
  template: `
    <div
      class="empty-state"
      [class.is-error]="tone() === 'error'"
      [class.is-compact]="compact()"
      [attr.role]="tone() === 'error' ? 'alert' : 'status'"
    >
      <mat-icon aria-hidden="true">{{ icon() }}</mat-icon>
      <p class="empty-title">{{ message() }}</p>
      @if (description()) {
        <p class="empty-description">{{ description() }}</p>
      }
      @if (actionLabel()) {
        <button type="button" appButton variant="glass" (click)="action.emit()">
          @if (actionIcon()) {
            <mat-icon aria-hidden="true">{{ actionIcon() }}</mat-icon>
          }
          <span>{{ actionLabel() }}</span>
        </button>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
    }

    .empty-state {
      padding: var(--ui-space-12) var(--ui-space-4);
      text-align: center;
    }

    .empty-state.is-compact {
      padding: var(--ui-space-8) var(--ui-space-4);
    }

    .empty-state.is-error mat-icon {
      color: var(--ui-color-error);
    }

    .empty-title {
      color: var(--ui-color-text-secondary);
      font-weight: 500;
    }

    .empty-description {
      max-width: 420px;
      color: var(--ui-color-text-tertiary);
      font-size: 13px;
    }
  `,
})
export class EmptyStateComponent {
  readonly icon = input('inbox');
  readonly message = input.required<string>();
  readonly description = input<string | null>(null);
  readonly tone = input<'neutral' | 'error'>('neutral');
  readonly compact = input(false);
  readonly actionLabel = input<string | null>(null);
  readonly actionIcon = input<string | null>(null);
  readonly action = output<void>();
}
