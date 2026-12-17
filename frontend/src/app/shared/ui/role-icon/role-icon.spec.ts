import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RoleIconComponent } from './role-icon';

describe('RoleIconComponent', () => {
  it('renders icon with data-color, data-size, and muted state', async () => {
    await TestBed.configureTestingModule({
      imports: [RoleIconComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    const fixture = TestBed.createComponent(RoleIconComponent);
    fixture.componentRef.setInput('icon', 'shield');
    fixture.componentRef.setInput('color', 'warning');
    await fixture.whenStable();

    const host = fixture.nativeElement as HTMLElement;
    expect(host.classList.contains('role-icon')).toBe(true);
    expect(host.getAttribute('data-color')).toBe('warning');
    expect(host.getAttribute('data-size')).toBe('md');
    expect(host.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelector('mat-icon')?.textContent?.trim()).toBe('shield');

    fixture.componentRef.setInput('size', 'lg');
    fixture.componentRef.setInput('muted', true);
    await fixture.whenStable();

    expect(host.getAttribute('data-size')).toBe('lg');
    expect(host.classList.contains('is-muted')).toBe(true);
  });
});
