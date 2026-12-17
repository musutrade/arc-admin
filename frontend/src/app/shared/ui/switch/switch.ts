import { Component, input, model, output } from '@angular/core';
import { FormValueControl } from '@angular/forms/signals';

@Component({
  selector: 'app-switch',
  template: `
    <button
      type="button"
      role="switch"
      class="switch-root"
      [class.is-checked]="value()"
      [class.is-disabled]="disabled()"
      [attr.aria-checked]="value()"
      [attr.aria-label]="ariaLabel()"
      [disabled]="disabled()"
      (click)="toggle()"
      (keydown)="onKeydown($event)"
      (blur)="touch.emit()"
    >
      <span class="switch-track" aria-hidden="true">
        <span class="switch-thumb"></span>
      </span>
      @if (label()) {
        <span class="switch-label">{{ label() }}</span>
      }
    </button>
  `,
  styles: `
    :host {
      display: inline-flex;
      vertical-align: middle;
    }

    .switch-root {
      display: inline-flex;
      align-items: center;
      gap: var(--ui-space-2);
      padding: 0;
      border: 0;
      background: transparent;
      color: var(--ui-color-text-primary);
      font: inherit;
      cursor: pointer;

      &.is-disabled,
      &:disabled {
        cursor: not-allowed;
        opacity: 0.55;
      }
    }

    .switch-track {
      position: relative;
      display: inline-flex;
      align-items: center;
      width: 38px;
      height: 22px;
      padding: 2px;
      border: 1px solid var(--ui-switch-border-off);
      border-radius: var(--ui-radius-pill);
      background: var(--ui-switch-track-off);
      transition:
        background-color var(--ui-duration-fast) var(--ui-ease-standard),
        border-color var(--ui-duration-fast) var(--ui-ease-standard);
    }

    .switch-root.is-checked .switch-track {
      border-color: var(--ui-switch-border-on);
      background: var(--ui-switch-track-on);
    }

    .switch-thumb {
      box-sizing: border-box;
      width: 16px;
      height: 16px;
      border: 1px solid var(--ui-switch-thumb-border);
      border-radius: 50%;
      background: var(--ui-switch-thumb);
      box-shadow: var(--ui-shadow-sm);
      transform: translateX(0);
      transition:
        transform var(--ui-duration-fast) var(--ui-ease-standard),
        border-color var(--ui-duration-fast) var(--ui-ease-standard);
    }

    .switch-root.is-checked .switch-thumb {
      border-color: var(--ui-switch-thumb-border-on);
      transform: translateX(16px);
    }

    .switch-label {
      font-size: var(--ui-size-body);
      color: var(--ui-color-text-primary);
    }

    @media (forced-colors: active) {
      .switch-track {
        border: 1px solid ButtonText;
      }

      .switch-root.is-checked .switch-track {
        background: Highlight;
        border-color: Highlight;
      }

      .switch-thumb {
        background: ButtonText;
      }
    }
  `,
})
export class SwitchComponent implements FormValueControl<boolean> {
  readonly value = model(false);
  readonly label = input<string | null>(null);
  readonly ariaLabel = input<string | null>(null);
  readonly disabled = input(false);
  readonly readonly = input(false);
  readonly touch = output<void>();

  toggle(): void {
    if (this.disabled() || this.readonly()) {
      return;
    }
    this.value.update((current) => !current);
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      this.toggle();
    }
  }
}
