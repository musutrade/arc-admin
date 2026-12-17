import { Component, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import {
  AlertBannerComponent,
  ButtonDirective,
  DialogShellComponent,
  EmptyStateComponent,
  PageHeaderComponent,
  PaginationBarComponent,
  StatsGridComponent,
  StatusBadgeComponent,
  TableSkeletonComponent,
} from './index';

@Component({
  imports: [ButtonDirective, PageHeaderComponent],
  template: `
    <app-page-header title="角色管理" description="配置系统角色与数据范围">
      <button pageHeaderActions type="button" appButton>新建角色</button>
    </app-page-header>
  `,
})
class PageHeaderHostComponent {}

@Component({
  imports: [ButtonDirective, DialogShellComponent],
  template: `
    <app-dialog-shell
      title="删除确认"
      subtitle="此操作不可撤销"
      icon="warning"
      tone="danger"
      size="compact"
      [busy]="busy()"
      (closed)="closedCount.set(closedCount() + 1)"
    >
      <p class="body-copy">确认删除所选数据？</p>
      <div dialogFooter>
        <button type="button" appButton variant="danger">确认</button>
      </div>
    </app-dialog-shell>
  `,
})
class DialogShellHostComponent {
  readonly busy = signal(false);
  readonly closedCount = signal(0);
}

describe('Shared UI display & layout components', () => {
  it('renders PageHeaderComponent title, description, and projected actions', async () => {
    await TestBed.configureTestingModule({
      imports: [PageHeaderHostComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    const fixture = TestBed.createComponent(PageHeaderHostComponent);
    await fixture.whenStable();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('角色管理');
    expect(el.querySelector('p')?.textContent?.trim()).toBe('配置系统角色与数据范围');
    expect(el.querySelector('.header-actions button')?.textContent?.trim()).toBe('新建角色');
  });

  it('renders EmptyStateComponent in neutral and error tones and emits action', async () => {
    await TestBed.configureTestingModule({
      imports: [EmptyStateComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    const fixture = TestBed.createComponent(EmptyStateComponent);
    fixture.componentRef.setInput('message', '暂无匹配数据');
    fixture.componentRef.setInput('description', '请调整筛选条件后重试');
    fixture.componentRef.setInput('actionLabel', '清空筛选');
    fixture.componentRef.setInput('actionIcon', 'filter_alt_off');
    fixture.componentRef.setInput('tone', 'error');
    const spy = vi.fn();
    fixture.componentInstance.action.subscribe(spy);
    await fixture.whenStable();

    const root = fixture.nativeElement.querySelector('.empty-state') as HTMLElement;
    expect(root.getAttribute('role')).toBe('alert');
    expect(root.classList.contains('is-error')).toBe(true);
    expect(root.textContent).toContain('暂无匹配数据');
    expect(root.textContent).toContain('请调整筛选条件后重试');

    (root.querySelector('button') as HTMLButtonElement).click();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('renders TableSkeletonComponent with expected rows and columns', async () => {
    await TestBed.configureTestingModule({
      imports: [TableSkeletonComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    const fixture = TestBed.createComponent(TableSkeletonComponent);
    fixture.componentRef.setInput('rows', 4);
    fixture.componentRef.setInput('columns', 3);
    await fixture.whenStable();

    const rows = fixture.nativeElement.querySelectorAll('.skeleton-row');
    expect(rows.length).toBe(4);
    expect(rows[0].querySelectorAll('.skeleton-bar').length).toBe(3);
  });

  it('renders StatusBadgeComponent across tones and optional icon', async () => {
    await TestBed.configureTestingModule({
      imports: [StatusBadgeComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    const fixture = TestBed.createComponent(StatusBadgeComponent);
    fixture.componentRef.setInput('label', '启用');
    fixture.componentRef.setInput('tone', 'active');
    await fixture.whenStable();

    const badge = fixture.nativeElement.querySelector('.status-badge') as HTMLElement;
    expect(badge.classList.contains('st-active')).toBe(true);
    expect(badge.querySelector('.status-dot')).toBeTruthy();

    fixture.componentRef.setInput('tone', 'danger');
    fixture.componentRef.setInput('icon', 'gpp_bad');
    fixture.componentRef.setInput('size', 'sm');
    await fixture.whenStable();

    expect(badge.classList.contains('st-danger')).toBe(true);
    expect(badge.classList.contains('is-compact')).toBe(true);
    expect(badge.querySelector('.badge-icon')?.textContent?.trim()).toBe('gpp_bad');
  });

  it('renders AlertBannerComponent with appropriate ARIA roles and spinner', async () => {
    await TestBed.configureTestingModule({
      imports: [AlertBannerComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    const fixture = TestBed.createComponent(AlertBannerComponent);
    fixture.componentRef.setInput('tone', 'error');
    fixture.componentRef.setInput('message', '保存失败');
    await fixture.whenStable();

    const banner = fixture.nativeElement.querySelector('.alert-banner') as HTMLElement;
    expect(banner.getAttribute('role')).toBe('alert');
    expect(banner.textContent).toContain('保存失败');

    fixture.componentRef.setInput('tone', 'loading');
    fixture.componentRef.setInput('message', '正在加载安全状态...');
    await fixture.whenStable();

    expect(banner.getAttribute('role')).toBe('status');
    expect(banner.querySelector('mat-progress-spinner')).toBeTruthy();
  });

  it('renders StatsGridComponent semantic cards', async () => {
    await TestBed.configureTestingModule({
      imports: [StatsGridComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    const fixture = TestBed.createComponent(StatsGridComponent);
    fixture.componentRef.setInput('items', [
      { label: '总用户数', value: '42', trend: '+12%', trendTone: 'success', pulse: true },
      { label: '异常数', value: '1', trend: '需关注', trendTone: 'danger' },
    ]);
    await fixture.whenStable();

    const cards = fixture.nativeElement.querySelectorAll('.stat-card');
    expect(cards.length).toBe(2);
    expect(cards[0].textContent).toContain('42');
    expect(cards[0].querySelector('.stat-pulse')).toBeTruthy();
  });

  it('syncs DialogShellComponent busy state with MatDialogRef.disableClose and emits closed', async () => {
    const closeSpy = vi.fn();
    const dialogRef = { close: closeSpy, disableClose: false };

    await TestBed.configureTestingModule({
      imports: [DialogShellHostComponent],
      providers: [provideZonelessChangeDetection(), { provide: MatDialogRef, useValue: dialogRef }],
    }).compileComponents();

    const fixture = TestBed.createComponent(DialogShellHostComponent);
    await fixture.whenStable();

    const closeBtn = fixture.nativeElement.querySelector('.shell-close-btn') as HTMLButtonElement;
    expect(fixture.nativeElement.querySelector('.shell-icon.tone-danger')).toBeTruthy();
    expect(closeBtn.disabled).toBe(false);

    fixture.componentInstance.busy.set(true);
    await fixture.whenStable();
    expect(dialogRef.disableClose).toBe(true);
    expect(closeBtn.disabled).toBe(true);
    closeBtn.click();
    expect(closeSpy).not.toHaveBeenCalled();

    fixture.componentInstance.busy.set(false);
    await fixture.whenStable();
    closeBtn.click();
    expect(fixture.componentInstance.closedCount()).toBe(1);
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it('handles PaginationBarComponent numbered, ellipsis, cursor, and empty modes', async () => {
    await TestBed.configureTestingModule({
      imports: [PaginationBarComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    const fixture = TestBed.createComponent(PaginationBarComponent);
    fixture.componentRef.setInput('page', 1);
    fixture.componentRef.setInput('pageSize', 10);
    fixture.componentRef.setInput('total', 0);
    await fixture.whenStable();
    expect(fixture.componentInstance.resolvedSummary()).toBe('显示第 0-0 条，共 0 条');

    const pageSpy = vi.fn();
    fixture.componentInstance.pageChange.subscribe(pageSpy);
    fixture.componentRef.setInput('total', 100);
    fixture.componentRef.setInput('page', 5);
    await fixture.whenStable();
    expect(fixture.componentInstance.visiblePages()).toEqual([1, '...', 4, 5, 6, '...', 10]);
    expect(fixture.componentInstance.resolvedSummary()).toBe('显示第 41-50 条，共 100 条');

    const nextBtn = fixture.nativeElement.querySelector(
      'button[aria-label="下一页"]',
    ) as HTMLButtonElement;
    nextBtn.click();
    expect(pageSpy).toHaveBeenCalledWith(6);

    fixture.componentRef.setInput('mode', 'cursor');
    fixture.componentRef.setInput('hasNext', false);
    await fixture.whenStable();
    expect(fixture.componentInstance.canGoNext()).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('第 5 / 10 页');
  });
});
