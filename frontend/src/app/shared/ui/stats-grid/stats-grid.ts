import { Component, input } from '@angular/core';
import { StatCard } from '../../../core/models';

@Component({
  selector: 'app-stats-grid',
  template: `
    <section class="stats-grid" [attr.aria-label]="ariaLabel()">
      @for (stat of items(); track stat.label) {
        <article class="stat-card">
          <p class="stat-label">{{ stat.label }}</p>
          <div class="stat-value-row">
            <h3>{{ stat.value }}</h3>
            @if (stat.trend) {
              <span
                class="stat-trend"
                [class.success]="stat.trendTone === 'success'"
                [class.warning]="stat.trendTone === 'warning'"
                [class.danger]="stat.trendTone === 'danger'"
              >
                {{ stat.trend }}
              </span>
            }
            @if (stat.pulse) {
              <span class="stat-pulse" aria-hidden="true"></span>
            }
          </div>
        </article>
      }
    </section>
  `,
  styles: `
    :host {
      display: block;
    }
  `,
})
export class StatsGridComponent {
  readonly items = input.required<readonly StatCard[]>();
  readonly ariaLabel = input('数据概览');
}
