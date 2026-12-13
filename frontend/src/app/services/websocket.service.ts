
import {
  Injectable,
  OnDestroy,
  signal
} from '@angular/core';

import {
  Observable,
  Subject,
  filter,
  map
} from 'rxjs';


import { AuthService } from './auth.service';

import {
  WebSocketChannel,
  WebSocketStatus,
  WebSocketEventMap,
  WebSocketEventType,
  WebSocketMessage,
  WebSocketOutgoingMessage
} from '../models/websocket.models';

@Injectable({
  providedIn: 'root'
})
export class WebsocketService implements OnDestroy {

  // ==========================
  // CONNECTION STATE
  // ==========================

  private socket: WebSocket | null = null;

  private channel: WebSocketChannel | null = null;

  private connectedToken: string | null = null;

  private reconnectTimer:
    ReturnType<typeof setTimeout> | null = null;

  private reconnectAttempts = 0;

  private readonly reconnectDelay = 1000;

  private readonly maxReconnectDelay = 30000;

  private manuallyClosed = true;

  private connectionVersion = 0;

  private readonly connectionStatus =
    signal<WebSocketStatus>('DISCONNECTED');

  readonly status =
    this.connectionStatus.asReadonly();

  private readonly messagesSubject =
    new Subject<WebSocketMessage>();

  readonly messages$ =
    this.messagesSubject.asObservable();

  private readonly connectedSubject =
    new Subject<void>();

  readonly connected$ =
    this.connectedSubject.asObservable();

  private readonly reconnectedSubject =
    new Subject<void>();

  readonly reconnected$ =
    this.reconnectedSubject.asObservable();

  private hasConnectedBefore = false;

  private readonly handleOnline = (): void => {
    this.triggerImmediateReconnect();
  };

  private readonly handleVisibilityChange = (): void => {
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible'
    ) {
      this.triggerImmediateReconnect();
    }
  };

  constructor(
    private authService: AuthService
  ) {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.handleOnline);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
  }

  // ==========================
  // PUBLIC CONNECTION
  // ==========================

  connectPublic(): void {

    this.connect('public');

  }

  // ==========================
  // STAFF CONNECTION
  // ==========================

  connectStaff(): void {

    this.connect('staff');

  }

  // ==========================
  // CONNECT
  // ==========================

  private connect(
    channel: WebSocketChannel
  ): void {

    const token = channel === 'staff'
      ? this.authService.getToken()
      : null;

    if (channel === 'staff' && !token) {

      this.disconnect();

      this.connectionStatus.set('UNAUTHORIZED');

      return;
    }

    const sameConnection =
      this.channel === channel &&
      this.connectedToken === token;

    const socketActive =
      this.socket?.readyState === WebSocket.OPEN ||
      this.socket?.readyState === WebSocket.CONNECTING;

    if (
      sameConnection &&
      (socketActive || this.reconnectTimer !== null)
    ) {
      return;
    }

    this.disconnect();

    this.channel = channel;

    this.connectedToken = token;

    this.manuallyClosed = false;

    this.reconnectAttempts = 0;

    this.hasConnectedBefore = false;

    this.openSocket();
  }

  // ==========================
  // BUILD URL
  // ==========================

  private buildUrl(): string | null {

    const baseUrl =
      new URL(window.location.origin);
    baseUrl.protocol = baseUrl.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsOrigin = baseUrl.origin;

    if (this.channel === 'public') {

      return `${wsOrigin}/ws/parking`;

    }

    if (this.channel === 'staff') {

      const token = this.authService.getToken();

      if (
        !token ||
        token !== this.connectedToken
      ) {
        return null;
      }

      return `${wsOrigin}/ws/staff?token=${
        encodeURIComponent(token)
      }`;
    }

    return null;
  }

  // ==========================
  // OPEN SOCKET
  // ==========================

  private openSocket(): void {

    if (this.manuallyClosed) return;

    const url = this.buildUrl();

    if (!url) {

      this.disconnect();

      this.connectionStatus.set('UNAUTHORIZED');

      return;
    }

    this.connectionStatus.set(
      this.reconnectAttempts > 0
        ? 'RECONNECTING'
        : 'CONNECTING'
    );

    const version = ++this.connectionVersion;

    let socket: WebSocket;

    try {

      socket = new WebSocket(url);

    } catch {

      this.scheduleReconnect();

      return;
    }

    this.socket = socket;

    // CONNECTED

    socket.onopen = () => {

      if (
        version !== this.connectionVersion ||
        this.socket !== socket
      ) {
        return;
      }

      const shouldResync =
        this.hasConnectedBefore ||
        this.reconnectAttempts > 0;

      this.reconnectAttempts = 0;

      this.hasConnectedBefore = true;

      this.connectionStatus.set('CONNECTED');

      this.connectedSubject.next();

      if (shouldResync) {

        this.reconnectedSubject.next();

      }
    };

    // RECEIVE MESSAGE

    socket.onmessage = event => {

      if (
        version !== this.connectionVersion ||
        this.socket !== socket
      ) {
        return;
      }

      if (typeof event.data !== 'string') {

        return;
      }

      this.handleMessage(event.data);
    };

    // ERROR

    socket.onerror = () => {

      if (
        version !== this.connectionVersion ||
        this.socket !== socket
      ) {
        return;
      }

      // onclose sẽ xử lý reconnect.
      socket.close();
    };

    // DISCONNECTED

    socket.onclose = event => {

      if (
        version !== this.connectionVersion ||
        this.socket !== socket
      ) {
        return;
      }

      this.socket = null;

      if (this.manuallyClosed) {

        this.connectionStatus.set('DISCONNECTED');

        return;
      }

      if (
        this.channel === 'staff' &&
        event.code === 1008
      ) {

        this.manuallyClosed = true;

        this.connectedToken = null;

        this.connectionStatus.set('UNAUTHORIZED');

        return;
      }

      this.scheduleReconnect();
    };
  }

  // ==========================
  // HANDLE MESSAGE
  // ==========================

  private handleMessage(raw: string): void {

    try {

      const message = JSON.parse(raw) as unknown;

      if (
        !message ||
        typeof message !== 'object'
      ) {
        return;
      }

      const candidate =
        message as Record<string, unknown>;

      if (
        typeof candidate['event'] !== 'string' ||
        !('data' in candidate)
      ) {
        return;
      }

      this.messagesSubject.next({

        event: candidate['event'],

        data: candidate['data']

      });

    } catch {

      console.warn(
        'WebSocket: Message JSON không hợp lệ.'
      );

    }
  }

  // ==========================
  // SUBSCRIBE TO EVENT
  // ==========================

  on<K extends WebSocketEventType>(
    eventType: K
  ): Observable<WebSocketEventMap[K]> {

    return this.messages$.pipe(

      filter(
        message => message.event === eventType
      ),

      map(
        message =>
          message.data as WebSocketEventMap[K]
      )

    );
  }

  // ==========================
  // SEND MESSAGE
  // ==========================

  send(
    payload: WebSocketOutgoingMessage | Record<string, unknown>
  ): boolean {
    if (payload.type === 'ISSUE_MODE' && this.channel !== 'staff') {
      return false;
    }
    if (this.socket?.readyState !== WebSocket.OPEN) {
      return false;
    }

    try {
      this.socket.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  // ==========================
  // RECONNECT
  // ==========================

  private triggerImmediateReconnect(): void {
    if (this.manuallyClosed || !this.channel) {
      return;
    }

    const socketActive =
      this.socket?.readyState === WebSocket.OPEN ||
      this.socket?.readyState === WebSocket.CONNECTING;

    if (socketActive) {
      return;
    }

    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.reconnectAttempts = 0;
    this.openSocket();
  }

  private scheduleReconnect(): void {

    if (
      this.manuallyClosed ||
      this.reconnectTimer !== null
    ) {
      return;
    }

    const exponent = Math.min(this.reconnectAttempts, 6);
    const delay = Math.min(
      this.reconnectDelay * Math.pow(2, exponent),
      this.maxReconnectDelay
    );

    this.reconnectAttempts++;

    this.connectionStatus.set('RECONNECTING');

    this.reconnectTimer = setTimeout(() => {

      this.reconnectTimer = null;

      if (!this.manuallyClosed) {

        this.openSocket();

      }

    }, delay);
  }

  // ==========================
  // MANUAL RECONNECT
  // ==========================

  reconnect(): void {

    const currentChannel = this.channel;

    if (!currentChannel) return;

    this.disconnect();

    this.connect(currentChannel);
  }

  // ==========================
  // DISCONNECT
  // ==========================

  disconnect(): void {

    this.manuallyClosed = true;

    this.connectionVersion++;

    if (this.reconnectTimer !== null) {

      clearTimeout(this.reconnectTimer);

      this.reconnectTimer = null;
    }

    if (this.socket) {

      const socket = this.socket;

      this.socket = null;

      socket.onopen = null;

      socket.onmessage = null;

      socket.onerror = null;

      socket.onclose = null;

      socket.close();
    }

    this.channel = null;

    this.connectedToken = null;

    this.reconnectAttempts = 0;

    this.hasConnectedBefore = false;

    this.connectionStatus.set('DISCONNECTED');
  }

  ngOnDestroy(): void {

    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.handleOnline);
    }

    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }

    this.disconnect();

    this.messagesSubject.complete();

    this.connectedSubject.complete();

    this.reconnectedSubject.complete();
  }
}
