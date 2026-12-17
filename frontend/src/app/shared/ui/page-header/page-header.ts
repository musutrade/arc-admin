import { Component, input } from '@angular/core';

@Component({
  selector: 'app-page-header',
  template: `
    <header class="page-header">
      <div class="page-header-copy">
        <h1>
          {{ title() }}
          @if (count() !== null) {
            <span class="page-count"> {{ count() }}</span>
          }
        </h1>
        @if (description()) {
          <p>{{ description() }}</p>
        }
      </div>
      <div class="header-actions">
        <ng-content select="[pageHeaderActions]" />
      </div>
    </header>
  `,
  styles: `
    :host {
      display: block;
    }

    .page-header-copy {
      min-width: 0;
    }

    .header-actions:empty {
      display: none;
    }
  `,
})
export class PageHeaderComponent {
  readonly title = input.required<string>();
  readonly count = input<number | string | null>(null);
  readonly description = input<string | null>(null);
}
