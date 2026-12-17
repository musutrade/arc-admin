import { Component, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ListToolbarComponent } from './list-toolbar';
import { Segment } from '../segmented/segmented';

@Component({
  imports: [ListToolbarComponent],
  template: `
    <app-list-toolbar
      [segments]="segments"
      segmentAriaLabel="按状态筛选"
      [(segmentValue)]="status"
      [(search)]="search"
      searchPlaceholder="搜索名称"
      searchAriaLabel="搜索名称"
      [resetDisabled]="status() === 'all' && !search()"
      resetAriaLabel="重置筛选"
      (resetFilters)="onReset()"
    >
      <span toolbarLeading class="leading-slot">前置槽</span>
      <span toolbarActions class="actions-slot">附加槽</span>
    </app-list-toolbar>
  `,
})
class ListToolbarHostComponent {
  readonly segments: readonly Segment[] = [
    { value: 'all', label: '全部', count: 3 },
    { value: 'active', label: '启用', count: 2 },
  ];
  readonly status = signal('all');
  readonly search = signal('');

  onReset(): void {
    this.status.set('all');
    this.search.set('');
  }
}

describe('ListToolbarComponent', () => {
  it('renders projected slots, segments, search input, and reset button', async () => {
    await TestBed.configureTestingModule({
      imports: [ListToolbarHostComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    const fixture = TestBed.createComponent(ListToolbarHostComponent);
    await fixture.whenStable();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.leading-slot')?.textContent).toBe('前置槽');
    expect(el.querySelector('.actions-slot')?.textContent).toBe('附加槽');

    const resetBtn = el.querySelector('button[aria-label="重置筛选"]') as HTMLButtonElement;
    expect(resetBtn.disabled).toBe(true);

    const activeTab = el.querySelectorAll('[role="tab"]')[1] as HTMLButtonElement;
    activeTab.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.status()).toBe('active');
    expect(resetBtn.disabled).toBe(false);

    resetBtn.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.status()).toBe('all');
    expect(resetBtn.disabled).toBe(true);

    const toolbar = fixture.debugElement.children[0].componentInstance as ListToolbarComponent;
    toolbar.restoreSegmentSelection('active');
    await fixture.whenStable();
    expect(fixture.componentInstance.status()).toBe('active');
  });
});
