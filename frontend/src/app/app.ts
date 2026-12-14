import { Component, inject, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';

import { AuthService } from './services/auth.service';
import { ConfirmDialogComponent } from './shared/confirm-dialog.component';

@Component({
  imports: [RouterOutlet, ConfirmDialogComponent],
  selector: 'app-root',
  styleUrl: './app.css',
  templateUrl: './app.html',
})
export class App {
  protected readonly title = signal('parking-frontend');
  protected readonly authService = inject(AuthService, { optional: true });

  protected reload(): void {
    location.reload();
  }
}
