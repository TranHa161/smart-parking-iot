
import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';

import { environment } from '../../environments/environment';

import {
  AdminBookingListResponse,
  AdminBookingQuery,
  BookingCreateRequest,
  BookingResponse,
  BookingVerifyRequest,
  BookingVerifyResponse,
  QrCheckResponse
} from '../models/parking.models';

@Injectable({
  providedIn: 'root'
})
export class BookingService {

  private readonly apiUrl =
    `${environment.apiUrl}/bookings`;

  constructor(private http: HttpClient) {}

  // Tạo booking
  createBooking(
    payload: BookingCreateRequest
  ): Observable<BookingResponse> {

    return this.http.post<BookingResponse>(
      this.apiUrl,
      payload
    );
  }

  // Lấy booking của người dùng hiện tại
  getMyBookings(): Observable<BookingResponse[]> {

    return this.http.get<BookingResponse[]>(
      `${this.apiUrl}/me`
    );
  }

  // Lấy chi tiết booking
  getBookingDetails(
    id: number
  ): Observable<BookingResponse> {

    return this.http.get<BookingResponse>(
      `${this.apiUrl}/${id}`
    );
  }

  // Hủy booking
  cancelBooking(
    id: number
  ): Observable<BookingResponse> {

    return this.http.post<BookingResponse>(
      `${this.apiUrl}/${id}/cancel`,
      {}
    );
  }

  // Bảo vệ kiểm tra QR ngay khi quét, chưa cấp thẻ
  checkQr(token: string): Observable<QrCheckResponse> {
    return this.http.post<QrCheckResponse>(`${this.apiUrl}/check-qr`, { qr_code_token: token });
  }

  // Danh sách booking toàn bãi cho Admin (phân trang server)
  getAdminBookings(
    query: AdminBookingQuery = {}
  ): Observable<AdminBookingListResponse> {
    let params = new HttpParams();

    if (query.status) {
      params = params.set('status', query.status);
    }
    if (query.from) {
      params = params.set('from', query.from);
    }
    if (query.to) {
      params = params.set('to', query.to);
    }
    if (query.q && query.q.trim()) {
      params = params.set('q', query.q.trim());
    }
    if (query.limit != null) {
      params = params.set('limit', String(query.limit));
    }
    if (query.offset != null) {
      params = params.set('offset', String(query.offset));
    }

    return this.http.get<AdminBookingListResponse>(
      this.apiUrl,
      { params }
    );
  }

  // Xác minh QR và cấp thẻ RFID
  verifyBooking(
    payload: BookingVerifyRequest
  ): Observable<BookingVerifyResponse> {

    return this.http.post<BookingVerifyResponse>(
      `${this.apiUrl}/verify`,
      payload
    );
  }
}
