import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { UserApiService } from '../core/api/user-api.service';
import { QuickSearch } from './quick-search';

describe('QuickSearch', () => {
  const close = vi.fn();
  const getUsers = vi.fn();
  const pages = [
    { route: '/roles', label: '角色管理' },
    { route: '/users', label: '成员' },
  ];

  function mount(links = pages) {
    TestBed.configureTestingModule({
      providers: [
        { provide: MAT_DIALOG_DATA, useValue: links },
        { provide: MatDialogRef, useValue: { close } },
        { provide: UserApiService, useValue: { getUsers } },
      ],
    });
    const fixture = TestBed.createComponent(QuickSearch);
    fixture.detectChanges();
    return fixture;
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it('never queries accounts when the directory is unavailable', async () => {
    vi.useFakeTimers();
    const fixture = mount(pages.slice(0, 1));
    const search = fixture.componentInstance;
    search.update('admin');
    fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(300);
    expect(getUsers).not.toHaveBeenCalled();
    search.move(new Event('keydown'), 1);
    search.choose(new Event('keydown'));
    expect(close).not.toHaveBeenCalled();
  });

  it('wraps selection and ignores enter during Chinese text composition', () => {
    const fixture = mount();
    const search = fixture.componentInstance;
    const last = fixture.nativeElement.querySelector('#result-1') as HTMLButtonElement;
    last.scrollIntoView = vi.fn();
    search.move(new Event('keydown'), -1);
    expect(search.active()).toBe(1);
    search.choose(new KeyboardEvent('keydown', { isComposing: true }));
    expect(close).not.toHaveBeenCalled();
    search.choose(new KeyboardEvent('keydown'));
    expect(close).toHaveBeenCalledWith(pages[1]);
  });

  it('debounces searches and handles the directory being unavailable', async () => {
    vi.useFakeTimers();
    getUsers
      .mockResolvedValueOnce({ items: [{ id: '1', name: '管理员', username: 'admin' }] })
      .mockRejectedValueOnce(new Error());
    const fixture = mount();
    const search = fixture.componentInstance;
    search.update('adm');
    fixture.detectChanges();
    search.update('admin');
    fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(300);
    expect(getUsers).toHaveBeenCalledOnce();
    expect(search.results()[0].member?.id).toBe('1');
    search.update('alice');
    fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(300);
    expect(search.members().message).toContain('暂时无法搜索成员');
    expect(search.results()).toEqual([]);
  });
});
