import { Component, effect, inject, input, output } from '@angular/core';
import { MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

@Component({
  selector: 'app-dialog-shell',
  host: { '[class.sheet]': "size() === 'sheet'" },
  imports: [MatIconModule, MatTooltipModule],
  template: `
    <div
      class="editor-dialog dialog-shell"
      [class.compact-dialog]="size() === 'compact'"
      [class.wide-dialog]="size() === 'wide'"
    >
      <header class="shell-header">
        <div class="shell-heading">
          @if (icon()) {
            <span
              class="shell-icon"
              [class.tone-danger]="tone() === 'danger'"
              [class.tone-warning]="tone() === 'warning'"
              aria-hidden="true"
            >
              <mat-icon aria-hidden="true">{{ icon() }}</mat-icon>
            </span>
          }
          <div class="shell-titles">
            <h2>{{ title() }}</h2>
            @if (subtitle()) {
              <p class="shell-subtitle">{{ subtitle() }}</p>
            }
          </div>
        </div>
        @if (closable()) {
          <button
            type="button"
            class="shell-close-btn"
            aria-label="关闭"
            matTooltip="关闭"
            [disabled]="busy()"
            (click)="onClose()"
          >
            <mat-icon aria-hidden="true">close</mat-icon>
          </button>
        }
      </header>

      <div class="shell-toolbar">
        <ng-content select="[dialogToolbar]" />
      </div>

      <div class="shell-body custom-scrollbar">
        <ng-content />
      </div>

      <footer class="shell-footer">
        <ng-content select="[dialogFooter]" />
      </footer>
    </div>
  `,
  styles: `
    :host {
      display: block;
    }

    .dialog-shell {
      display: flex;
      flex-direction: column;
      width: min(760px, calc(100vw - var(--ui-space-8)));
      max-height: calc(100dvh - var(--ui-space-8));
      padding: 0;
      overflow: hidden;
      background: var(--ui-color-surface-panel);
      color: var(--ui-color-text-primary);
    }

    :host(.sheet),
    :host(.sheet) .dialog-shell {
      width: 100%;
      height: 100%;
      max-height: none;
    }

    .dialog-shell.compact-dialog {
      width: min(520px, calc(100vw - var(--ui-space-8)));
    }

    .dialog-shell.wide-dialog {
      width: min(960px, calc(100vw - var(--ui-space-8)));
    }

    .shell-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--ui-space-4);
      padding: var(--ui-space-5) var(--ui-space-6);
      border-bottom: 1px solid var(--ui-color-border);
      flex-shrink: 0;
    }

    .shell-heading {
      display: flex;
      align-items: center;
      gap: var(--ui-space-3);
      min-width: 0;
    }

    .shell-icon {
      flex: 0 0 auto;
      width: 36px;
      height: 36px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border-radius: var(--ui-radius-lg);
      background: var(--ui-color-primary-soft);
      color: var(--ui-color-on-primary-soft);
    }

    .shell-icon mat-icon {
      width: 20px;
      height: 20px;
      font-size: 20px;
    }

    .shell-icon.tone-danger {
      background: var(--ui-color-error-soft);
      color: var(--ui-color-error);
    }

    .shell-icon.tone-warning {
      background: var(--ui-color-warning-soft);
      color: var(--ui-color-warning);
    }

    .shell-titles {
      min-width: 0;
    }

    .shell-titles h2 {
      margin: 0;
      font-size: 20px;
      font-weight: 600;
      line-height: 26px;
      color: var(--ui-color-text-primary);
    }

    .shell-subtitle {
      margin: var(--ui-space-1) 0 0;
      font-size: 13px;
      line-height: 20px;
      color: var(--ui-color-text-secondary);
    }

    .shell-close-btn {
      flex: 0 0 auto;
      width: var(--ui-control-md);
      height: var(--ui-control-md);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      border: none;
      border-radius: var(--ui-radius-md);
      background: transparent;
      color: var(--ui-color-text-tertiary);
      cursor: pointer;
      transition:
        background-color var(--ui-duration-fast) var(--ui-ease-standard),
        color var(--ui-duration-fast) var(--ui-ease-standard);
    }

    .shell-close-btn mat-icon {
      width: 20px;
      height: 20px;
      font-size: 20px;
    }

    .shell-close-btn:hover:not(:disabled) {
      background: var(--ui-color-hover);
      color: var(--ui-color-text-primary);
    }

    .shell-close-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    .shell-toolbar:empty,
    .shell-footer:empty {
      display: none;
    }

    .shell-toolbar {
      flex-shrink: 0;
      padding: var(--ui-space-3) var(--ui-space-6);
      border-bottom: 1px solid var(--ui-color-border);
      background: var(--ui-hover);
    }

    .shell-body {
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      overscroll-behavior: contain;
      padding: var(--ui-space-5) var(--ui-space-6);
    }

    .shell-footer {
      flex-shrink: 0;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: flex-end;
      gap: var(--ui-space-3);
      padding: var(--ui-space-4) var(--ui-space-6);
      border-top: 1px solid var(--ui-color-border);
      background: var(--ui-hover);
    }

    @media (max-height: 500px) {
      .dialog-shell {
        overflow-y: auto;
      }

      .shell-body {
        flex: none;
        overflow: visible;
      }
    }

    @media (max-width: 640px) {
      .shell-header,
      .shell-toolbar,
      .shell-body,
      .shell-footer {
        padding-left: var(--ui-space-4);
        padding-right: var(--ui-space-4);
      }

      .shell-header {
        padding-top: var(--ui-space-4);
        padding-bottom: var(--ui-space-4);
      }

      .shell-body {
        padding-top: var(--ui-space-4);
        padding-bottom: var(--ui-space-4);
      }
    }
  `,
})
export class DialogShellComponent {
  readonly title = input.required<string>();
  readonly subtitle = input<string | null>(null);
  readonly icon = input<string | null>(null);
  readonly tone = input<'primary' | 'danger' | 'warning'>('primary');
  readonly size = input<'compact' | 'editor' | 'wide' | 'sheet'>('editor');
  readonly closable = input(true);
  readonly busy = input(false);
  readonly closed = output<void>();

  private readonly dialogRef = inject(MatDialogRef, { optional: true });

  constructor() {
    effect(() => {
      if (this.dialogRef) {
        this.dialogRef.disableClose = this.busy();
      }
    });
  }

  protected onClose(): void {
    if (this.busy()) {
      return;
    }
    this.closed.emit();
    this.dialogRef?.close();
  }
}
