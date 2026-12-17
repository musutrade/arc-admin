import {
  Component,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  model,
  output,
  viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

@Component({
  selector: 'app-search-input',
  imports: [MatIconModule, MatTooltipModule],
  host: {
    '[attr.placeholder]': 'null',
    '(document:keydown./)': 'focusShortcut($event)',
  },
  template: `
    <div class="search-input-wrap" [class.is-compact]="compact()">
      <mat-icon class="search-leading-icon" aria-hidden="true">search</mat-icon>
      <input
        #search
        type="search"
        [value]="value()"
        [placeholder]="placeholder()"
        [attr.aria-label]="ariaLabel()"
        [disabled]="disabled()"
        (input)="onInput($event)"
        (keydown.escape)="onEscape($event)"
      />
      @if (!value() && !disabled()) {
        <kbd aria-hidden="true">/</kbd>
      }
      @if (clearable() && value().length > 0 && !disabled()) {
        <button
          type="button"
          class="search-clear-btn"
          aria-label="清空搜索"
          matTooltip="清空搜索"
          (click)="clear()"
        >
          <mat-icon aria-hidden="true">close</mat-icon>
        </button>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
      flex: 1;
      min-width: min(240px, 100%);
    }

    .search-input-wrap {
      position: relative;
      display: flex;
      align-items: center;
      width: 100%;
    }

    kbd {
      position: absolute;
      right: 14px;
      color: var(--ui-text-3);
      font: 500 12px var(--ui-font-sans);
      pointer-events: none;
    }
    .search-input-wrap:focus-within kbd {
      display: none;
    }
    .search-leading-icon {
      position: absolute;
      left: var(--ui-space-3);
      width: 18px;
      height: 18px;
      font-size: 18px;
      color: var(--ui-color-text-tertiary);
      pointer-events: none;
    }

    input {
      width: 100%;
      min-height: var(--ui-control-sm);
      padding: 0 38px 0 40px;
      border: 1px solid transparent;
      border-radius: var(--ui-radius-pill);
      background: var(--ui-hover);
      font-family: inherit;
      font-size: 13px;
      color: var(--ui-color-text-primary);
      transition:
        border-color var(--ui-duration-fast) var(--ui-ease-standard),
        box-shadow var(--ui-duration-fast) var(--ui-ease-standard);
    }

    input::-webkit-search-cancel-button {
      -webkit-appearance: none;
      appearance: none;
    }

    input::placeholder {
      color: var(--ui-color-text-tertiary);
    }

    input:focus,
    input:focus-visible {
      border-color: var(--ui-color-primary);
      box-shadow: var(--ui-focus-ring);
      outline: none;
    }

    input:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }

    .search-input-wrap.is-compact input {
      min-height: var(--ui-control-sm);
      font-size: 13px;
    }

    .search-clear-btn {
      position: absolute;
      right: var(--ui-space-2);
      width: 28px;
      height: 28px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      border: none;
      border-radius: var(--ui-radius-pill);
      background: transparent;
      color: var(--ui-color-text-tertiary);
      cursor: pointer;
      transition:
        background-color var(--ui-duration-fast) var(--ui-ease-standard),
        color var(--ui-duration-fast) var(--ui-ease-standard);
    }

    .search-clear-btn mat-icon {
      width: 16px;
      height: 16px;
      font-size: 16px;
    }

    .search-clear-btn:hover {
      background: var(--ui-color-hover);
      color: var(--ui-color-text-primary);
    }

    @media (max-width: 768px) {
      :host {
        min-width: 100%;
      }

      kbd {
        display: none;
      }
      .search-input-wrap input,
      .search-input-wrap.is-compact input {
        min-height: var(--ui-control-md);
      }

      .search-clear-btn {
        width: var(--ui-control-md);
        height: var(--ui-control-md);
        right: 0;
      }
    }
  `,
})
export class SearchInputComponent {
  readonly value = model('');
  readonly placeholder = input('搜索...');
  readonly ariaLabel = input.required<string>();
  readonly debounceMs = input(0);
  readonly clearable = input(true);
  readonly compact = input(false);
  readonly disabled = input(false);
  readonly searchChange = output<string>();

  private readonly destroyRef = inject(DestroyRef);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pendingValue: string | null = null;

  constructor() {
    effect(() => {
      if (this.pendingValue !== null && this.value() !== this.pendingValue) {
        this.cancelTimer();
      }
    });
    this.destroyRef.onDestroy(() => this.cancelTimer());
  }

  private readonly search = viewChild.required<ElementRef<HTMLInputElement>>('search');

  protected focusShortcut(event: Event): void {
    if (event.defaultPrevented) return;
    if (
      event.target instanceof HTMLElement &&
      event.target.closest('input, textarea, select, [contenteditable], [role="dialog"]')
    )
      return;
    const input = this.search().nativeElement;
    if (
      input.disabled ||
      !input.getClientRects().length ||
      input.ownerDocument.querySelector(
        '[aria-modal="true"], .cdk-overlay-pane [role="menu"], mat-dialog-container',
      )
    )
      return;
    event.preventDefault();
    input.focus();
  }

  protected onInput(event: Event): void {
    const next = (event.target as HTMLInputElement).value;
    this.value.set(next);
    this.scheduleEmit(next);
  }

  protected onEscape(event: Event): void {
    if (!this.value()) {
      return;
    }
    event.stopPropagation();
    this.clear();
  }

  clear(): void {
    this.cancelTimer();
    this.value.set('');
    this.searchChange.emit('');
  }

  private scheduleEmit(next: string): void {
    this.cancelTimer();
    const delay = this.debounceMs();
    if (delay <= 0) {
      this.searchChange.emit(next);
      return;
    }
    this.pendingValue = next;
    this.timer = setTimeout(() => {
      this.flushPendingEmit();
    }, delay);
  }

  private flushPendingEmit(): void {
    const expected = this.pendingValue;
    this.timer = null;
    this.pendingValue = null;
    if (expected !== null && this.value() === expected) {
      this.searchChange.emit(expected);
    }
  }

  private cancelTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.pendingValue = null;
  }
}
