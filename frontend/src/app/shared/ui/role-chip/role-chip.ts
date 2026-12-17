import { Component, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

export type RoleChipTone = 'primary' | 'success' | 'warning' | 'danger' | 'neutral';

@Component({
  selector: 'app-role-chip',
  imports: [MatIconModule],
  template: `
    @if (action()) {
      <button
        type="button"
        class="role-chip is-action"
        [disabled]="disabled()"
        [attr.aria-expanded]="expanded()"
        [attr.aria-label]="ariaLabel()"
        (click)="pressed.emit()"
      >
        @if (icon()) {
          <mat-icon aria-hidden="true">{{ icon() }}</mat-icon>
        }
        <span>{{ label() }}</span>
      </button>
    } @else {
      <span class="role-chip" [attr.data-tone]="tone()">
        <span class="role-chip-dot" aria-hidden="true"></span>
        <span>{{ label() }}</span>
      </span>
    }
  `,
  styles: `
    :host {
      display: inline-flex;
      max-width: 100%;
      vertical-align: middle;
    }

    .role-chip {
      display: inline-flex;
      align-items: center;
      padding: 4px 12px 4px 10px;
      gap: 7px;
      border: 1px solid var(--ui-hair);
      border-radius: var(--ui-radius-pill);
      background: var(--ui-color-surface-panel);
      color: var(--ui-color-text-primary);
      font: 550 12.5px/1.3 var(--ui-font-sans);
      overflow-wrap: anywhere;
    }

    .role-chip-dot {
      flex: 0 0 8px;
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--chip-dot, var(--ui-text-3));
    }

    .role-chip[data-tone='primary'] {
      --chip-dot: var(--ui-brand-500);
    }

    .role-chip[data-tone='success'] {
      --chip-dot: var(--ui-color-success);
    }

    .role-chip[data-tone='warning'] {
      --chip-dot: var(--ui-color-warning);
    }

    .role-chip[data-tone='danger'] {
      --chip-dot: var(--ui-color-error);
    }

    .role-chip.is-action {
      background: transparent;
      border-style: dashed;
      color: var(--ui-color-text-secondary);
      cursor: pointer;
      padding: 4px 10px;
      gap: 4px;
      transition:
        background-color var(--ui-duration-fast) var(--ui-ease-standard),
        border-color var(--ui-duration-fast) var(--ui-ease-standard),
        color var(--ui-duration-fast) var(--ui-ease-standard);

      mat-icon {
        width: 15px;
        height: 15px;
        font-size: 15px;
      }

      &:hover:not(:disabled) {
        background: var(--ui-brand-soft);
        border-color: var(--ui-brand-500);
        color: var(--ui-brand-700);
      }

      &:disabled {
        opacity: 0.55;
        cursor: not-allowed;
      }
    }

    @media (forced-colors: active) {
      .role-chip {
        border: 1px solid CanvasText;
      }
      .role-chip-dot {
        background: CanvasText;
      }
    }
  `,
})
export class RoleChipComponent {
  readonly label = input.required<string>();
  readonly tone = input<RoleChipTone>('neutral');
  readonly action = input(false);
  readonly icon = input<string | null>(null);
  readonly disabled = input(false);
  readonly expanded = input<boolean | null>(null);
  readonly ariaLabel = input<string | null>(null);
  readonly pressed = output<void>();
}
