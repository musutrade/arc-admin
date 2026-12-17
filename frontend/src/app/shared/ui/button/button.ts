import { DestroyRef, Directive, ElementRef, inject, input } from '@angular/core';

export type ButtonVariant = 'brand' | 'glass' | 'ghost' | 'danger' | 'icon';
export type ButtonSize = 'sm' | 'md' | 'lg';
export type ButtonTone = 'default' | 'primary' | 'danger' | 'warning' | 'success';

@Directive({
  selector: 'button[appButton], a[appButton]',
  host: {
    class: 'ui-btn',
    '[attr.data-variant]': 'variant()',
    '[attr.data-size]': 'size()',
    '[attr.data-tone]': "tone() === 'default' ? null : tone()",
    '[class.is-loading]': 'loading()',
    '[attr.aria-busy]': "loading() ? 'true' : null",
    '[attr.aria-disabled]': "loading() ? 'true' : null",
  },
})
export class ButtonDirective {
  readonly variant = input<ButtonVariant>('brand');
  readonly size = input<ButtonSize>('md');
  readonly tone = input<ButtonTone>('default');
  readonly loading = input(false);

  constructor() {
    const element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const guardClick = (event: Event) => {
      if (this.loading()) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    element.addEventListener('click', guardClick, true);
    inject(DestroyRef).onDestroy(() => element.removeEventListener('click', guardClick, true));
  }
}
