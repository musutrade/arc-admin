import { Clipboard } from '@angular/cdk/clipboard';
import { Component, DestroyRef, inject, input, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

@Component({
  selector: 'app-code-badge',
  imports: [MatIconModule, MatTooltipModule],
  template: `
    <span class="code-badge-wrap" [class.is-truncated]="truncate()">
      <code
        class="code-value"
        [class.variant-accent]="variant() === 'accent'"
        [matTooltip]="truncate() ? value() : ''"
        >{{ value() }}</code
      >
      @if (copyable()) {
        <button
          type="button"
          class="copy-btn"
          [class.is-copied]="copied()"
          [attr.aria-label]="copied() ? '已复制' : copyLabel()"
          [matTooltip]="copied() ? '已复制' : copyLabel()"
          (click)="copy($event)"
        >
          <mat-icon aria-hidden="true">{{ copied() ? 'check' : 'content_copy' }}</mat-icon>
        </button>
      }
      <span class="visually-hidden" aria-live="polite">{{ announcement() }}</span>
    </span>
  `,
  styles: `
    :host {
      display: inline-flex;
      max-width: 100%;
      vertical-align: middle;
    }

    .code-badge-wrap {
      display: inline-flex;
      align-items: center;
      gap: var(--ui-space-1);
      max-width: 100%;
      min-width: 0;
    }

    .code-value {
      display: inline-block;
      padding: 2px var(--ui-space-2);
      border-radius: var(--ui-radius-sm);
      background: var(--ui-color-surface-muted);
      color: var(--ui-color-text-secondary);
      font-family: var(--ui-font-mono);
      font-size: 12px;
      line-height: 18px;
      word-break: break-all;
    }

    .code-value.variant-accent {
      background: var(--ui-color-primary-soft);
      color: var(--ui-color-on-primary-soft);
      font-weight: 500;
    }

    .code-badge-wrap.is-truncated .code-value {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      word-break: normal;
    }

    .copy-btn {
      flex: 0 0 auto;
      width: 24px;
      height: 24px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      border: none;
      border-radius: var(--ui-radius-sm);
      background: transparent;
      color: var(--ui-color-text-tertiary);
      cursor: pointer;
      transition:
        background-color var(--ui-duration-fast) var(--ui-ease-standard),
        color var(--ui-duration-fast) var(--ui-ease-standard);
    }

    @media (max-width: 768px) {
      .copy-btn {
        width: var(--ui-control-md);
        height: var(--ui-control-md);
      }
    }

    .copy-btn mat-icon {
      width: 15px;
      height: 15px;
      font-size: 15px;
    }

    .copy-btn:hover {
      background: var(--ui-color-hover);
      color: var(--ui-color-primary);
    }

    .copy-btn.is-copied {
      color: var(--ui-color-success);
    }
  `,
})
export class CodeBadgeComponent {
  readonly value = input.required<string>();
  readonly copyable = input(true);
  readonly truncate = input(false);
  readonly copyLabel = input('复制编码');
  readonly variant = input<'muted' | 'accent'>('muted');

  readonly copied = signal(false);
  readonly announcement = signal('');

  private readonly destroyRef = inject(DestroyRef);
  private readonly clipboard = inject(Clipboard);
  private resetTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => this.clearTimer());
  }

  async copy(event?: Event): Promise<void> {
    event?.stopPropagation();
    const ok = await this.writeClipboard(this.value());
    this.copied.set(ok);
    this.announcement.set(ok ? '已复制到剪贴板' : '复制失败，请手动复制');
    this.clearTimer();
    this.resetTimer = setTimeout(() => {
      this.copied.set(false);
      this.announcement.set('');
      this.resetTimer = null;
    }, 2000);
  }

  private async writeClipboard(text: string): Promise<boolean> {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // 回退到 CDK 同步剪贴板复制（兼容非 HTTPS 或受限环境）
    }
    return this.clipboard.copy(text);
  }

  private clearTimer(): void {
    if (this.resetTimer !== null) {
      clearTimeout(this.resetTimer);
      this.resetTimer = null;
    }
  }
}
