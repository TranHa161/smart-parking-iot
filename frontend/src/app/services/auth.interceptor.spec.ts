import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { vi } from 'vitest';

import { environment } from '../../environments/environment';
import { authInterceptor } from './auth.interceptor';

describe('authInterceptor', () => {
  const tokenKey = 'smart-parking-token';

  function setup() {
    localStorage.setItem(tokenKey, 'old');
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting()
      ]
    });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    return { http: TestBed.inject(HttpClient), api: TestBed.inject(HttpTestingController), navigate };
  }

  const ignore = { error: () => undefined };
  const unauthorized = { status: 401, statusText: 'Unauthorized' };

  afterEach(() => localStorage.clear());

  it('logs out and opens the login page once when several requests expire together', () => {
    const { http, api, navigate } = setup();
    http.get(`${environment.apiUrl}/slots`).subscribe(ignore);
    http.get(`${environment.apiUrl}/gate/sessions`).subscribe(ignore);
    const first = api.expectOne(`${environment.apiUrl}/slots`);
    expect(first.request.headers.get('Authorization')).toBe('Bearer old');
    first.flush(null, unauthorized);
    api.expectOne(`${environment.apiUrl}/gate/sessions`).flush(null, unauthorized);
    expect(localStorage.getItem(tokenKey)).toBeNull();
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith(['/login'], { queryParams: { expired: 1, returnUrl: '/' } });
  });

  it('keeps the session on a wrong login, a 403, or when a newer login replaced the token', () => {
    const { http, api, navigate } = setup();
    http.post(`${environment.apiUrl}/auth/login`, {}).subscribe(ignore);
    api.expectOne(`${environment.apiUrl}/auth/login`).flush(null, unauthorized);
    http.get(`${environment.apiUrl}/reports`).subscribe(ignore);
    api.expectOne(`${environment.apiUrl}/reports`).flush(null, { status: 403, statusText: 'Forbidden' });
    http.get(`${environment.apiUrl}/slots`).subscribe(ignore);
    localStorage.setItem(tokenKey, 'new');
    api.expectOne(`${environment.apiUrl}/slots`).flush(null, unauthorized);
    expect(localStorage.getItem(tokenKey)).toBe('new');
    expect(navigate).not.toHaveBeenCalled();
  });
});
