import { Clipboard } from '@angular/cdk/clipboard';
import { Component, inject, input, output, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { AlertBannerComponent } from '../alert-banner/alert-banner';
import { ButtonDirective } from '../button/button';

@Component({
  selector: 'app-recovery-codes-panel',
  imports: [MatIconModule, AlertBannerComponent, ButtonDirective],
  template: `
    <div class="recovery-panel">
      <app-alert-banner tone="warning" [message]="warningText()" />

      <div class="recovery-grid">
        @for (code of codes(); track code) {
          <code>{{ code }}</code>
        }
      </div>

      <div class="recovery-actions">
        <button type="button" appButton variant="glass" (click)="copyAll()">
          <mat-icon aria-hidden="true">{{ copied() ? 'check' : 'content_copy' }}</mat-icon>
          <span>{{ copied() ? '已复制全部' : '复制恢复码' }}</span>
        </button>
        <button type="button" appButton variant="glass" (click)="download()">
          <mat-icon aria-hidden="true">download</mat-icon>
          <span>下载恢复码 (.txt)</span>
        </button>
        <button type="button" appButton variant="brand" (click)="primaryAction.emit()">
          <span>{{ primaryLabel() }}</span>
          @if (primaryIcon()) {
            <mat-icon aria-hidden="true">{{ primaryIcon() }}</mat-icon>
          }
        </button>
      </div>
    </div>
  `,
  styles: `
    :host {
      display: block;
    }

    .recovery-panel {
      display: grid;
      gap: var(--ui-space-4);
    }

    .recovery-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr));
      gap: var(--ui-space-2);
    }

    .recovery-grid code {
      display: block;
      padding: var(--ui-space-2) var(--ui-space-3);
      border: 1px solid var(--ui-color-border);
      border-radius: var(--ui-radius-md);
      background: var(--ui-color-surface-subtle);
      color: var(--ui-color-text-primary);
      text-align: center;
      font-family: var(--ui-font-mono);
      font-size: 13px;
      letter-spacing: 0.04em;
      overflow-wrap: anywhere;
    }

    .recovery-actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: var(--ui-space-2);
    }

    @media (max-width: 520px) {
      .recovery-grid {
        grid-template-columns: 1fr;
      }

      .recovery-actions {
        flex-direction: column;
      }
    }
  `,
})
export class RecoveryCodesPanelComponent {
  readonly codes = input.required<readonly string[]>();
  readonly warningText = input('恢复码只显示一次，请立即安全保存。');
  readonly filename = input('arc-admin-recovery-codes.txt');
  readonly primaryLabel = input.required<string>();
  readonly primaryIcon = input<string | null>('arrow_forward');
  readonly primaryAction = output<void>();

  readonly copied = signal(false);

  private readonly clipboard = inject(Clipboard);

  async copyAll(): Promise<void> {
    const text = this.codes().join('\n');
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        this.copied.set(true);
        return;
      }
    } catch {
      // 回退到 CDK 剪贴板复制
    }
    this.copied.set(this.clipboard.copy(text));
  }

  download(): void {
    const content = this.codes().join('\n') + '\n';
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = this.filename();
    link.click();
    URL.revokeObjectURL(url);
  }
}
