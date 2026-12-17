import { Component, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Role } from '../../../core/models';
import { RolePicker } from './role-picker';

const SAMPLE_ROLES: readonly Role[] = [
  {
    id: '1',
    code: 'viewer',
    name: '查看者',
    category: '只读',
    icon: 'visibility',
    color: 'success',
    description: '只读访问',
    dataScope: 'self',
    isActive: true,
    members: 1,
    permissionGroupIds: [],
  },
  {
    id: '2',
    code: 'disabled_role',
    name: '已停用角色',
    category: '业务',
    icon: 'work',
    color: 'neutral',
    description: '停用测试',
    dataScope: 'self',
    isActive: false,
    members: 0,
    permissionGroupIds: [],
  },
];

@Component({
  imports: [RolePicker],
  template: ` <app-role-picker [roles]="roles" [(selected)]="selected" [disabled]="disabled()" /> `,
})
class RolePickerHostComponent {
  readonly roles = SAMPLE_ROLES;
  readonly selected = signal<string[]>([]);
  readonly disabled = signal(false);
}

describe('RolePicker', () => {
  it('filters roles, toggles active selection, and blocks inactive or disabled toggles', async () => {
    await TestBed.configureTestingModule({
      imports: [RolePickerHostComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    const fixture = TestBed.createComponent(RolePickerHostComponent);
    await fixture.whenStable();

    const el = fixture.nativeElement as HTMLElement;
    const checkboxes = el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(checkboxes.length).toBe(2);
    expect(checkboxes[1].disabled).toBe(true);

    checkboxes[0].dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(fixture.componentInstance.selected()).toEqual(['1']);
    expect(el.textContent).toContain('已选 1 个角色');

    checkboxes[0].dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(fixture.componentInstance.selected()).toEqual([]);

    const picker = fixture.debugElement.children[0].componentInstance as RolePicker;
    picker.toggle(SAMPLE_ROLES[1]);
    expect(fixture.componentInstance.selected()).toEqual([]);

    fixture.componentInstance.disabled.set(true);
    await fixture.whenStable();
    picker.toggle(SAMPLE_ROLES[0]);
    expect(fixture.componentInstance.selected()).toEqual([]);

    fixture.componentInstance.disabled.set(false);
    picker.query.set('不存在');
    await fixture.whenStable();
    expect(el.textContent).toContain('没有匹配的角色');
  });
});
