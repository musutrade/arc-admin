import { Component, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, Router } from '@angular/router';
import { defaultLandingRoute } from '../../app.navigation';
import { AuthService } from '../../core/auth.service';
import { ButtonDirective } from '../../shared/ui';

type ErrorStatus = 403 | 404 | 500;

@Component({
  selector: 'app-error-page',
  imports: [ButtonDirective, MatIconModule],
  templateUrl: './error-page.html',
  styleUrl: './error-page.scss',
})
export class ErrorPage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);

  readonly status = this.readStatus(this.route.snapshot.data['status']);

  goHome(): void {
    void this.router.navigate([
      defaultLandingRoute((permissions) => this.auth.hasAllPermissions(permissions)),
    ]);
  }

  goBack(): void {
    window.history.back();
  }

  reload(): void {
    window.location.reload();
  }

  private readStatus(value: unknown): ErrorStatus {
    return value === 403 || value === 404 || value === 500 ? value : 404;
  }
}
