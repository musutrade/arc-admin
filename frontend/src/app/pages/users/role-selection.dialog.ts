import { Component, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { Role } from '../../core/models';

@Component({
  selector: 'app-role-selection-dialog',
  imports: [MatDialogModule, MatIconModule],
  template: `
    <form class="editor-dialog compact-dialog" (submit)="submit(); $event.preventDefault()">
      <div class="dialog-title-row">
        <mat-icon>rule</mat-icon>
        <h2>修改角色</h2>
      </div>
      <p class="dialog-message">所选角色将替换用户现有的角色分配。</p>
      <div class="form-field">
        <label for="selected-roles">角色</label>
        <select id="selected-roles" multiple (change)="onRoleSelectionChange($event)">
          @for (role of roles; track role.id) {
            <option [value]="role.id" [selected]="selectedRoleIds().includes(role.id)">
              {{ role.name }}
            </option>
          }
        </select>
      </div>
      <div class="dialog-actions">
        <button type="button" class="btn-outline" mat-dialog-close>取消</button>
        <button type="submit" class="btn-primary">应用角色</button>
      </div>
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
