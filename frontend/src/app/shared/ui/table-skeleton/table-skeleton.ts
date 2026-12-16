import { Component, computed, input } from '@angular/core';

@Component({
  selector: 'app-table-skeleton',
  template: `
    <div class="skeleton-wrap" role="status" [attr.aria-label]="ariaLabel()">
      <span class="visually-hidden">{{ ariaLabel() }}</span>
      @for (row of rowIndexes(); track row) {
        <div class="skeleton-row" [style.--skeleton-cols]="columns()">
          @for (col of colIndexes(); track col) {
            <span class="skeleton-bar" [class.is-short]="col === columns() - 1"></span>
          }
        </div>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
    }

    .skeleton-wrap {
      display: flex;
      flex-direction: column;
      padding: var(--ui-space-4);
      gap: var(--ui-space-3);
    }

    .skeleton-row {
      display: grid;
      grid-template-columns: repeat(var(--skeleton-cols, 5), minmax(0, 1fr));
      gap: var(--ui-space-4);
      align-items: center;
      padding: var(--ui-space-3) var(--ui-space-2);
      border-bottom: 1px solid var(--ui-color-border);
    }

    .skeleton-row:last-child {
      border-bottom: none;
    }

    .skeleton-bar {
      display: block;
      height: 14px;
      border-radius: var(--ui-radius-sm);
      background: linear-gradient(
        90deg,
        var(--ui-color-surface-muted) 25%,
        var(--ui-color-surface-strong) 50%,
        var(--ui-color-surface-muted) 75%
      );
      background-size: 200% 100%;
      animation: skeleton-shimmer 1.4s ease-in-out infinite;
    }

    .skeleton-bar.is-short {
      width: 64%;
      justify-self: end;
    }

    @keyframes skeleton-shimmer {
      0% {
        background-position: 200% 0;
      }
      100% {
        background-position: -200% 0;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .skeleton-bar {
        animation: none;
      }
    }
  `,
})
export class TableSkeletonComponent {
  readonly rows = input(5);
  readonly columns = input(5);
  readonly ariaLabel = input('正在加载数据');

  protected readonly rowIndexes = computed(() =>
    Array.from({ length: Math.max(1, this.rows()) }, (_, index) => index),
  );

  protected readonly colIndexes = computed(() =>
    Array.from({ length: Math.max(1, this.columns()) }, (_, index) => index),
  );
}
