import { Component, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { RolePicker } from './role-picker';
import { Role } from '../../core/models';
import { DialogShellComponent } from '../../shared/ui';

@Component({
  selector: 'app-role-selection-dialog',
  imports: [DialogShellComponent, MatDialogModule, RolePicker],
  template: `
    <form (submit)="submit(); $event.preventDefault()" novalidate>
      <app-dialog-shell
        title="修改角色"
        subtitle="所选角色将替换用户现有的角色分配。"
        icon="badge"
        size="compact"
      >
        <app-role-picker [roles]="roles" [(selected)]="selectedRoleIds" />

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

  submit(): void {
    this.dialogRef.close(this.selectedRoleIds());
  }
}
