import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TimelineComponent } from './timeline';

describe('TimelineComponent', () => {
  it('renders loading, error, items, and trailing items', async () => {
    await TestBed.configureTestingModule({
      imports: [TimelineComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('status', 'loading');
    fixture.componentRef.setInput('loadingText', '正在加载审计记录');
    fixture.componentRef.setInput('trailingItems', [
      { id: 'last-login', title: '最近登录', meta: '2026-08-01 08:00' },
    ]);
    await fixture.whenStable();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('li').length).toBe(2);
    expect(el.querySelector('li[role="status"]')?.textContent).toContain('正在加载审计记录');
    expect(el.textContent).toContain('最近登录');

    fixture.componentRef.setInput('status', 'error');
    fixture.componentRef.setInput('errorText', '审计记录加载失败');
    await fixture.whenStable();
    expect(el.querySelector('li[role="status"]')?.textContent).toContain('审计记录加载失败');

    fixture.componentRef.setInput('status', 'ready');
    fixture.componentRef.setInput('items', [
      { id: 1, title: '变更用户角色', meta: '2026-08-08 08:00 · admin' },
      { id: 2, title: '创建用户' },
    ]);
    await fixture.whenStable();

    const items = Array.from(el.querySelectorAll('li'));
    expect(items.length).toBe(3);
    expect(items[0].textContent).toContain('变更用户角色');
    expect(items[0].querySelector('small')?.textContent?.trim()).toBe('2026-08-08 08:00 · admin');
    expect(items[1].querySelector('small')).toBeNull();
    expect(items[2].textContent).toContain('最近登录');
  });
});
