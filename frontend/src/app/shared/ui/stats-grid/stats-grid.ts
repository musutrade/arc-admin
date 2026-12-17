import { PercentPipe } from '@angular/common';
import { Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { StatCard } from '../../../core/models';

interface AreaGeometry {
  line: string;
  area: string;
  endX: number;
  endY: number;
}

@Component({
  selector: 'app-stats-grid',
  imports: [PercentPipe, MatIconModule],
  template: `
    <section class="stats-grid" [attr.aria-label]="ariaLabel()">
      @for (stat of items(); track stat.label; let i = $index) {
        <article class="stat-card" [class.has-area]="stat.chart?.kind === 'area'">
          <p class="stat-label">{{ stat.label }}</p>
          <div class="stat-value-row">
            <h3>
              {{ stat.value }}
              @if (stat.unit) {
                <span class="stat-unit">{{ stat.unit }}</span>
              }
            </h3>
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
          @if (stat.subtitle) {
            <p class="ratio">{{ stat.subtitle }}</p>
          } @else if (stat.ratio !== undefined) {
            <p class="ratio">占比 {{ stat.ratio | percent: '1.0-1' }}</p>
          }

          @if (stat.chart; as chart) {
            @switch (chart.kind) {
              @case ('area') {
                @let geom = areaGeometry(chart.points);
                <svg
                  class="area-chart"
                  aria-hidden="true"
                  viewBox="0 0 300 88"
                  preserveAspectRatio="none"
                >
                  <defs>
                    <linearGradient [id]="'stat-area-' + i" x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0" stop-color="var(--ui-brand-500)" stop-opacity="0.34" />
                      <stop offset="1" stop-color="var(--ui-brand-500)" stop-opacity="0" />
                    </linearGradient>
                  </defs>
                  <path [attr.d]="geom.area" [attr.fill]="'url(#stat-area-' + i + ')'" />
                  <path
                    [attr.d]="geom.line"
                    fill="none"
                    stroke="var(--ui-brand-500)"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                  <circle
                    [attr.cx]="geom.endX"
                    [attr.cy]="geom.endY"
                    r="3.5"
                    fill="var(--ui-brand-500)"
                  />
                </svg>
              }
              @case ('ring') {
                <svg
                  class="ring"
                  aria-hidden="true"
                  viewBox="0 0 56 56"
                  fill="none"
                  stroke-width="6"
                >
                  <circle cx="28" cy="28" r="22" stroke="var(--ui-hair)" />
                  <circle
                    cx="28"
                    cy="28"
                    r="22"
                    stroke="var(--ui-brand-600)"
                    stroke-linecap="round"
                    pathLength="100"
                    [attr.stroke-dasharray]="chart.ratio * 100 + ' 100'"
                    transform="rotate(-90 28 28)"
                  />
                </svg>
              }
              @case ('bars') {
                <div class="stat-bars" aria-hidden="true">
                  @for (bar of miniBars(chart.points); track $index) {
                    <span
                      class="bar"
                      [class.active]="bar.active"
                      [style.height.%]="bar.height"
                    ></span>
                  }
                </div>
              }
              @case ('bar') {
                <div class="indicator" aria-hidden="true">
                  <i [style.width.%]="chart.ratio * 100"></i>
                </div>
              }
            }
          } @else if (stat.ratio !== undefined) {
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
    .stat-unit {
      font-size: 20px;
      font-weight: 500;
      color: var(--ui-text-3);
      margin-inline-start: 2px;
    }
    .ratio {
      position: relative;
      z-index: 1;
      font-size: 12px;
      color: var(--ui-text-3);
      margin: 8px 0 0;
    }
    .stat-label,
    .stat-value-row {
      position: relative;
      z-index: 1;
    }
    .area-chart {
      position: absolute;
      inset: auto 0 0 0;
      width: 100%;
      height: 58%;
      pointer-events: none;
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
    .stat-bars {
      position: absolute;
      right: 16px;
      bottom: 16px;
      display: flex;
      align-items: flex-end;
      gap: 4px;
      height: 34px;
      pointer-events: none;
    }
    .stat-bars .bar {
      width: 6px;
      min-height: 5px;
      border-radius: var(--ui-radius-pill);
      background: var(--ui-hair);
    }
    .stat-bars .bar.active {
      background: var(--ui-brand-500);
    }
    .indicator {
      position: absolute;
      bottom: 20px;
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
      .indicator,
      .stat-bars {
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
        bottom: 14px;
      }
      .stat-bars {
        bottom: 12px;
        height: 26px;
      }
    }
  `,
})
export class StatsGridComponent {
  readonly items = input.required<readonly StatCard[]>();
  readonly ariaLabel = input('数据概览');

  areaGeometry(points: readonly number[]): AreaGeometry {
    return buildAreaGeometry(points);
  }

  miniBars(points: readonly number[]): { height: number; active: boolean }[] {
    return buildMiniBars(points);
  }
}

function buildAreaGeometry(points: readonly number[]): AreaGeometry {
  const series = points.length >= 2 ? points : [0, points[0] ?? 0];
  const max = Math.max(...series, 1);
  const stepX = 300 / (series.length - 1);
  const coords = series.map((value, index) => ({
    x: Number((index * stepX).toFixed(1)),
    y: Number((76 - (value / max) * 58).toFixed(1)),
  }));
  const line = coords
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x} ${point.y}`)
    .join(' ');
  const last = coords[coords.length - 1];
  return {
    line,
    area: `${line} L300 88 L0 88 Z`,
    endX: last.x,
    endY: last.y,
  };
}

function buildMiniBars(points: readonly number[]): { height: number; active: boolean }[] {
  const padded =
    points.length >= 7 ? points.slice(-7) : [...Array(7 - points.length).fill(0), ...points];
  const max = Math.max(...padded, 1);
  return padded.map((value) => ({
    height: value > 0 ? Math.max(24, Math.round((value / max) * 100)) : 16,
    active: value > 0,
  }));
}
