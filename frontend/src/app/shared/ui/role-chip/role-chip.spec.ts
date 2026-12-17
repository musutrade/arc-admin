import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RoleChipComponent } from './role-chip';

describe('RoleChipComponent', () => {
  it('renders solid role chip with colored dot and switches to action button mode', async () => {
    await TestBed.configureTestingModule({
      imports: [RoleChipComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    const fixture = TestBed.createComponent(RoleChipComponent);
    fixture.componentRef.setInput('label', '超级管理员');
    fixture.componentRef.setInput('tone', 'primary');
    await fixture.whenStable();

    const el = fixture.nativeElement as HTMLElement;
    const chip = el.querySelector('.role-chip') as HTMLElement;
    expect(chip.getAttribute('data-tone')).toBe('primary');
    expect(chip.querySelector('.role-chip-dot')).not.toBeNull();
    expect(chip.textContent?.trim()).toBe('超级管理员');

    const pressed = vi.fn();
    fixture.componentInstance.pressed.subscribe(pressed);
    fixture.componentRef.setInput('action', true);
    fixture.componentRef.setInput('label', '添加');
    fixture.componentRef.setInput('icon', 'add');
    fixture.componentRef.setInput('expanded', true);
    fixture.componentRef.setInput('ariaLabel', '添加或调整成员角色');
    await fixture.whenStable();

    const button = el.querySelector('button.role-chip.is-action') as HTMLButtonElement;
    expect(button).not.toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.getAttribute('aria-label')).toBe('添加或调整成员角色');
    expect(button.querySelector('mat-icon')?.textContent?.trim()).toBe('add');
    button.click();
    expect(pressed).toHaveBeenCalledTimes(1);
  });
});
