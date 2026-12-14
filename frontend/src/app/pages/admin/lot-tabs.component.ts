import { Component } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';

@Component({
  selector: 'app-lot-tabs',
  standalone: true,
  imports: [RouterLink, RouterLinkActive],
  template: `
    <nav aria-label="Bãi xe và thiết bị">
      <a routerLink="/admin/parking-lots" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }">Chỗ đỗ</a>
      <a routerLink="/admin/parking-lots/iot" routerLinkActive="active">Thiết bị</a>
    </nav>
  `,
  styles: [`
    nav { display: flex; gap: 20px; margin-bottom: 20px; border-bottom: 1px solid var(--line); }
    a { padding: 12px 4px; border-bottom: 2px solid transparent; color: #64748b; font-weight: 600; }
    a:hover { text-decoration: none; }
    a.active { color: var(--brand); border-bottom-color: var(--brand); }
  `]
})
export class LotTabsComponent {}
