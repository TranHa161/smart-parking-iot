
import { Injectable } from '@angular/core';

import {
  HttpClient,
  HttpParams
} from '@angular/common/http';

import { Observable } from 'rxjs';

import { environment } from '../../environments/environment';

import { SessionStatus } from '../models/parking.models';

import {
  ReportSummary,
  RevenueGroup,
  RevenuePoint,
  TrafficPoint,
  ReportSession,
  GateEvent
} from '../models/report.models';

@Injectable({
  providedIn: 'root'
})
export class ReportService {

  private readonly apiUrl =
    `${environment.apiUrl}/reports`;

  constructor(
    private http: HttpClient
  ) {}

  // ==========================
  // SUMMARY
  // ==========================

  getSummary(
    fromDate?: string,
    toDate?: string
  ): Observable<ReportSummary> {

    let params = new HttpParams();

    if (fromDate) {
      params = params.set('from', fromDate);
    }

    if (toDate) {
      params = params.set('to', toDate);
    }

    return this.http.get<ReportSummary>(
      `${this.apiUrl}/summary`,
      { params }
    );
  }

  // ==========================
  // REVENUE
  // ==========================

  getRevenue(
    days = 7,
    group: RevenueGroup = 'day'
  ): Observable<RevenuePoint[]> {

    const params = new HttpParams()
      .set('days', days)
      .set('group', group);

    return this.http.get<RevenuePoint[]>(
      `${this.apiUrl}/revenue`,
      { params }
    );
  }

  // ==========================
  // TRAFFIC
  // ==========================

  getTraffic(
    days = 1
  ): Observable<TrafficPoint[]> {

    const params = new HttpParams()
      .set('days', days);

    return this.http.get<TrafficPoint[]>(
      `${this.apiUrl}/traffic`,
      { params }
    );
  }

  // ==========================
  // SESSION REPORT
  // ==========================

  getSessions(
    limit = 50,
    status?: SessionStatus,
    cardUid?: string
  ): Observable<ReportSession[]> {

    let params = new HttpParams()
      .set('limit', limit);

    if (status) {
      params = params.set('status', status);
    }

    if (cardUid?.trim()) {
      params = params.set(
        'card_uid',
        cardUid.trim()
      );
    }

    return this.http.get<ReportSession[]>(
      `${this.apiUrl}/sessions`,
      { params }
    );
  }

  // ==========================
  // GATE EVENTS
  // ==========================

  getGateEvents(
    limit = 50,
    eventType?: string
  ): Observable<GateEvent[]> {

    let params = new HttpParams()
      .set('limit', limit);

    if (eventType) {
      params = params.set(
        'event_type',
        eventType
      );
    }

    return this.http.get<GateEvent[]>(
      `${this.apiUrl}/gate-events`,
      { params }
    );
  }
}
