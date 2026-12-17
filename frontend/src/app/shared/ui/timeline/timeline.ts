import { Component, input } from '@angular/core';

export interface TimelineItem {
  id: string | number;
  title: string;
  meta?: string;
}

export type TimelineStatus = 'ready' | 'loading' | 'error';

@Component({
  selector: 'app-timeline',
  template: `
    <ol class="timeline">
      @if (status() === 'loading') {
        <li role="status">{{ loadingText() }}</li>
      } @else if (status() === 'error') {
        <li role="status">{{ errorText() }}</li>
      } @else {
        @for (item of items(); track item.id) {
          <li>
            {{ item.title }}
            @if (item.meta) {
              <small>{{ item.meta }}</small>
            }
          </li>
        }
      }
      @for (item of trailingItems(); track item.id) {
        <li>
          {{ item.title }}
          @if (item.meta) {
            <small>{{ item.meta }}</small>
          }
        </li>
      }
    </ol>
  `,
  styles: `
    :host {
      display: block;
    }

    .timeline {
      border-left: 1px solid var(--ui-hair);
      padding: 0 0 0 14px;
      margin: 0 0 0 4px;
      list-style: none;
      font-size: 13px;

      li {
        position: relative;
        padding: 4px 0 10px;
        color: var(--ui-color-text-primary);

        &::before {
          position: absolute;
          left: -19px;
          top: 9px;
          width: 9px;
          height: 9px;
          content: '';
          border-radius: 50%;
          background: var(--ui-color-surface-panel);
          border: 1px solid var(--ui-text-3);
          box-sizing: border-box;
        }

        &:first-child::before {
          background: var(--ui-brand-500);
          border-color: var(--ui-brand-500);
          box-shadow:
            0 0 0 2px var(--ui-color-surface-panel),
            0 0 0 5px var(--ui-brand-soft);
        }
      }

      small {
        display: block;
        color: var(--ui-text-3);
        font-weight: 400;
        font-size: var(--ui-size-caption);
        margin-top: 2px;
      }
    }
  `,
})
export class TimelineComponent {
  readonly items = input<readonly TimelineItem[]>([]);
  readonly trailingItems = input<readonly TimelineItem[]>([]);
  readonly status = input<TimelineStatus>('ready');
  readonly loadingText = input('正在加载记录');
  readonly errorText = input('记录加载失败');
}
