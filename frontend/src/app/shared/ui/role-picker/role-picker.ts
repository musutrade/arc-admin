import { Component, computed, input, model, signal } from '@angular/core';
import { Role } from '../../../core/models';
import { SearchInputComponent } from '../search-input/search-input';

@Component({
  selector: 'app-role-picker',
  imports: [SearchInputComponent],
  template: `
    <fieldset [disabled]="disabled()">
      <legend>角色</legend>
      <app-search-input
        [(value)]="query"
        [compact]="true"
        [disabled]="disabled()"
        placeholder="搜索角色名称、编码或描述"
        ariaLabel="搜索可分配角色"
      />
      <span id="user-roles-hint" class="field-hint" aria-live="polite">
        已选 {{ selected().length }} 个角色
      </span>
      <div class="choices custom-scrollbar">
        @for (role of visibleRoles(); track role.id) {
          <label>
            <input
              type="checkbox"
              [value]="role.id"
              [checked]="selected().includes(role.id)"
              [disabled]="disabled() || !role.isActive"
              (change)="toggle(role)"
            />
            <span>
              {{ role.name }}
              @if (!role.isActive) {
                （停用）
              }
              <code>{{ role.code }}</code>
              @if (role.description) {
                <small>{{ role.description }}</small>
              }
            </span>
          </label>
        } @empty {
          <p>{{ query() ? '没有匹配的角色' : '暂无可分配角色' }}</p>
        }
      </div>
    </fieldset>
  `,
  styles: `
    :host,
    fieldset {
      display: block;
      min-width: 0;
    }
    fieldset {
      padding: 0;
      margin: 0;
      border: 0;
    }
    legend {
      padding: 0;
      margin-bottom: 8px;
      font-size: 13px;
      font-weight: 550;
    }
    .field-hint,
    small,
    code,
    p {
      color: var(--ui-color-text-secondary);
      font-size: 12px;
    }
    .field-hint {
      display: block;
      margin-block: 8px 4px;
    }
    code {
      margin-inline-start: 4px;
    }
    .choices {
      max-height: 192px;
      overflow: auto;
    }
    label {
      display: flex;
      align-items: center;
      min-height: 40px;
      gap: 10px;
      padding: 8px;
      border-radius: var(--ui-radius-sm);
      cursor: pointer;
      overflow-wrap: anywhere;
    }
    label:hover {
      background: var(--ui-hover);
    }
    label:has(:checked) {
      background: var(--ui-brand-soft);
    }
    label:has(:disabled) {
      color: var(--ui-color-text-secondary);
      cursor: not-allowed;
    }
    input {
      accent-color: var(--ui-brand-600);
      flex: none;
      width: 16px;
      height: 16px;
      margin: 0;
    }
    small {
      display: block;
    }
  `,
})
export class RolePicker {
  readonly roles = input.required<readonly Role[]>();
  readonly selected = model.required<string[]>();
  readonly disabled = input(false);
  readonly query = signal('');
  readonly visibleRoles = computed(() => {
    const query = this.query().toLowerCase().trim();
    return this.roles().filter((role) =>
      [role.name, role.code, role.description].some((text) => text.toLowerCase().includes(query)),
    );
  });

  toggle(role: Role): void {
    if (!role.isActive || this.disabled()) return;
    this.selected.update((ids) =>
      ids.includes(role.id) ? ids.filter((id) => id !== role.id) : [...ids, role.id],
    );
  }
}
