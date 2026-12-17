import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AvatarComponent, extractAvatarInitials, normalizeAvatarColor } from './avatar';

describe('AvatarComponent', () => {
  it('normalizes color indices across 1-7 and handles invalid inputs', () => {
    expect(normalizeAvatarColor(1)).toBe('1');
    expect(normalizeAvatarColor(8)).toBe('1');
    expect(normalizeAvatarColor('7')).toBe('7');
    expect(normalizeAvatarColor(14)).toBe('7');
    expect(normalizeAvatarColor(0)).toBe('1');
    expect(normalizeAvatarColor('invalid')).toBe('1');
    expect(normalizeAvatarColor(null)).toBe('1');
  });

  it('extracts initials for Chinese, multi-word, single-char, and empty names', () => {
    expect(extractAvatarInitials('管理员')).toBe('管');
    expect(extractAvatarInitials('Alice Smith')).toBe('AS');
    expect(extractAvatarInitials('Alice Smith', 1)).toBe('A');
    expect(extractAvatarInitials('   ')).toBe('?');
  });

  it('renders initials, size, color, ring, online dot, and non-decorative aria role', async () => {
    await TestBed.configureTestingModule({
      imports: [AvatarComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    const fixture = TestBed.createComponent(AvatarComponent);
    fixture.componentRef.setInput('name', 'Alice Smith');
    fixture.componentRef.setInput('color', '3');
    fixture.componentRef.setInput('size', 'lg');
    fixture.componentRef.setInput('ring', true);
    await fixture.whenStable();

    const host = fixture.nativeElement as HTMLElement;
    expect(host.getAttribute('data-avatar')).toBe('3');
    expect(host.getAttribute('data-size')).toBe('lg');
    expect(host.classList.contains('with-ring')).toBe(true);
    expect(host.getAttribute('aria-hidden')).toBe('true');
    expect(host.textContent?.trim()).toBe('AS');
    expect(host.querySelector('.online-dot')).toBeNull();

    fixture.componentRef.setInput('initials', '张');
    fixture.componentRef.setInput('online', true);
    fixture.componentRef.setInput('decorative', false);
    await fixture.whenStable();

    expect(host.textContent?.trim()).toBe('张');
    expect(host.getAttribute('role')).toBe('img');
    expect(host.getAttribute('aria-label')).toBe('Alice Smith');
    expect(host.querySelector('.online-dot.is-online')).not.toBeNull();

    fixture.componentRef.setInput('online', false);
    await fixture.whenStable();
    expect(host.querySelector('.online-dot')).not.toBeNull();
    expect(host.querySelector('.online-dot.is-online')).toBeNull();
  });
});
