import { Component, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormField, disabled, form, readonly } from '@angular/forms/signals';
import { SwitchComponent } from './switch';

@Component({
  imports: [FormField, SwitchComponent],
  template: `
    <app-switch label="强制二次验证" ariaLabel="强制二次验证" [formField]="settingsForm.enabled" />
  `,
})
class SwitchFormHostComponent {
  readonly model = signal({ enabled: false });
  readonly isDisabled = signal(false);
  readonly isReadonly = signal(false);
  readonly settingsForm = form(this.model, (path) => {
    disabled(path.enabled, () => this.isDisabled());
    readonly(path.enabled, () => this.isReadonly());
  });
}

describe('SwitchComponent', () => {
  it('supports click, Space/Enter keyboard toggle, disabled/readonly guard, and Signal Forms binding', async () => {
    await TestBed.configureTestingModule({
      imports: [SwitchFormHostComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    const fixture = TestBed.createComponent(SwitchFormHostComponent);
    await fixture.whenStable();

    const button = fixture.nativeElement.querySelector('[role="switch"]') as HTMLButtonElement;
    expect(button.getAttribute('aria-checked')).toBe('false');
    expect(button.getAttribute('aria-label')).toBe('强制二次验证');
    expect(fixture.nativeElement.textContent).toContain('强制二次验证');

    button.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.model().enabled).toBe(true);
    expect(button.getAttribute('aria-checked')).toBe('true');

    const spaceEvent = new KeyboardEvent('keydown', { key: ' ', cancelable: true });
    button.dispatchEvent(spaceEvent);
    await fixture.whenStable();
    expect(spaceEvent.defaultPrevented).toBe(true);
    expect(fixture.componentInstance.model().enabled).toBe(false);

    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
    button.dispatchEvent(enterEvent);
    await fixture.whenStable();
    expect(enterEvent.defaultPrevented).toBe(true);
    expect(fixture.componentInstance.model().enabled).toBe(true);

    const tabEvent = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
    button.dispatchEvent(tabEvent);
    await fixture.whenStable();
    expect(tabEvent.defaultPrevented).toBe(false);
    expect(fixture.componentInstance.model().enabled).toBe(true);

    fixture.componentInstance.isReadonly.set(true);
    await fixture.whenStable();
    button.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.model().enabled).toBe(true);

    fixture.componentInstance.isReadonly.set(false);
    fixture.componentInstance.isDisabled.set(true);
    await fixture.whenStable();
    button.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', cancelable: true }));
    await fixture.whenStable();
    expect(fixture.componentInstance.model().enabled).toBe(true);
  });
});
