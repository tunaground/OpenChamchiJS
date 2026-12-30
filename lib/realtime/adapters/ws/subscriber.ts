"use client";

import type { RealtimeSubscriber } from "../../ports/realtime";

interface PendingPresenceGet {
  resolve: (count: number) => void;
  reject: (error: Error) => void;
}

const RECONNECT_MIN_DELAY = 3000;
const RECONNECT_MAX_DELAY = 30000;

export class WsSubscriber implements RealtimeSubscriber {
  private ws: WebSocket | null = null;
  private connectionListeners: Set<(connected: boolean) => void> = new Set();
  private subscriptions: Map<string, Map<string, (data: unknown) => void>> = new Map();
  private presenceCallbacks: Map<string, (count: number) => void> = new Map();
  private pendingPresenceGets: Map<string, PendingPresenceGet[]> = new Map();
  private subscribedChannels: Set<string> = new Set();
  private presenceChannels: Set<string> = new Set();
  private wsUrl: string;
  private tokenUrl: string;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelay = RECONNECT_MIN_DELAY;
  private connecting: Promise<void> | null = null;
  private _connected = false;
  private shouldReconnect = false;

  constructor(wsUrl: string, tokenUrl: string = "/api/realtime/token") {
    this.wsUrl = wsUrl;
    this.tokenUrl = tokenUrl;
  }

  /**
   * Open the connection. Callers share one attempt: the subscriber is a
   * singleton used by several hooks that all connect when the page mounts.
   * A failed attempt rejects, and is retried in the background until
   * disconnect() is called.
   */
  connect(): Promise<void> {
    this.shouldReconnect = true;
    if (this._connected) return Promise.resolve();
    if (!this.connecting) {
      this.connecting = this.open().finally(() => {
        this.connecting = null;
      });
    }
    return this.connecting;
  }

  private async open(): Promise<void> {
    let token: string;
    try {
      const res = await fetch(this.tokenUrl);
      if (!res.ok) {
        throw new Error(`Failed to get WS token: ${res.status}`);
      }
      ({ token } = await res.json());
    } catch (err) {
      // No socket was opened, so no close event will follow to retry from
      this.scheduleReconnect();
      throw err;
    }

    if (!this.shouldReconnect) {
      throw new Error("Disconnected while connecting");
    }

    return new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(`${this.wsUrl}?token=${token}`);
      this.ws = ws;

      ws.onopen = () => {
        if (this.ws !== ws) return;
        this._connected = true;
        this.reconnectDelay = RECONNECT_MIN_DELAY;
        // Restore subscriptions before telling listeners, so what they fetch
        // next overlaps with what the channel delivers from here on
        this.replayState();
        this.notifyConnection(true);
        resolve();
      };

      ws.onclose = () => {
        // A no-op if the socket had opened
        reject(new Error("WebSocket connection failed"));
        if (this.ws !== ws) return; // closed by disconnect()
        const wasConnected = this._connected;
        this._connected = false;
        this.ws = null;
        if (wasConnected) this.notifyConnection(false);
        this.scheduleReconnect();
      };

      ws.onmessage = (event) => {
        this.handleMessage(event.data);
      };
    });
  }

  disconnect(): void {
    this.shouldReconnect = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectDelay = RECONNECT_MIN_DELAY;
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    const wasConnected = this._connected;
    this._connected = false;
    this.subscriptions.clear();
    this.presenceCallbacks.clear();
    this.subscribedChannels.clear();
    this.presenceChannels.clear();
    if (wasConnected) this.notifyConnection(false);
  }

  subscribe(channel: string, event: string, callback: (data: unknown) => void): void {
    if (!this.subscriptions.has(channel)) {
      this.subscriptions.set(channel, new Map());
    }
    this.subscriptions.get(channel)!.set(event, callback);
    this.subscribedChannels.add(channel);
    this.send({ type: "subscribe", channel });
  }

  unsubscribe(channel: string): void {
    this.subscriptions.delete(channel);
    this.subscribedChannels.delete(channel);
    this.send({ type: "unsubscribe", channel });
  }

  onConnectionChange(callback: (connected: boolean) => void): () => void {
    this.connectionListeners.add(callback);
    return () => {
      this.connectionListeners.delete(callback);
    };
  }

  isConnected(): boolean {
    return this._connected;
  }

  async enterPresence(channel: string): Promise<void> {
    this.presenceChannels.add(channel);
    this.send({ type: "presence:enter", channel });
  }

  async leavePresence(channel: string): Promise<void> {
    this.presenceChannels.delete(channel);
    this.send({ type: "presence:leave", channel });
  }

  async getPresenceCount(channel: string): Promise<number> {
    return new Promise((resolve, reject) => {
      if (!this.pendingPresenceGets.has(channel)) {
        this.pendingPresenceGets.set(channel, []);
      }
      this.pendingPresenceGets.get(channel)!.push({ resolve, reject });
      this.send({ type: "presence:get", channel });

      // Timeout after 5 seconds
      setTimeout(() => {
        const pending = this.pendingPresenceGets.get(channel);
        if (pending) {
          const idx = pending.findIndex((p) => p.resolve === resolve);
          if (idx !== -1) {
            pending.splice(idx, 1);
            reject(new Error("Presence get timeout"));
          }
        }
      }, 5000);
    });
  }

  onPresenceChange(channel: string, callback: (count: number) => void): void {
    this.presenceCallbacks.set(channel, callback);
  }

  offPresenceChange(channel: string): void {
    this.presenceCallbacks.delete(channel);
  }

  private send(msg: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private handleMessage(raw: string): void {
    let msg: {
      type: string;
      channel?: string;
      event?: string;
      data?: unknown;
      count?: number;
    };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    switch (msg.type) {
      case "message": {
        const channelSubs = this.subscriptions.get(msg.channel!);
        if (channelSubs && msg.event) {
          const callback = channelSubs.get(msg.event);
          callback?.(msg.data);
        }
        break;
      }

      case "presence:update": {
        const cb = this.presenceCallbacks.get(msg.channel!);
        cb?.(msg.count ?? 0);
        break;
      }

      case "presence:members": {
        const pending = this.pendingPresenceGets.get(msg.channel!);
        if (pending && pending.length > 0) {
          const { resolve } = pending.shift()!;
          resolve(msg.count ?? 0);
          if (pending.length === 0) {
            this.pendingPresenceGets.delete(msg.channel!);
          }
        }
        break;
      }
    }
  }

  /**
   * Replay subscriptions and presence after reconnect
   */
  private replayState(): void {
    for (const channel of this.subscribedChannels) {
      this.send({ type: "subscribe", channel });
    }
    for (const channel of this.presenceChannels) {
      this.send({ type: "presence:enter", channel });
    }
  }

  private notifyConnection(connected: boolean): void {
    for (const listener of [...this.connectionListeners]) {
      listener(connected);
    }
  }

  /**
   * Retry in the background, backing off from 3s to 30s. Every failure comes
   * back here (token request or socket), so retrying only stops on disconnect().
   */
  private scheduleReconnect(): void {
    if (!this.shouldReconnect) return;
    if (this.reconnectTimer) return;

    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(delay * 2, RECONNECT_MAX_DELAY);

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.shouldReconnect) return;
      this.connect().catch(() => {
        // open() has already scheduled the next attempt
      });
    }, delay);
  }
}
