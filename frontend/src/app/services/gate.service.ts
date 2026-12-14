
import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';

import { environment } from '../../environments/environment';
import { SessionStatus } from '../models/parking.models';

import {
  GatewayStatus,
  RfidCard,
  CardCreateRequest,
  CardCreateResponse,
  WalkInCreateRequest,
  WalkInResponse,
  GateRfidRequest,
  GateRfidResponse,
  BarrierControlRequest,
  BarrierControlResponse,
  PaymentConfirmRequest,
  PaymentConfirmResponse,
  ExitConfirmRequest,
  ExitConfirmResponse,
  ParkingSession,
  MqttMessage
} from '../models/gate.models';

@Injectable({
  providedIn: 'root'
})
export class GateService {

  private readonly apiUrl =
    `${environment.apiUrl}/gate`;

  constructor(private http: HttpClient) {}

  getGatewayStatus(): Observable<GatewayStatus> {
    return this.http.get<GatewayStatus>(
      `${this.apiUrl}/status`
    );
  }

  getMqttLog(): Observable<MqttMessage[]> {
    return this.http.get<MqttMessage[]>(`${this.apiUrl}/mqtt-log`);
  }

  getCards(): Observable<RfidCard[]> {
    return this.http.get<RfidCard[]>(
      `${this.apiUrl}/cards`
    );
  }

  createCard(
    payload: CardCreateRequest
  ): Observable<CardCreateResponse> {

    return this.http.post<CardCreateResponse>(
      `${this.apiUrl}/cards`,
      payload
    );
  }

  createWalkIn(
    payload: WalkInCreateRequest
  ): Observable<WalkInResponse> {

    return this.http.post<WalkInResponse>(
      `${this.apiUrl}/walk-ins`,
      payload
    );
  }

  swipeCard(
    payload: GateRfidRequest
  ): Observable<GateRfidResponse> {

    return this.http.post<GateRfidResponse>(
      `${this.apiUrl}/rfid-swipe`,
      payload
    );
  }

  overrideBarrier(
    payload: BarrierControlRequest
  ): Observable<BarrierControlResponse> {

    return this.http.post<BarrierControlResponse>(
      `${this.apiUrl}/barrier/override`,
      payload
    );
  }

  confirmPayment(
    payload: PaymentConfirmRequest
  ): Observable<PaymentConfirmResponse> {

    return this.http.post<PaymentConfirmResponse>(
      `${this.apiUrl}/payment/confirm`,
      payload
    );
  }

  confirmExit(
    payload: ExitConfirmRequest
  ): Observable<ExitConfirmResponse> {

    return this.http.post<ExitConfirmResponse>(
      `${this.apiUrl}/exit/confirm`,
      payload
    );
  }

  getSessions(
    limit = 50,
    status?: SessionStatus
  ): Observable<ParkingSession[]> {

    let params = new HttpParams()
      .set('limit', limit);

    if (status) {
      params = params.set('status', status);
    }

    return this.http.get<ParkingSession[]>(
      `${this.apiUrl}/sessions`,
      { params }
    );
  }
}
