import { Component, input, model, output, viewChild } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ButtonDirective } from '../button/button';
import { SearchInputComponent } from '../search-input/search-input';
import { Segment, SegmentedComponent } from '../segmented/segmented';

@Component({
  selector: 'app-list-toolbar',
  imports: [
    ButtonDirective,
    MatIconModule,
    MatTooltipModule,
    SearchInputComponent,
    SegmentedComponent,
  ],
  host: { class: 'filter-bar' },
  template: `
    <ng-content select="[toolbarLeading]" />
    @if (segments(); as segmentOptions) {
      <app-segmented
        [ariaLabel]="segmentAriaLabel()"
        [options]="segmentOptions"
        [(value)]="segmentValue"
      />
    }
    <app-search-input
      [(value)]="search"
      [placeholder]="searchPlaceholder()"
      [ariaLabel]="searchAriaLabel()"
      [compact]="true"
      [debounceMs]="searchDebounceMs()"
      (searchChange)="searchCommitted.emit($event)"
    />
    <ng-content select="[toolbarActions]" />
    @if (showReset()) {
      <button
        type="button"
        appButton
        variant="ghost"
        size="sm"
        tone="primary"
        (click)="resetFilters.emit()"
        [disabled]="resetDisabled()"
        [attr.aria-label]="resetAriaLabel()"
        [matTooltip]="resetTooltip()"
      >
        <mat-icon aria-hidden="true">restart_alt</mat-icon>
      </button>
    }
  `,
  styles: `
    app-search-input {
      margin-inline-start: auto;
      max-width: 280px;
    }

    @container (max-width: 768px) {
      app-segmented {
        width: 100%;
      }

      app-search-input {
        flex: 1;
        min-width: 0;
        max-width: none;
        margin: 0;
      }
    }
  `,
})
export class ListToolbarComponent {
  readonly segments = input<readonly Segment[] | null>(null);
  readonly segmentAriaLabel = input('按条件筛选');
  readonly segmentValue = model('');
  readonly search = model('');
  readonly searchPlaceholder = input('搜索');
  readonly searchAriaLabel = input('搜索');
  readonly searchDebounceMs = input(0);
  readonly showReset = input(true);
  readonly resetDisabled = input(false);
  readonly resetAriaLabel = input('重置筛选条件');
  readonly resetTooltip = input('重置筛选');
  readonly searchCommitted = output<string>();
  readonly resetFilters = output<void>();

  private readonly segmented = viewChild(SegmentedComponent);

  restoreSegmentSelection(value: string): void {
    this.segmented()?.restoreSelection(value);
  }
}
