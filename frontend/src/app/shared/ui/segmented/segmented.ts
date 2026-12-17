import { Component, ElementRef, input, model, viewChildren } from '@angular/core';

export interface Segment {
  value: string;
  label: string;
  count?: number;
}

@Component({
  selector: 'app-segmented',
  template: `
    <div role="tablist" [attr.aria-label]="ariaLabel()">
      @for (item of options(); track item.value; let i = $index) {
        <button
          #tab
          role="tab"
          type="button"
          [attr.aria-selected]="item.value === value()"
          [attr.tabindex]="item.value === value() ? 0 : -1"
          (click)="value.set(item.value)"
          (keydown.arrowleft)="move($event, i - 1)"
          (keydown.arrowright)="move($event, i + 1)"
          (keydown.home)="move($event, 0)"
          (keydown.end)="move($event, -1)"
        >
          {{ item.label }}
          @if (item.count !== undefined) {
            <span>{{ item.count }}</span>
          }
        </button>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
      max-width: 100%;
    }
    [role='tablist'] {
      display: flex;
      gap: 2px;
      flex-wrap: wrap;
    }
    button {
      min-height: 32px;
      padding: 0 13px;
      border: 0;
      border-radius: var(--ui-radius-pill);
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: var(--ui-color-text-secondary);
      font: 550 13px var(--ui-font-sans);
      cursor: pointer;
      background: transparent;
      white-space: nowrap;
    }
    span {
      font-size: 12px;
      font-weight: 500;
    }
    button:hover {
      background: var(--ui-hover);
    }
    button[aria-selected='true'] {
      background: var(--ui-brand-600);
      color: var(--ui-color-on-primary);
    }
    @container (max-width:768px) {
      button {
        min-height: 36px;
        padding: 0 8px;
        gap: 4px;
      }
    }
    @media (forced-colors: active) {
      button[aria-selected='true'] {
        outline: 2px solid Highlight;
        outline-offset: -2px;
      }
    }
  `,
})
export class SegmentedComponent {
  readonly ariaLabel = input.required<string>();
  readonly options = input.required<readonly Segment[]>();
  readonly value = model.required<string>();
  private readonly tabs = viewChildren<ElementRef<HTMLButtonElement>>('tab');

  restoreSelection(value: string): void {
    this.value.set(value);
    const index = this.options().findIndex((item) => item.value === value);
    this.tabs()[index]?.nativeElement.focus();
  }

  protected move(event: Event, next: number): void {
    event.preventDefault();
    const size = this.options().length;
    const index = (next + size) % size;
    this.value.set(this.options()[index].value);
    this.tabs()[index].nativeElement.focus();
  }
}
