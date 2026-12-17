import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  CodeBadgeComponent,
  PasswordFieldComponent,
  RecoveryCodesPanelComponent,
  SearchInputComponent,
} from './index';

describe('Shared UI interactive form & action components', () => {
  it('supports immediate, debounced, escape, and clear actions in SearchInputComponent', async () => {
    await TestBed.configureTestingModule({
      imports: [SearchInputComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    const fixture = TestBed.createComponent(SearchInputComponent);
    fixture.componentRef.setInput('ariaLabel', '搜索用户');
    fixture.componentRef.setInput('debounceMs', 200);
    const emitted: string[] = [];
    fixture.componentInstance.searchChange.subscribe((val) => emitted.push(val));
    await fixture.whenStable();

    vi.useFakeTimers();
    try {
      const input = fixture.nativeElement.querySelector('input') as HTMLInputElement;
      input.value = 'alice';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      expect(emitted).toEqual([]);

      vi.advanceTimersByTime(200);
      expect(emitted).toEqual(['alice']);

      const clearBtn = fixture.nativeElement.querySelector(
        '.search-clear-btn',
      ) as HTMLButtonElement;
      expect(clearBtn).toBeTruthy();
      clearBtn.click();
      fixture.detectChanges();
      expect(fixture.componentInstance.value()).toBe('');
      expect(emitted).toEqual(['alice', '']);

      fixture.componentRef.setInput('debounceMs', 0);
      input.value = 'bob';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      expect(emitted).toEqual(['alice', '', 'bob']);

      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      fixture.detectChanges();
      expect(fixture.componentInstance.value()).toBe('');

      fixture.componentRef.setInput('debounceMs', 300);
      emitted.length = 0;
      input.value = 'sally';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();

      fixture.componentInstance.value.set('');
      fixture.detectChanges();
      vi.advanceTimersByTime(400);
      expect(fixture.componentInstance.value()).toBe('');
      expect(emitted).toEqual([]);

      // Also verify callback guard when value changes before effect flushes
      input.value = 'pending';
      input.dispatchEvent(new Event('input'));
      fixture.componentInstance.value.set('');
      vi.advanceTimersByTime(400);
      expect(emitted).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('toggles visibility and exposes ARIA errors in PasswordFieldComponent', async () => {
    await TestBed.configureTestingModule({
      imports: [PasswordFieldComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    const fixture = TestBed.createComponent(PasswordFieldComponent);
    fixture.componentRef.setInput('controlId', 'current-password');
    fixture.componentRef.setInput('label', '当前密码');
    fixture.componentRef.setInput('hint', '至少 12 位字符');
    fixture.componentRef.setInput('autoFocus', true);
    const touchSpy = vi.fn();
    fixture.componentInstance.touch.subscribe(touchSpy);
    await fixture.whenStable();

    const input = fixture.nativeElement.querySelector('#current-password') as HTMLInputElement;
    const toggle = fixture.nativeElement.querySelector('.visibility-toggle') as HTMLButtonElement;
    expect(input.type).toBe('password');
    expect(input.hasAttribute('cdkFocusInitial')).toBe(true);
    expect(input.getAttribute('aria-describedby')).toBe('current-password-hint');

    toggle.click();
    await fixture.whenStable();
    expect(input.type).toBe('text');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');

    input.value = 'Secret-123456!';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('blur'));
    expect(fixture.componentInstance.value()).toBe('Secret-123456!');
    expect(touchSpy).toHaveBeenCalledTimes(1);

    fixture.componentRef.setInput('touched', true);
    fixture.componentRef.setInput('invalid', true);
    fixture.componentRef.setInput('errors', [{ kind: 'required', message: '请输入当前密码' }]);
    await fixture.whenStable();

    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe('current-password-error');
    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
      '请输入当前密码',
    );
  });

  it('copies value and handles clipboard failures cleanly in CodeBadgeComponent', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    await TestBed.configureTestingModule({
      imports: [CodeBadgeComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    const fixture = TestBed.createComponent(CodeBadgeComponent);
    fixture.componentRef.setInput('value', 'trace-abc-123');
    fixture.componentRef.setInput('truncate', true);
    await fixture.whenStable();

    vi.useFakeTimers();
    try {
      const btn = fixture.nativeElement.querySelector('.copy-btn') as HTMLButtonElement;
      btn.click();
      await Promise.resolve();
      await Promise.resolve();
      fixture.detectChanges();

      expect(writeText).toHaveBeenCalledWith('trace-abc-123');
      expect(fixture.componentInstance.copied()).toBe(true);

      vi.advanceTimersByTime(2000);
      expect(fixture.componentInstance.copied()).toBe(false);

      writeText.mockRejectedValueOnce(new Error('denied'));
      await fixture.componentInstance.copy();
      expect(fixture.componentInstance.copied()).toBe(false);
      expect(fixture.componentInstance.announcement()).toBe('复制失败，请手动复制');
    } finally {
      vi.useRealTimers();
    }
  });

  it('copies, downloads, and emits primaryAction in RecoveryCodesPanelComponent', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    const revokeObjectUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    try {
      await TestBed.configureTestingModule({
        imports: [RecoveryCodesPanelComponent],
        providers: [provideZonelessChangeDetection()],
      }).compileComponents();

      const fixture = TestBed.createComponent(RecoveryCodesPanelComponent);
      fixture.componentRef.setInput('codes', ['AAAA-1111', 'BBBB-2222']);
      fixture.componentRef.setInput('primaryLabel', '进入系统');
      const primarySpy = vi.fn();
      fixture.componentInstance.primaryAction.subscribe(primarySpy);
      await fixture.whenStable();

      expect(fixture.nativeElement.querySelectorAll('.recovery-grid code').length).toBe(2);

      await fixture.componentInstance.copyAll();
      expect(writeText).toHaveBeenCalledWith('AAAA-1111\nBBBB-2222');
      expect(fixture.componentInstance.copied()).toBe(true);

      fixture.componentInstance.download();
      expect(createObjectUrl).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectUrl).toHaveBeenCalledWith('blob:test');

      (fixture.nativeElement.querySelector('.btn-primary') as HTMLButtonElement).click();
      expect(primarySpy).toHaveBeenCalledTimes(1);
    } finally {
      createObjectUrl.mockRestore();
      revokeObjectUrl.mockRestore();
      clickSpy.mockRestore();
    }
  });
});
