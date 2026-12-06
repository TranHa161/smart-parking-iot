import { HistoryComponent } from './pages/customer/history/history.component';
import { Routes } from '@angular/router';

import { LoginComponent } from './pages/login/login.component';
import { RegisterComponent } from './pages/register/register.component';

import { AdminLayoutComponent } from './layouts/admin-layout/admin-layout.component';
import { CustomerLayoutComponent } from './layouts/customer-layout/customer-layout.component';

import { DashboardComponent } from './pages/admin/dashboard/dashboard.component';

import { HomeComponent } from './pages/home/home.component';
import { BookingComponent } from './pages/booking/booking.component';
import { ConfirmationComponent } from './pages/confirmation/confirmation.component';
import { AccountComponent } from './pages/customer/account/account.component';
import { CheckInComponent } from './pages/admin/check-in/check-in.component';

//admin
import { CustomersComponent } from './pages/admin/customers/customers.component';
import { ParkingLotsComponent } from './pages/admin/parking-lots/parking-lots.component';
import { BookingsComponent } from './pages/admin/bookings/bookings.component';
import { ParkingSessionsComponent } from './pages/admin/parking-sessions/parking-sessions.component';
import { PaymentsComponent } from './pages/admin/payments/payments.component';
import { IotComponent } from './pages/admin/iot/iot.component';
import { adminGuard, authGuard, customerGuard, staffGuard } from './guards/auth-guard';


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
        component: DashboardComponent,
        canActivate: [adminGuard]
      },
      {
        path: 'check-in',
        component: CheckInComponent,
        canActivate: [staffGuard]
      },
      {
        path: 'customers',
        component: CustomersComponent,
        canActivate: [adminGuard]
      },
      {
        path: 'parking-lots',
        component: ParkingLotsComponent,
        canActivate: [adminGuard]
      },
      {
        path: 'bookings',
        component: BookingsComponent,
        canActivate: [adminGuard]
      },
      {
        path: 'parking-sessions',
        component: ParkingSessionsComponent,
        canActivate: [staffGuard]
      },
      {
        path: 'payments',
        component: PaymentsComponent,
        canActivate: [staffGuard]
      },
      {
        path: 'iot',
        component: IotComponent,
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
        canActivate: [authGuard]
      }
    ]
  },

  {
    path: '**',
    redirectTo: 'home'
  }
];
