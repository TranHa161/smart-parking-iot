
import { HttpInterceptorFn } from '@angular/common/http';

import { environment } from '../../environments/environment';

export const authInterceptor: HttpInterceptorFn = (
  req,
  next
) => {

  const token = localStorage.getItem(
    'smart-parking-token'
  );

  const isBackendRequest =
    req.url === environment.apiUrl ||
    req.url.startsWith(`${environment.apiUrl}/`);

  if (token && isBackendRequest) {

    req = req.clone({
      setHeaders: {
        Authorization: `Bearer ${token}`
      }
    });

  }

  return next(req);
};
