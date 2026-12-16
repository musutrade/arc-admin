import { Component, input } from '@angular/core';

@Component({
  selector: 'app-page-header',
  template: `
    <header class="page-header">
      <div class="page-header-copy">
        <h1>{{ title() }}</h1>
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
  readonly description = input<string | null>(null);
}
