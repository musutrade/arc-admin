import { Component, computed, ElementRef, inject, signal, viewChildren } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { catchError, from, map, of, startWith, switchMap, timer } from 'rxjs';
import { NavigationLink } from '../app.navigation';
import { UserApiService } from '../core/api/user-api.service';
import { User } from '../core/models';
import { ButtonDirective } from '../shared/ui';

export interface SearchResult {
  label: string;
  route: string;
  icon?: string;
  member?: User;
}

@Component({
  selector: 'app-quick-search',
  imports: [ButtonDirective, MatIconModule, MatTooltipModule],
  template: ` <div class="search">
      <mat-icon aria-hidden="true">search</mat-icon>
      <input
        #query
        role="combobox"
        autocomplete="off"
        aria-label="搜索页面或成员"
        [placeholder]="canSearchMembers ? '搜索页面或成员' : '搜索页面'"
        aria-controls="quick-results"
        aria-expanded="true"
        aria-autocomplete="list"
        [attr.aria-activedescendant]="results().length ? 'result-' + active() : null"
        (input)="update(query.value)"
        (keydown.arrowdown)="move($event, 1)"
        (keydown.arrowup)="move($event, -1)"
        (keydown.enter)="choose($event)"
      />
      <button
        appButton
        variant="icon"
        size="sm"
        type="button"
        matTooltip="关闭"
        aria-label="关闭搜索"
        (click)="ref.close()"
      >
        <mat-icon aria-hidden="true">close</mat-icon>
      </button>
    </div>
    <div role="listbox" aria-label="搜索结果" id="quick-results">
      @for (item of results(); track item; let i = $index) {
        <button
          type="button"
          #option
          role="option"
          tabindex="-1"
          [id]="'result-' + i"
          [attr.aria-selected]="i === active()"
          (click)="ref.close(item)"
        >
          <mat-icon aria-hidden="true">{{ item.icon }}</mat-icon>
          <span>{{ item.label }}</span>
          @if (item.member) {
            <small>{{ item.member.username }}</small>
          }
          <mat-icon aria-hidden="true">arrow_forward</mat-icon>
        </button>
      }
    </div>
    <div role="status">
      @if (members().message) {
        {{ members().message }}
      } @else if (!results().length) {
        没有匹配的结果
      }
    </div>`,
  styles: `
    :host {
      display: block;
      padding: 12px;
      color: var(--ui-color-text-primary);
    }
    .search,
    [role='option'] {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 0 12px;
    }
    .search {
      border-bottom: 1px solid var(--ui-hair);
      padding: 0 4px 10px 12px;
    }
    input {
      background: none;
      color: inherit;
      border: none;
      min-width: 0;
      flex: 1;
      font: inherit;
      font-size: 16px;
      outline: none;
    }
    .search:focus-within {
      border-color: var(--ui-focus-border);
    }
    [role='listbox'] {
      max-height: min(52dvh, 380px);
      overflow: auto;
      margin-top: 8px;
    }
    [role='option'] {
      width: 100%;
      background: transparent;
      border: none;
      border-radius: var(--ui-radius-md);
      cursor: pointer;
      text-align: left;
      font: inherit;
      color: inherit;
      min-height: 46px;
      overflow-wrap: anywhere;
    }
    [role='option']:hover {
      background: var(--ui-hover);
    }
    [role='option'][aria-selected='true'] {
      background: var(--ui-brand-soft);
      color: var(--ui-color-on-primary-soft);
    }
    [role='option'] mat-icon:last-child {
      margin-left: auto;
    }
    mat-icon {
      flex-shrink: 0;
    }
    small,
    [role='status'] {
      font-size: 12px;
      color: var(--ui-color-text-secondary);
    }
    [role='status']:not(:empty) {
      padding: 12px;
      text-align: center;
    }
    @media (forced-colors: active) {
      [role='option'][aria-selected='true'] {
        outline: 2px solid Highlight;
        outline-offset: -2px;
      }
    }
  `,
})
export class QuickSearch {
  readonly ref = inject(MatDialogRef<QuickSearch, SearchResult>);
  private readonly api = inject(UserApiService);
  private readonly links = inject<readonly NavigationLink[]>(MAT_DIALOG_DATA);
  private readonly query = signal('');
  private readonly options = viewChildren<ElementRef<HTMLButtonElement>>('option');
  readonly active = signal(0);
  readonly canSearchMembers = this.links.some((link) => link.route === '/users');

  readonly members = toSignal(
    toObservable(this.query).pipe(switchMap((keyword) => this.lookup(keyword))),
    { initialValue: { items: [] as User[], message: '' } },
  );

  readonly results = computed<SearchResult[]>(() => {
    const keyword = this.query().toLowerCase();
    const pages = this.links.filter((item) =>
      (item.label + item.route).toLowerCase().includes(keyword),
    );
    const people = this.members().items.map((member) => ({
      label: member.name,
      route: '/users',
      icon: 'person',
      member,
    }));
    return [...pages, ...people];
  });

  private lookup(keyword: string) {
    const items: User[] = [];
    if (!keyword || !this.canSearchMembers) {
      return of({ items, message: '' });
    }
    return timer(250).pipe(
      switchMap(() =>
        from(
          this.api.getUsers({
            keyword,
            page: 1,
            pageSize: 5,
            sortBy: 'displayName',
            sortDirection: 'asc',
          }),
        ),
      ),
      map((result) => ({ items: result.items, message: '' })),
      startWith({ items, message: '正在搜索成员…' }),
      catchError(() => of({ items, message: '暂时无法搜索成员，请稍后重试' })),
    );
  }

  update(value: string): void {
    this.query.set(value.trim());
    this.active.set(0);
  }

  move(event: Event, delta: number): void {
    event.preventDefault();
    const size = this.results().length;
    if (!size) return;
    const index = (this.active() + size + delta) % size;
    this.active.set(index);
    this.options()[index].nativeElement.scrollIntoView({ block: 'nearest' });
  }

  choose(event: Event): void {
    if (event instanceof KeyboardEvent && event.isComposing) return;
    const item = this.results()[this.active()];
    if (item) this.ref.close(item);
  }
}
