import { Component, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ButtonDirective, ButtonSize, ButtonTone, ButtonVariant } from './button';

@Component({
  imports: [ButtonDirective],
  template: `
    <button
      type="button"
      appButton
      [variant]="variant()"
      [size]="size()"
      [tone]="tone()"
      [loading]="loading()"
      (click)="clicks.update((n) => n + 1)"
    >
      提交
    </button>
    <a appButton variant="glass" size="sm" [loading]="loading()" href="#go">链接按钮</a>
  `,
})
class ButtonHostComponent {
  readonly variant = signal<ButtonVariant>('brand');
  readonly size = signal<ButtonSize>('md');
  readonly tone = signal<ButtonTone>('default');
  readonly loading = signal(false);
  readonly clicks = signal(0);
}

describe('ButtonDirective', () => {
  it('binds variant, size, tone, and loading attributes on button and anchor hosts', async () => {
    await TestBed.configureTestingModule({
      imports: [ButtonHostComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    const fixture = TestBed.createComponent(ButtonHostComponent);
    await fixture.whenStable();

    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    const anchor = fixture.nativeElement.querySelector('a') as HTMLAnchorElement;

    expect(button.classList.contains('ui-btn')).toBe(true);
    expect(button.getAttribute('data-variant')).toBe('brand');
    expect(button.getAttribute('data-size')).toBe('md');
    expect(button.getAttribute('data-tone')).toBeNull();
    expect(button.getAttribute('aria-busy')).toBeNull();

    expect(anchor.classList.contains('ui-btn')).toBe(true);
    expect(anchor.getAttribute('data-variant')).toBe('glass');
    expect(anchor.getAttribute('data-size')).toBe('sm');

    button.click();
    expect(fixture.componentInstance.clicks()).toBe(1);

    fixture.componentInstance.variant.set('icon');
    fixture.componentInstance.size.set('lg');
    fixture.componentInstance.tone.set('danger');
    fixture.componentInstance.loading.set(true);
    await fixture.whenStable();

    expect(button.getAttribute('data-variant')).toBe('icon');
    expect(button.getAttribute('data-size')).toBe('lg');
    expect(button.getAttribute('data-tone')).toBe('danger');
    expect(button.classList.contains('is-loading')).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.getAttribute('aria-disabled')).toBe('true');

    const event = new MouseEvent('click', { cancelable: true, bubbles: true });
    button.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(fixture.componentInstance.clicks()).toBe(1);

    expect(anchor.classList.contains('is-loading')).toBe(true);
    expect(anchor.getAttribute('aria-busy')).toBe('true');
    expect(anchor.getAttribute('aria-disabled')).toBe('true');

    const anchorEvent = new MouseEvent('click', { cancelable: true, bubbles: true });
    anchor.dispatchEvent(anchorEvent);
    expect(anchorEvent.defaultPrevented).toBe(true);
  });
});
