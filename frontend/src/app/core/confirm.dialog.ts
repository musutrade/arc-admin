import { Component, inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { ButtonDirective, DialogShellComponent } from '../shared/ui';

export interface ConfirmDialogData {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
}

@Component({
  selector: 'app-confirm-dialog',
  imports: [ButtonDirective, DialogShellComponent, MatDialogModule],
  template: `
    <app-dialog-shell
      [title]="data.title"
      size="compact"
      [tone]="data.danger ? 'danger' : 'primary'"
      [icon]="data.danger ? 'warning' : 'help'"
    >
      <p class="confirm-message">{{ data.message }}</p>

      <ng-container dialogFooter>
        <button type="button" appButton variant="glass" mat-dialog-close>取消</button>
        <button
          type="button"
          appButton
          [variant]="data.danger ? 'danger' : 'brand'"
          [mat-dialog-close]="true"
        >
          {{ data.confirmLabel }}
        </button>
      </ng-container>
    </app-dialog-shell>
  `,
  styles: `
    .confirm-message {
      margin: 0;
      color: var(--ui-color-text-secondary);
      font-size: 14px;
      line-height: 22px;
    }
  `,
})
export class ConfirmDialog {
  readonly data = inject<ConfirmDialogData>(MAT_DIALOG_DATA);
}
