import { TestBed } from '@angular/core/testing';
import {
  ActivatedRouteSnapshot,
  CanActivateFn,
  Router,
  RouterStateSnapshot,
  UrlTree,
  provideRouter
} from '@angular/router';
import { firstValueFrom, isObservable, of, throwError } from 'rxjs';
import { vi } from 'vitest';

import { authGuard } from './auth-guard';
import { AuthService, User } from '../services/auth.service';
import { signal } from '@angular/core';

describe('authGuard', () => {
  let router: Router;
  let mockAuth: {
    getToken: ReturnType<typeof vi.fn>;
    verifySession: ReturnType<typeof vi.fn>;
    logout: ReturnType<typeof vi.fn>;
    connectionError: ReturnType<typeof signal<string | null>>;
  };

  const executeGuard: CanActivateFn = (...guardParameters) =>
    TestBed.runInInjectionContext(() => authGuard(...guardParameters));

  beforeEach(() => {
    mockAuth = {
      getToken: vi.fn(),
      verifySession: vi.fn(),
      logout: vi.fn(),
      connectionError: signal<string | null>(null)
    };

    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: mockAuth }
      ]
    });

    router = TestBed.inject(Router);
  });

  it('should redirect to /login with returnUrl when no token exists', () => {
    mockAuth.getToken.mockReturnValue(null);
    const result = executeGuard(
      {} as ActivatedRouteSnapshot,
      { url: '/booking?slot=1' } as RouterStateSnapshot
    );

    expect(result instanceof UrlTree).toBe(true);
    expect(router.serializeUrl(result as UrlTree)).toBe(
      '/login?returnUrl=%2Fbooking%3Fslot%3D1'
    );
  });

  it('should allow access when verifySession returns an active user with allowed role', async () => {
    const activeUser: User = {
      id: 1,
      name: 'Khách',
      email: 'user@example.com',
      phone: '0900000001',
      role: 'user',
      is_active: true
    };
    mockAuth.getToken.mockReturnValue('token-123');
    mockAuth.verifySession.mockReturnValue(of(activeUser));

    const result = executeGuard(
      {} as ActivatedRouteSnapshot,
      { url: '/booking' } as RouterStateSnapshot
    );
    const resolved = isObservable(result) ? await firstValueFrom(result) : result;

    expect(resolved).toBe(true);
    expect(mockAuth.verifySession).toHaveBeenCalledTimes(1);
  });

  it('should set connectionError on network error instead of silently failing', async () => {
    mockAuth.getToken.mockReturnValue('token-123');
    mockAuth.verifySession.mockReturnValue(throwError(() => ({ status: 0 })));

    const result = executeGuard(
      {} as ActivatedRouteSnapshot,
      { url: '/booking' } as RouterStateSnapshot
    );
    const resolved = isObservable(result) ? await firstValueFrom(result) : result;

    expect(resolved).toBe(false);
    expect(mockAuth.connectionError()).toContain('Không kết nối được máy chủ');
  });
});
