import { Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';

export type AlertBannerTone = 'error' | 'warning' | 'info' | 'success' | 'loading';

const DEFAULT_ICONS: Record<AlertBannerTone, string> = {
  error: 'error',
  warning: 'warning',
  info: 'info',
  success: 'check_circle',
  loading: '',
};

@Component({
  selector: 'app-alert-banner',
  imports: [MatIconModule, MatProgressSpinnerModule],
  template: `
    <div
      class="alert-banner"
      [class.tone-error]="tone() === 'error'"
      [class.tone-warning]="tone() === 'warning'"
      [class.tone-info]="tone() === 'info'"
      [class.tone-success]="tone() === 'success'"
      [class.tone-loading]="tone() === 'loading'"
      [attr.role]="isAlert() ? 'alert' : 'status'"
      [attr.aria-live]="isAlert() ? 'assertive' : 'polite'"
    >
      @if (tone() === 'loading') {
        <mat-progress-spinner mode="indeterminate" diameter="18" aria-hidden="true" />
      } @else {
        <mat-icon aria-hidden="true">{{ resolvedIcon() }}</mat-icon>
      }
      <span class="alert-message">{{ message() }}</span>
    </div>
  `,
  styles: `
    :host {
      display: block;
    }

    .alert-banner {
      display: flex;
      align-items: flex-start;
      gap: var(--ui-space-2);
      padding: var(--ui-space-3) var(--ui-space-4);
      border: 1px solid var(--ui-color-border);
      border-radius: var(--ui-radius-lg);
      font-size: 13px;
      line-height: 20px;
    }

    .alert-banner mat-icon {
      flex: 0 0 auto;
      width: 18px;
      height: 18px;
      margin-top: 1px;
      font-size: 18px;
      line-height: 18px;
    }

    .alert-message {
      flex: 1;
      min-width: 0;
    }

    .tone-error {
      border-color: var(--ui-color-error-border);
      background: var(--ui-color-error-soft);
      color: var(--ui-color-error);
    }

    .tone-warning {
      border-color: var(--ui-color-warning-border);
      background: var(--ui-color-warning-soft);
      color: var(--ui-color-warning);
    }

    .tone-info {
      border-color: var(--ui-color-info-border);
      background: var(--ui-color-info-soft);
      color: var(--ui-color-info);
    }

    .tone-success {
      border-color: var(--ui-color-success-border);
      background: var(--ui-color-success-soft);
      color: var(--ui-color-success);
    }

    .tone-loading {
      border-color: var(--ui-color-border);
      background: var(--ui-color-surface-subtle);
      color: var(--ui-color-text-secondary);
      align-items: center;
    }
  `,
})
export class AlertBannerComponent {
  readonly tone = input<AlertBannerTone>('info');
  readonly message = input.required<string>();
  readonly icon = input<string | null>(null);

  protected readonly isAlert = computed(() => this.tone() === 'error' || this.tone() === 'warning');
  protected readonly resolvedIcon = computed(() => this.icon() ?? DEFAULT_ICONS[this.tone()]);
}
