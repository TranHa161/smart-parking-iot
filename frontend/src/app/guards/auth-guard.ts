import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

import { catchError, map, of } from 'rxjs';

import { AuthService } from '../services/auth.service';
import { UserRole } from '../models/parking.models';

function buildLoginRedirect(router: Router, targetUrl: string) {
  const cleanUrl = targetUrl && targetUrl !== '/' && !targetUrl.startsWith('/login') && !targetUrl.startsWith('/register')
    ? targetUrl
    : null;

  return cleanUrl
    ? router.createUrlTree(['/login'], { queryParams: { returnUrl: cleanUrl } })
    : router.createUrlTree(['/login']);
}

export function roleGuard(
  ...allowedRoles: UserRole[]
): CanActivateFn {

  return (_route, state) => {

    const auth = inject(AuthService);
    const router = inject(Router);

    if (!auth.getToken()) {
      return buildLoginRedirect(router, state.url);
    }

    return auth.verifySession().pipe(

      map(user => {

        if (!user.is_active) {
          auth.logout();

          return buildLoginRedirect(router, state.url);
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

      catchError((err: { status?: number }) => {

        if (err?.status === 401 || err?.status === 403) {
          auth.logout();

          return of(buildLoginRedirect(router, state.url));
        }

        // Lỗi mạng / server tạm ngắt: thông báo rõ thay vì chặn im lặng
        auth.connectionError.set(
          'Không kết nối được máy chủ để xác thực phiên. Vui lòng kiểm tra kết nối mạng và thử lại.'
        );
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

// Vận hành cổng và thu tiền: chỉ bảo vệ
export const gateGuard = roleGuard('guard');

export const customerGuard = roleGuard('user');

// Trang chủ là công khai; bảo vệ và quản trị được đưa thẳng về trang làm việc.
// Không gọi máy chủ ở đây: trang đích sẽ tự xác thực phiên.
export const homeGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);

  if (!auth.getToken()) return true;
  if (auth.hasRole('admin')) return router.createUrlTree(['/admin/dashboard']);
  if (auth.hasRole('guard')) return router.createUrlTree(['/admin/check-in']);
  return true;
};
