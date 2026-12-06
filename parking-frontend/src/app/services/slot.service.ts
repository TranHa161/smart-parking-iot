
import { Injectable } from '@angular/core';
import {
  HttpClient,
  HttpParams
} from '@angular/common/http';

import { Observable } from 'rxjs';

import { environment } from '../../environments/environment';

import {
  ParkingSlot,
  SlotCreateRequest,
  SlotStatus
} from '../models/parking.models';

@Injectable({
  providedIn: 'root'
})
export class SlotService {

  private readonly apiUrl =
    `${environment.apiUrl}/slots`;

  constructor(private http: HttpClient) {}

  // GET: Lấy danh sách slot
  getSlots(): Observable<ParkingSlot[]> {
    return this.http.get<ParkingSlot[]>(
      this.apiUrl
    );
  }

  // POST: Tạo slot
  createSlot(
    payload: SlotCreateRequest
  ): Observable<ParkingSlot> {

    return this.http.post<ParkingSlot>(
      this.apiUrl,
      payload
    );
  }

  // PUT: Ghi đè trạng thái slot
  overrideSlotStatus(
    slotId: number,
    newStatus: SlotStatus
  ): Observable<unknown> {

    const params = new HttpParams()
      .set('new_status', newStatus);

    return this.http.put<unknown>(
      `${this.apiUrl}/${slotId}/override`,
      null,
      { params }
    );
  }
}
