
import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

import { environment } from '../../environments/environment';

import {
  BookingCreateRequest,
  BookingResponse,
  BookingVerifyRequest,
  BookingVerifyResponse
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
