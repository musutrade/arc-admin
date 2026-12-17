import { Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

export type RoleIconColor = 'primary' | 'success' | 'warning' | 'danger' | 'neutral';
export type RoleIconSize = 'md' | 'lg';

@Component({
  selector: 'app-role-icon',
  imports: [MatIconModule],
  host: {
    class: 'role-icon',
    '[attr.data-color]': 'color()',
    '[attr.data-size]': 'size()',
    '[class.is-muted]': 'muted()',
    'aria-hidden': 'true',
  },
  template: `<mat-icon aria-hidden="true">{{ icon() }}</mat-icon>`,
  styles: `
    :host {
      --role-color: var(--ui-color-text-secondary);
      flex-shrink: 0;
      width: 36px;
      height: 36px;
      display: inline-grid;
      place-items: center;
      border-radius: var(--ui-radius-md);
      color: var(--role-color);
      background: linear-gradient(
        140deg,
        color-mix(in srgb, var(--role-color) 7%, var(--ui-color-surface-panel)),
        color-mix(in srgb, var(--role-color) 22%, var(--ui-color-surface-panel))
      );
      box-shadow: inset 0 1px 0 var(--ui-rim);
    }

    :host([data-color='primary']) {
      --role-color: var(--ui-brand-700);
    }

    :host([data-color='success']) {
      --role-color: var(--ui-color-success);
    }

    :host([data-color='warning']) {
      --role-color: var(--ui-color-warning);
    }

    :host([data-color='danger']) {
      --role-color: var(--ui-color-error);
    }

    :host([data-color='neutral']) {
      --role-color: var(--ui-color-text-secondary);
    }

    :host(.is-muted) {
      --role-color: var(--ui-text-3);
    }

    mat-icon {
      font-size: 20px;
      width: 20px;
      height: 20px;
    }

    :host([data-size='lg']) {
      width: 44px;
      height: 44px;

      mat-icon {
        font-size: 24px;
        width: 24px;
        height: 24px;
      }
    }
  `,
})
export class RoleIconComponent {
  readonly icon = input.required<string>();
  readonly color = input<RoleIconColor>('neutral');
  readonly size = input<RoleIconSize>('md');
  readonly muted = input(false);
}
