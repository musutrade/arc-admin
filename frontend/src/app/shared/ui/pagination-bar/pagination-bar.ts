import { Component, computed, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

@Component({
  selector: 'app-pagination-bar',
  imports: [MatIconModule, MatTooltipModule],
  template: `
    <div class="table-footer" [class.has-selection]="highlight()">
      <div class="footer-leading">
        <ng-content select="[paginationLeading]" />
        <span class="page-info" aria-live="polite">{{ resolvedSummary() }}</span>
      </div>

      @if (mode() === 'numbered') {
        <nav class="pagination" aria-label="分页导航">
          <button
            type="button"
            class="page-btn"
            aria-label="上一页"
            matTooltip="上一页"
            [disabled]="disabled() || page() <= 1"
            (click)="goTo(page() - 1)"
          >
            <mat-icon aria-hidden="true">chevron_left</mat-icon>
          </button>

          @for (item of visiblePages(); track $index) {
            @if (item === '...') {
              <span class="page-ellipsis" aria-hidden="true">...</span>
            } @else {
              <button
                type="button"
                class="page-num"
                [class.active]="item === page()"
                [attr.aria-current]="item === page() ? 'page' : null"
                [disabled]="disabled()"
                (click)="goTo(item)"
              >
                {{ item }}
              </button>
            }
          }

          <button
            type="button"
            class="page-btn"
            aria-label="下一页"
            matTooltip="下一页"
            [disabled]="disabled() || page() >= totalPages()"
            (click)="goTo(page() + 1)"
          >
            <mat-icon aria-hidden="true">chevron_right</mat-icon>
          </button>
        </nav>
      } @else if (mode() === 'cursor') {
        <nav class="pagination" aria-label="分页导航">
          <button
            type="button"
            class="page-btn"
            aria-label="上一页"
            matTooltip="上一页"
            [disabled]="disabled() || page() <= 1"
            (click)="goTo(page() - 1)"
          >
            <mat-icon aria-hidden="true">chevron_left</mat-icon>
          </button>
          <span class="page-indicator">第 {{ page() }} / {{ totalPages() }} 页</span>
          <button
            type="button"
            class="page-btn"
            aria-label="下一页"
            matTooltip="下一页"
            [disabled]="disabled() || !canGoNext()"
            (click)="goTo(page() + 1)"
          >
            <mat-icon aria-hidden="true">chevron_right</mat-icon>
          </button>
        </nav>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
    }

    .table-footer.has-selection {
      background: var(--ui-color-primary-soft);
      border-top-color: var(--ui-color-primary-border);
    }

    .footer-leading {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--ui-space-3);
    }

    .page-indicator {
      padding: 0 var(--ui-space-2);
      font-size: 13px;
      color: var(--ui-color-text-secondary);
      white-space: nowrap;
    }
  `,
})
export class PaginationBarComponent {
  readonly mode = input<'numbered' | 'cursor' | 'summary'>('numbered');
  readonly page = input(1);
  readonly pageSize = input(10);
  readonly total = input(0);
  readonly itemCount = input<number | null>(null);
  readonly hasNext = input<boolean | null>(null);
  readonly summaryText = input<string | null>(null);
  readonly highlight = input(false);
  readonly disabled = input(false);
  readonly pageChange = output<number>();

  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.total() / this.pageSize())));

  readonly canGoNext = computed(() => {
    const explicit = this.hasNext();
    return explicit !== null ? explicit : this.page() < this.totalPages();
  });

  readonly resolvedSummary = computed(() => {
    const custom = this.summaryText();
    if (custom !== null) {
      return custom;
    }
    const total = this.total();
    if (total === 0) {
      return '显示第 0-0 条，共 0 条';
    }
    const start = (this.page() - 1) * this.pageSize() + 1;
    const count = this.itemCount();
    const end = count !== null ? start + count - 1 : Math.min(this.page() * this.pageSize(), total);
    return `显示第 ${start}-${Math.max(start, end)} 条，共 ${total} 条`;
  });

  readonly visiblePages = computed<(number | '...')[]>(() => {
    const total = this.totalPages();
    const current = this.page();
    if (total <= 5) {
      return Array.from({ length: total }, (_, index) => index + 1);
    }
    const pages: (number | '...')[] = [1];
    if (current > 3) {
      pages.push('...');
    }
    const start = Math.max(2, current - 1);
    const end = Math.min(total - 1, current + 1);
    for (let index = start; index <= end; index++) {
      pages.push(index);
    }
    if (current < total - 2) {
      pages.push('...');
    }
    pages.push(total);
    return pages;
  });

  protected goTo(nextPage: number): void {
    const bounded = Math.max(1, Math.min(this.totalPages(), nextPage));
    if (bounded !== this.page()) {
      this.pageChange.emit(bounded);
    }
  }
}
