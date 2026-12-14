import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';

import { environment } from '../../environments/environment';
import { AuthService } from './auth.service';

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const token = auth.getToken();

  const isBackendRequest =
    req.url === environment.apiUrl ||
    req.url.startsWith(`${environment.apiUrl}/`);

  if (!token || !isBackendRequest) return next(req);

  return next(
    req.clone({ setHeaders: { Authorization: `Bearer ${token}` } })
  ).pipe(
    catchError((err: unknown) => {
      // Token hết hạn hoặc tài khoản bị khóa. So token để nhiều request lỗi cùng lúc
      // chỉ xử lý một lần và không xóa nhầm phiên vừa đăng nhập lại.
      const expired =
        err instanceof HttpErrorResponse &&
        err.status === 401 &&
        !req.url.endsWith('/auth/login') &&
        auth.getToken() === token;

      if (expired) {
        auth.logout();
        // Đang chuyển trang thì route guard tự đưa về đăng nhập
        if (!router.currentNavigation()) {
          void router.navigate(['/login'], {
            queryParams: { expired: 1, returnUrl: router.url }
          });
        }
      }

      return throwError(() => err);
    })
  );
};
