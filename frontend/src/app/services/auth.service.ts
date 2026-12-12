
import { Injectable, signal } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, of, tap } from 'rxjs';

import { environment } from '../../environments/environment';
import { UserRole } from '../models/parking.models';

export interface User {
  id: number;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  is_active: boolean;
  created_at?: string | null;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  user: User;
}

export interface UserProfileUpdateRequest {
  name?: string;
  phone?: string;
}

export interface CreateGuardRequest {
  name: string;
  email: string;
  phone: string;
  password: string;
  role?: 'guard';
}

@Injectable({ providedIn: 'root' })
export class AuthService {

  private readonly apiUrl = `${environment.apiUrl}/auth`;

  private readonly tokenKey = 'smart-parking-token';
  private readonly userKey = 'smart-parking-current-user';
  private readonly meCacheTtlMs = 60_000;

  private meCacheUser: User | null = null;
  private meCacheToken: string | null = null;
  private meCacheTimestamp = 0;

  readonly connectionError = signal<string | null>(null);

  constructor(private http: HttpClient) {}

  private saveSession(response: AuthResponse): void {
    localStorage.setItem(this.tokenKey, response.access_token);
    localStorage.setItem(this.userKey, JSON.stringify(response.user));
    this.meCacheUser = response.user;
    this.meCacheToken = response.access_token;
    this.meCacheTimestamp = Date.now();
    this.connectionError.set(null);
  }

  private updateCachedUser(user: User): void {
    localStorage.setItem(this.userKey, JSON.stringify(user));
    this.meCacheUser = user;
    this.meCacheToken = this.getToken();
    this.meCacheTimestamp = Date.now();
    this.connectionError.set(null);
  }

  // ==========================
  // AUTHENTICATION
  // ==========================

  register(
    name: string,
    email: string,
    phone: string,
    password: string
  ): Observable<AuthResponse> {

    return this.http.post<AuthResponse>(
      `${this.apiUrl}/register`,
      { name, email, phone, password }
    ).pipe(
      tap(response => {
        if (response?.access_token && response?.user) {
          this.saveSession(response);
        }
      })
    );
  }

  login(
    email: string,
    password: string
  ): Observable<AuthResponse> {

    return this.http.post<AuthResponse>(
      `${this.apiUrl}/login`,
      { email, password }
    ).pipe(
      tap(response => {
        this.saveSession(response);
      })
    );
  }

  getMe(): Observable<User> {
    return this.http.get<User>(
      `${this.apiUrl}/me`
    ).pipe(
      tap(user => {
        this.updateCachedUser(user);
      })
    );
  }

  verifySession(force = false): Observable<User> {
    const token = this.getToken();
    const isFresh =
      !force &&
      !!token &&
      this.meCacheToken === token &&
      this.meCacheUser !== null &&
      Date.now() - this.meCacheTimestamp < this.meCacheTtlMs;

    if (isFresh && this.meCacheUser) {
      return of(this.meCacheUser);
    }

    return this.getMe();
  }

  updateProfile(
    payload: UserProfileUpdateRequest
  ): Observable<User> {
    return this.http.patch<User>(
      `${this.apiUrl}/me`,
      payload
    ).pipe(
      tap(user => {
        this.updateCachedUser(user);
      })
    );
  }

  changePassword(
    oldPassword: string,
    newPassword: string
  ): Observable<unknown> {

    return this.http.post<unknown>(
      `${this.apiUrl}/change-password`,
      {
        old_password: oldPassword,
        new_password: newPassword
      }
    );
  }

  // ==========================
  // ADMIN - USER MANAGEMENT
  // ==========================

  getUsers(role?: UserRole): Observable<User[]> {

    let params = new HttpParams();

    if (role) {
      params = params.set('role', role);
    }

    return this.http.get<User[]>(
      `${this.apiUrl}/users`,
      { params }
    );
  }

  createGuard(
    payload: CreateGuardRequest
  ): Observable<User> {

    return this.http.post<User>(
      `${this.apiUrl}/guards`,
      {
        ...payload,
        role: 'guard'
      }
    );
  }

  updateUserStatus(
    userId: number,
    isActive: boolean
  ): Observable<User> {

    return this.http.patch<User>(
      `${this.apiUrl}/users/${userId}/status`,
      {
        is_active: isActive
      }
    );
  }

  resetUserPassword(
    userId: number,
    newPassword: string
  ): Observable<User> {

    return this.http.post<User>(
      `${this.apiUrl}/users/${userId}/reset-password`,
      {
        new_password: newPassword
      }
    );
  }

  deleteUser(userId: number): Observable<unknown> {

    return this.http.delete<unknown>(
      `${this.apiUrl}/users/${userId}`
    );
  }

  // ==========================
  // SESSION HELPERS
  // ==========================

  getCurrentUser(): User | null {
    const raw = localStorage.getItem(this.userKey);

    if (!raw) return null;

    try {
      return JSON.parse(raw) as User;
    } catch {
      return null;
    }
  }

  getToken(): string | null {
    return localStorage.getItem(this.tokenKey);
  }

  isLoggedIn(): boolean {
    return !!this.getToken();
  }

  hasRole(...roles: UserRole[]): boolean {
    const user = this.getCurrentUser();

    return !!user &&
      user.is_active &&
      roles.includes(user.role);
  }

  isAdmin(): boolean {
    return this.hasRole('admin');
  }

  isStaff(): boolean {
    return this.hasRole('admin', 'guard');
  }

  logout(): void {
    localStorage.removeItem(this.tokenKey);
    localStorage.removeItem(this.userKey);
    this.meCacheUser = null;
    this.meCacheToken = null;
    this.meCacheTimestamp = 0;
    this.connectionError.set(null);
  }
}
