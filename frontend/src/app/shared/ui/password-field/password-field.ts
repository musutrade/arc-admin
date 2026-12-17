import { Component, computed, input, model, output, signal } from '@angular/core';
import { FormValueControl, ValidationError, WithOptionalFieldTree } from '@angular/forms/signals';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

@Component({
  selector: 'app-password-field',
  imports: [MatIconModule, MatTooltipModule],
  host: {
    '[class.login-appearance]': "appearance() === 'login'",
    '[attr.placeholder]': 'null',
  },
  template: `
    <div class="password-field">
      <label
        [for]="controlId()"
        [class.visually-hidden]="appearance() === 'login' && placeholder()"
        >{{ label() }}</label
      >
      <div
        [class]="appearance() === 'login' ? 'login-field' : 'input-wrap'"
        [class.has-prefix]="showPrefixIcon()"
        [class.input-error]="showError()"
      >
        @if (showPrefixIcon()) {
          <mat-icon class="prefix-icon" aria-hidden="true">lock</mat-icon>
        }
        <input
          [id]="controlId()"
          [type]="visible() ? 'text' : 'password'"
          [attr.autocomplete]="autocomplete()"
          [placeholder]="placeholder()"
          [value]="value()"
          [disabled]="disabled()"
          [readOnly]="readonly()"
          [attr.cdkFocusInitial]="autoFocus() ? '' : null"
          [attr.aria-invalid]="showError()"
          [attr.aria-describedby]="describedBy()"
          (input)="updateValue($event)"
          (blur)="touch.emit()"
        />
        <button
          type="button"
          class="visibility-toggle"
          [disabled]="disabled()"
          [attr.aria-label]="toggleLabel()"
          [attr.aria-pressed]="visible()"
          [matTooltip]="toggleLabel()"
          (click)="toggleVisibility()"
        >
          <mat-icon aria-hidden="true">{{ visible() ? 'visibility_off' : 'visibility' }}</mat-icon>
        </button>
        <ng-content select="[passwordFieldSuffix]" />
      </div>
      @if (showError()) {
        <small class="field-error" [id]="errorId()" role="alert">{{ activeError() }}</small>
      } @else if (hint()) {
        <small class="field-hint" [id]="hintId()">{{ hint() }}</small>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }

    .password-field {
      display: grid;
      gap: var(--ui-space-2);
    }

    label {
      color: var(--ui-color-text-secondary);
      font-size: 13px;
      font-weight: 600;
    }

    .input-wrap {
      position: relative;
      display: flex;
      align-items: center;
    }

    .input-wrap .prefix-icon {
      position: absolute;
      left: var(--ui-space-3);
      width: 20px;
      height: 20px;
      font-size: 20px;
      color: var(--ui-color-text-tertiary);
      pointer-events: none;
    }

    .input-wrap input {
      box-sizing: border-box;
      width: 100%;
      min-width: 0;
      min-height: var(--ui-control-md);
      padding: var(--ui-space-2) 44px var(--ui-space-2) var(--ui-space-3);
      border: 1px solid var(--ui-color-border-strong);
      border-radius: var(--ui-radius-md);
      background: var(--ui-color-surface-panel);
      color: var(--ui-color-text-primary);
      font: inherit;
      transition:
        border-color var(--ui-duration-fast) var(--ui-ease-standard),
        box-shadow var(--ui-duration-fast) var(--ui-ease-standard);
    }

    .input-wrap.has-prefix input {
      padding-left: 40px;
    }

    .input-wrap input::placeholder {
      color: var(--ui-color-text-tertiary);
    }

    .input-wrap input:focus,
    .input-wrap input:focus-visible {
      border-color: var(--ui-color-primary);
      box-shadow: var(--ui-focus-ring);
      outline: none;
    }

    input:disabled {
      opacity: 0.65;
      background: var(--ui-color-surface-subtle);
      cursor: not-allowed;
    }

    .input-error input {
      border-color: var(--ui-color-error);
    }

    .input-error input:focus,
    .input-error input:focus-visible {
      border-color: var(--ui-color-error);
      box-shadow: var(--ui-error-focus-ring);
      outline: none;
    }

    .visibility-toggle {
      position: absolute;
      right: var(--ui-space-1);
      width: 32px;
      height: 32px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      border: none;
      border-radius: var(--ui-radius-md);
      background: transparent;
      color: var(--ui-color-text-secondary);
      cursor: pointer;
      transition:
        background-color var(--ui-duration-fast) var(--ui-ease-standard),
        color var(--ui-duration-fast) var(--ui-ease-standard);
    }

    @media (max-width: 768px) {
      .visibility-toggle {
        width: var(--ui-control-md);
        height: var(--ui-control-md);
      }
    }

    .visibility-toggle mat-icon {
      width: 20px;
      height: 20px;
      font-size: 20px;
    }

    .visibility-toggle:hover:not(:disabled) {
      background: var(--ui-color-hover);
      color: var(--ui-color-text-primary);
    }

    .visibility-toggle:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    .login-field:has([passwordFieldSuffix]) .visibility-toggle {
      right: 48px;
    }

    .field-error {
      color: var(--ui-color-error);
      font-size: 12px;
      line-height: 18px;
    }

    .field-hint {
      color: var(--ui-color-text-tertiary);
      font-size: 12px;
      line-height: 18px;
    }
  `,
})
export class PasswordFieldComponent implements FormValueControl<string> {
  readonly value = model('');
  readonly controlId = input.required<string>();
  readonly label = input.required<string>();
  readonly autocomplete = input<'current-password' | 'new-password'>('current-password');
  readonly placeholder = input('');
  readonly appearance = input<'standard' | 'login'>('standard');
  readonly showPrefixIcon = input(false);
  readonly autoFocus = input(false);
  readonly hint = input<string | null>(null);
  readonly fallbackError = input<string | null>(null);
  readonly disabled = input(false);
  readonly readonly = input(false);
  readonly invalid = input(false);
  readonly touched = input(false);
  readonly errors = input<readonly WithOptionalFieldTree<ValidationError>[]>([]);
  readonly touch = output<void>();

  readonly visible = signal(false);

  protected readonly errorId = computed(() => `${this.controlId()}-error`);
  protected readonly hintId = computed(() => `${this.controlId()}-hint`);
  protected readonly activeError = computed(
    () => this.errors()[0]?.message ?? this.fallbackError(),
  );
  protected readonly showError = computed(
    () => this.touched() && this.invalid() && Boolean(this.activeError()),
  );
  protected readonly describedBy = computed(() => {
    if (this.showError()) {
      return this.errorId();
    }
    return this.hint() ? this.hintId() : null;
  });
  protected readonly toggleLabel = computed(() => (this.visible() ? '隐藏明文' : '显示明文'));

  protected toggleVisibility(): void {
    this.visible.update((current) => !current);
  }

  protected updateValue(event: Event): void {
    const target = event.target as HTMLInputElement;
    this.value.set(target.value);
  }
}
