import { HistoryComponent } from './pages/customer/history/history.component';
import { Routes } from '@angular/router';

import { LoginComponent } from './pages/login/login.component';
import { RegisterComponent } from './pages/register/register.component';

import { AdminLayoutComponent } from './layouts/admin-layout/admin-layout.component';
import { CustomerLayoutComponent } from './layouts/customer-layout/customer-layout.component';


import { HomeComponent } from './pages/home/home.component';
import { BookingComponent } from './pages/booking/booking.component';
import { ConfirmationComponent } from './pages/confirmation/confirmation.component';
import { AccountComponent } from './pages/customer/account/account.component';

//admin
import { adminGuard, customerGuard, staffGuard } from './guards/auth-guard';


export const routes: Routes = [
  {
    path: '',
    redirectTo: 'home',
    pathMatch: 'full'
  },

  // Authentication
  {
    path: 'login',
    component: LoginComponent
  },
  {
    path: 'register',
    component: RegisterComponent
  },

  { path: 'guard', redirectTo: 'admin/check-in', pathMatch: 'full' },

  // Admin Web App
  {
  path: 'admin',
    component: AdminLayoutComponent,
    children: [
      {
        path: '',
        redirectTo: 'check-in',
        pathMatch: 'full'
      },
      {
        path: 'dashboard',
        loadComponent: () => import('./pages/admin/dashboard/dashboard.component').then(m => m.DashboardComponent),
        canActivate: [adminGuard]
      },
      {
        path: 'check-in',
        loadComponent: () => import('./pages/admin/check-in/check-in.component').then(m => m.CheckInComponent),
        canActivate: [staffGuard]
      },
      {
        path: 'customers',
        loadComponent: () => import('./pages/admin/customers/customers.component').then(m => m.CustomersComponent),
        canActivate: [adminGuard]
      },
      {
        path: 'parking-lots',
        loadComponent: () => import('./pages/admin/parking-lots/parking-lots.component').then(m => m.ParkingLotsComponent),
        canActivate: [adminGuard]
      },
      {
        path: 'bookings',
        loadComponent: () => import('./pages/admin/bookings/bookings.component').then(m => m.BookingsComponent),
        canActivate: [adminGuard]
      },
      {
        path: 'parking-sessions',
        loadComponent: () => import('./pages/admin/parking-sessions/parking-sessions.component').then(m => m.ParkingSessionsComponent),
        canActivate: [staffGuard]
      },
      {
        path: 'payments',
        loadComponent: () => import('./pages/admin/payments/payments.component').then(m => m.PaymentsComponent),
        canActivate: [staffGuard]
      },
      {
        path: 'iot',
        loadComponent: () => import('./pages/admin/iot/iot.component').then(m => m.IotComponent),
        canActivate: [staffGuard]
      },
      {
        path: 'account',
        loadComponent: () => import('./pages/customer/account/account.component').then(m => m.AccountComponent),
        canActivate: [staffGuard]
      }
    ]
  },

  // Customer Web App
  {
  path: '',
    component: CustomerLayoutComponent,
    children: [
      {
        path: 'home',
        component: HomeComponent
      },
      {
        path: 'booking',
        component: BookingComponent,
        canActivate: [customerGuard]
      },
      {
        path: 'booking/confirmation',
        component: ConfirmationComponent,
        canActivate: [customerGuard]
      },
      {
        path: 'history',
        component: HistoryComponent,
        canActivate: [customerGuard]
      },
      {
        path: 'account',
        component: AccountComponent,
        canActivate: [customerGuard]
      }
    ]
  },

  {
    path: '**',
    redirectTo: 'home'
  }
];
