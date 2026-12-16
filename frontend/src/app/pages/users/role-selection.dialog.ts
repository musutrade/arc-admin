import { Component, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { Role } from '../../core/models';
import { DialogShellComponent } from '../../shared/ui';

@Component({
  selector: 'app-role-selection-dialog',
  imports: [DialogShellComponent, MatDialogModule],
  template: `
    <form (submit)="submit(); $event.preventDefault()" novalidate>
      <app-dialog-shell
        title="修改角色"
        subtitle="所选角色将替换用户现有的角色分配。"
        icon="badge"
        size="compact"
      >
        <div class="form-field">
          <label for="selected-roles">角色</label>
          <select
            id="selected-roles"
            multiple
            aria-describedby="selected-roles-hint"
            (change)="onRoleSelectionChange($event)"
          >
            @for (role of roles; track role.id) {
              <option [value]="role.id" [selected]="selectedRoleIds().includes(role.id)">
                {{ role.name }}
              </option>
            }
          </select>
          <span id="selected-roles-hint" class="field-hint">按住 Ctrl/Cmd 可多选角色。</span>
        </div>

        <ng-container dialogFooter>
          <button type="button" class="btn-outline" mat-dialog-close>取消</button>
          <button type="submit" class="btn-primary">应用角色</button>
        </ng-container>
      </app-dialog-shell>
    </form>
  `,
  styleUrl: '../../core/editor-dialog.scss',
})
export class RoleSelectionDialog {
  readonly roles = inject<Role[]>(MAT_DIALOG_DATA);
  private readonly dialogRef = inject(MatDialogRef<RoleSelectionDialog>);
  readonly selectedRoleIds = signal<string[]>([]);

  onRoleSelectionChange(event: Event): void {
    const select = event.target as HTMLSelectElement;
    this.selectedRoleIds.set(Array.from(select.selectedOptions, (option) => option.value));
  }

  submit(): void {
    this.dialogRef.close(this.selectedRoleIds());
  }
}
