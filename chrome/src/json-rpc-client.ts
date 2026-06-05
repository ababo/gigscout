export const RATE_LIMIT_ERROR_CODE = -32099;

export class JsonRpcRequestError extends Error {
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.name = "JsonRpcRequestError";
    this.code = code;
  }
}

export function isRetryableInsightRpcError(error: unknown): boolean {
  if (error instanceof JsonRpcRequestError) {
    return error.code === RATE_LIMIT_ERROR_CODE;
  }
  if (error instanceof Error) {
    return error.message === "JSON-RPC connection closed";
  }
  return false;
}

type JsonRpcResponse = {
  jsonrpc: "2.0";
  id: number;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
};

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
};

type ConnectWaiter = {
  resolve: () => void;
  reject: (error: Error) => void;
};

export class JsonRpcClient {
  private ws: WebSocket | null = null;
  private readonly url: string;
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly connectWaiters: ConnectWaiter[] = [];
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private reconnectDelayMs = 1000;
  private readonly maxReconnectDelayMs = 30_000;
  private shouldReconnect = true;
  private connecting = false;

  constructor(url: string) {
    this.url = url;
  }

  start(): void {
    this.shouldReconnect = true;
    this.connect();
  }

  stop(): void {
    this.shouldReconnect = false;
    if (this.reconnectTimer !== undefined) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
    this.ws?.close();
    this.ws = null;
    this.rejectConnectWaiters(new Error("JSON-RPC client stopped"));
  }

  async request<T>(method: string, params: Record<string, unknown>): Promise<T> {
    await this.waitUntilConnected();

    return new Promise((resolve, reject) => {
      const ws = this.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        reject(new Error("JSON-RPC client is not connected"));
        return;
      }

      const id = this.nextId++;
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
      });
      ws.send(JSON.stringify({ jsonrpc: "2.0", method, params, id }));
    });
  }

  private waitUntilConnected(): Promise<void> {
    if (this.ws?.readyState === WebSocket.OPEN) {
      return Promise.resolve();
    }

    if (!this.shouldReconnect) {
      return Promise.reject(new Error("JSON-RPC client is not connected"));
    }

    if (!this.connecting && (!this.ws || this.ws.readyState === WebSocket.CLOSED)) {
      this.connect();
    }

    return new Promise((resolve, reject) => {
      this.connectWaiters.push({ resolve, reject });
    });
  }

  private connect(): void {
    if (
      this.connecting ||
      (this.ws &&
        (this.ws.readyState === WebSocket.OPEN ||
          this.ws.readyState === WebSocket.CONNECTING))
    ) {
      return;
    }

    this.connecting = true;
    const ws = new WebSocket(this.url);
    this.ws = ws;

    ws.onopen = () => {
      this.connecting = false;
      this.reconnectDelayMs = 1000;
      console.info(`connected to JSON-RPC backend at ${this.url}`);
      this.resolveConnectWaiters();
    };

    ws.onclose = () => {
      this.connecting = false;
      console.info(`disconnected from JSON-RPC backend at ${this.url}`);
      this.rejectAllPending(new Error("JSON-RPC connection closed"));
      this.rejectConnectWaiters(new Error("JSON-RPC connection closed"));
      this.ws = null;
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      this.connecting = false;
    };

    ws.onmessage = (event) => {
      this.handleMessage(String(event.data));
    };
  }

  private resolveConnectWaiters(): void {
    for (const waiter of this.connectWaiters.splice(0)) {
      waiter.resolve();
    }
  }

  private rejectConnectWaiters(error: Error): void {
    for (const waiter of this.connectWaiters.splice(0)) {
      waiter.reject(error);
    }
  }

  private scheduleReconnect(): void {
    if (!this.shouldReconnect || this.reconnectTimer !== undefined) {
      return;
    }

    const delayMs = this.reconnectDelayMs;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      this.connect();
    }, delayMs);
    this.reconnectDelayMs = Math.min(
      this.reconnectDelayMs * 2,
      this.maxReconnectDelayMs,
    );
  }

  private rejectAllPending(error: Error): void {
    for (const pending of this.pending.values()) {
      pending.reject(error);
    }
    this.pending.clear();
  }

  private handleMessage(raw: string): void {
    let response: JsonRpcResponse;
    try {
      response = JSON.parse(raw) as JsonRpcResponse;
    } catch {
      console.error("invalid JSON-RPC response", raw);
      return;
    }

    const pending = this.pending.get(response.id);
    if (!pending) {
      return;
    }

    this.pending.delete(response.id);

    if (response.error) {
      const detail =
        typeof response.error.data === "string"
          ? response.error.data
          : undefined;
      const message = detail
        ? `${response.error.message}: ${detail}`
        : response.error.message;
      pending.reject(new JsonRpcRequestError(response.error.code, message));
      return;
    }

    pending.resolve(response.result);
  }
}
