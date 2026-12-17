import { Component, computed, input } from '@angular/core';

export type AvatarSize = 'xs' | 'sm' | 'md' | 'lg';

export function normalizeAvatarColor(value: string | number | null | undefined): string {
  const numeric = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  if (Number.isFinite(numeric) && numeric >= 1) {
    return String(((Math.trunc(numeric) - 1) % 7) + 1);
  }
  return '1';
}

export function extractAvatarInitials(name: string, maxChars: 1 | 2 = 2): string {
  const trimmed = name.trim();
  if (!trimmed) {
    return '?';
  }
  if (maxChars === 1) {
    return trimmed.charAt(0).toUpperCase();
  }
  return trimmed
    .split(/\s+/)
    .map((part) => part[0] ?? '')
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

@Component({
  selector: 'app-avatar',
  host: {
    class: 'ui-avatar',
    '[attr.data-avatar]': 'colorIndex()',
    '[attr.data-size]': 'size()',
    '[class.with-ring]': 'ring()',
    '[attr.aria-hidden]': "decorative() ? 'true' : null",
    '[attr.role]': "decorative() ? null : 'img'",
    '[attr.aria-label]': 'decorative() ? null : name()',
  },
  template: `
    <span class="avatar-text">{{ resolvedInitials() }}</span>
    @if (online() !== null) {
      <span class="online-dot" [class.is-online]="online()" aria-hidden="true"></span>
    }
  `,
  styles: `
    :host {
      position: relative;
      display: inline-grid;
      place-items: center;
      flex: none;
      width: 34px;
      height: 34px;
      border-radius: 50%;
      color: var(--ui-color-text-primary);
      font-size: 12.5px;
      font-weight: 600;
      line-height: 1;
      user-select: none;
    }

    :host([data-size='xs']) {
      width: 24px;
      height: 24px;
      font-size: 11px;
    }

    :host([data-size='sm']) {
      width: 34px;
      height: 34px;
      font-size: 12.5px;
    }

    :host([data-size='md']) {
      width: 36px;
      height: 36px;
      font-size: 13.5px;
    }

    :host([data-size='lg']) {
      width: 64px;
      height: 64px;
      font-size: 22px;
    }

    :host(.with-ring) {
      box-shadow: 0 0 0 2px var(--ui-color-surface-panel);
    }

    @for $index from 1 through 7 {
      :host([data-avatar='#{$index}']) {
        background: linear-gradient(135deg, var(--ui-avatar-#{$index}));
      }
    }

    .online-dot {
      position: absolute;
      right: 0;
      bottom: 0;
      width: 9px;
      height: 9px;
      border-radius: 50%;
      border: 2px solid var(--ui-color-surface-panel);
      background: var(--ui-text-3);
    }

    .online-dot.is-online {
      background: var(--ui-color-success);
    }

    :host([data-size='xs']) .online-dot {
      width: 7px;
      height: 7px;
      border-width: 1.5px;
    }

    :host([data-size='lg']) .online-dot {
      width: 14px;
      height: 14px;
      right: 2px;
      bottom: 2px;
    }
  `,
})
export class AvatarComponent {
  readonly name = input('');
  readonly initials = input<string | null>(null);
  readonly color = input<string | number>('1');
  readonly size = input<AvatarSize>('sm');
  readonly maxChars = input<1 | 2>(2);
  readonly online = input<boolean | null>(null);
  readonly ring = input(false);
  readonly decorative = input(true);

  protected readonly colorIndex = computed(() => normalizeAvatarColor(this.color()));
  protected readonly resolvedInitials = computed(() => {
    const explicit = this.initials()?.trim();
    return explicit || extractAvatarInitials(this.name(), this.maxChars());
  });
}
