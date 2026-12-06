
import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

import { catchError, map, of } from 'rxjs';

import { AuthService } from '../services/auth.service';
import { UserRole } from '../models/parking.models';

export function roleGuard(
  ...allowedRoles: UserRole[]
): CanActivateFn {

  return () => {

    const auth = inject(AuthService);
    const router = inject(Router);

    if (!auth.getToken()) {
      return router.createUrlTree(['/login']);
    }

    return auth.getMe().pipe(

      map(user => {

        if (!user.is_active) {
          auth.logout();

          return router.createUrlTree(['/login']);
        }

        if (allowedRoles.includes(user.role)) {
          return true;
        }

        switch (user.role) {

          case 'admin':
            return router.createUrlTree(['/admin/dashboard']);

          case 'guard':
            return router.createUrlTree(['/admin/check-in']);

          default:
            return router.createUrlTree(['/home']);
        }
      }),

      catchError(err => {

        if (err.status === 401 || err.status === 403) {
          auth.logout();

          return of(
            router.createUrlTree(['/login'])
          );
        }

        // Backend không khả dụng: không cho truy cập route.
        return of(false);
      })

    );
  };
}

export const authGuard = roleGuard(
  'admin',
  'guard',
  'user'
);

export const adminGuard = roleGuard('admin');

export const staffGuard = roleGuard(
  'admin',
  'guard'
);

export const customerGuard = roleGuard('user');
