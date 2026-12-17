import { PercentPipe } from '@angular/common';
import { Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { StatCard } from '../../../core/models';

@Component({
  selector: 'app-stats-grid',
  imports: [PercentPipe, MatIconModule],
  template: `
    <section class="stats-grid" [attr.aria-label]="ariaLabel()">
      @for (stat of items(); track stat.label; let i = $index) {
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
          @if (stat.ratio !== undefined) {
            <p class="ratio">占比 {{ stat.ratio | percent: '1.0-1' }}</p>
            @if (i === 1) {
              <svg class="ring" aria-hidden="true" viewBox="0 0 56 56" fill="none" stroke-width="6">
                <circle cx="28" cy="28" r="22" stroke="var(--ui-hair)" />
                <circle
                  cx="28"
                  cy="28"
                  r="22"
                  stroke="var(--ui-brand-600)"
                  pathLength="100"
                  [attr.stroke-dasharray]="stat.ratio * 100 + ' 100'"
                  transform="rotate(-90 28 28)"
                />
              </svg>
            } @else {
              <div class="indicator" aria-hidden="true">
                <i [style.width.%]="stat.ratio * 100"></i>
              </div>
            }
          } @else if (i === 0) {
            <div class="arcs" aria-hidden="true"></div>
          } @else if (stat.icon) {
            <mat-icon aria-hidden="true">{{ stat.icon }}</mat-icon>
          }
        </article>
      }
    </section>
  `,
  styles: `
    :host {
      display: block;
    }
    .stat-card {
      container-type: inline-size;
    }
    .ratio {
      font-size: 12px;
      color: var(--ui-text-3);
      margin: 8px 0 0;
    }
    .ring,
    mat-icon {
      position: absolute;
      right: 16px;
      top: 16px;
      width: 56px;
      height: 56px;
    }
    mat-icon {
      display: grid;
      place-items: center;
      color: var(--ui-color-on-primary-soft);
      font-size: 22px;
      border-radius: 14px;
      background: var(--ui-brand-soft);
      width: 38px;
      height: 38px;
    }
    .indicator {
      position: absolute;
      bottom: 23px;
      left: 55%;
      right: 16px;
      height: 6px;
      border-radius: 9px;
      overflow: hidden;
      background: var(--ui-hair);
    }
    .indicator i {
      display: block;
      height: 100%;
      background: var(--ui-color-warning);
      border-radius: 9px;
    }
    .arcs {
      position: absolute;
      bottom: 0;
      right: 0;
      width: 60%;
      height: 95%;
      background:
        repeating-radial-gradient(
          ellipse at 100% 100%,
          transparent 0 8%,
          var(--ui-brand-500) 8.5% 9%,
          transparent 9.5% 12%
        ),
        radial-gradient(ellipse at 100% 100%, var(--ui-brand-soft) 30%, transparent 70%);
      mask-image: linear-gradient(145deg, transparent 25%, black);
    }
    @container (max-width:138px) {
      .ring,
      mat-icon {
        width: 32px;
        height: 32px;
        right: 10px;
        top: 10px;
        font-size: 18px;
      }
      .indicator {
        display: none;
      }
    }
    @container (max-width:105px) {
      .ring,
      mat-icon {
        display: none;
      }
    }
    @media (max-height: 840px) {
      .ratio {
        margin-top: 4px;
      }
      .indicator {
        bottom: 18px;
      }
    }
  `,
})
export class StatsGridComponent {
  readonly items = input.required<readonly StatCard[]>();
  readonly ariaLabel = input('数据概览');
}
