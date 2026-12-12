import { Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, catchError, of, shareReplay, tap } from 'rxjs';

import { environment } from '../../environments/environment';
import { PublicConfig } from '../models/parking.models';

@Injectable({
  providedIn: 'root'
})
export class ConfigService {
  private readonly apiUrl = `${environment.apiUrl}/config`;

  private readonly configState = signal<PublicConfig | null>(null);
  private readonly loadedState = signal(false);

  readonly config = this.configState.asReadonly();
  readonly loaded = this.loadedState.asReadonly();

  private request$: Observable<PublicConfig | null> | null = null;

  constructor(private http: HttpClient) {}

  loadConfig(force = false): Observable<PublicConfig | null> {
    if (!force && this.request$) {
      return this.request$;
    }

    this.request$ = this.http.get<PublicConfig>(this.apiUrl).pipe(
      tap(data => {
        this.configState.set(data);
        this.loadedState.set(true);
      }),
      catchError(() => {
        // Fallback graceful theo hợp đồng mục 0.6:
        // nếu backend chưa có /config thì ẩn phần giá, trang vẫn chạy bình thường.
        this.configState.set(null);
        this.loadedState.set(true);
        return of(null);
      }),
      shareReplay(1)
    );

    return this.request$;
  }

  formatHourlyRate(rate?: number | null): string {
    if (rate == null || !Number.isFinite(rate)) {
      return '';
    }
    return new Intl.NumberFormat('vi-VN').format(rate) + 'đ';
  }
}
