import type { InsightReceivedMessage } from "./message";
import {
  getPanelPosition,
  savePanelPosition,
  type PanelPosition,
} from "./storage";

const PANEL_WIDTH = 360;
const PANEL_HEIGHT = 480;
const PANEL_MARGIN = 16;

const PANEL_HOST_ID = "gigscout-panel";

type PanelDrag = {
  startX: number;
  startY: number;
  originX: number;
  originY: number;
};

let host: HTMLDivElement | null = null;
let contentEl: HTMLPreElement | null = null;
let panelDrag: PanelDrag | undefined;
let lastPointerX = 0;
let lastPointerY = 0;
let wasPointerOverPanel = false;

function defaultPanelPosition(): PanelPosition {
  return {
    x: Math.max(
      PANEL_MARGIN,
      window.innerWidth - PANEL_WIDTH - PANEL_MARGIN,
    ),
    y: PANEL_MARGIN,
  };
}

function clampPanelPosition(position: PanelPosition): PanelPosition {
  const maxX = Math.max(PANEL_MARGIN, window.innerWidth - PANEL_WIDTH);
  const maxY = Math.max(PANEL_MARGIN, window.innerHeight - PANEL_HEIGHT);
  return {
    x: Math.min(Math.max(PANEL_MARGIN, position.x), maxX),
    y: Math.min(Math.max(PANEL_MARGIN, position.y), maxY),
  };
}

function applyPanelPosition(position: PanelPosition): void {
  const panelHost = ensurePanelHost();
  const clamped = clampPanelPosition(position);
  panelHost.style.left = `${clamped.x}px`;
  panelHost.style.top = `${clamped.y}px`;
}

function currentPanelPosition(): PanelPosition {
  const panelHost = ensurePanelHost();
  return {
    x: parseFloat(panelHost.style.left) || PANEL_MARGIN,
    y: parseFloat(panelHost.style.top) || PANEL_MARGIN,
  };
}

function isPanelShown(): boolean {
  return host?.classList.contains("gigscout-panel--visible") ?? false;
}

function isPointerOverPanelBounds(): boolean {
  if (!isPanelShown() || !host) {
    return false;
  }
  const rect = host.getBoundingClientRect();
  return (
    lastPointerX >= rect.left &&
    lastPointerX <= rect.right &&
    lastPointerY >= rect.top &&
    lastPointerY <= rect.bottom
  );
}

export function tryHidePanel(): void {
  if (!isPanelShown()) {
    return;
  }
  if (panelDrag) {
    return;
  }
  if (isPointerOverPanelBounds()) {
    return;
  }
  hidePanel();
}

function hidePanel(): void {
  if (!host) {
    return;
  }
  host.classList.remove("gigscout-panel--visible");
  panelDrag = undefined;
  wasPointerOverPanel = false;
}

function ensurePanelHost(): HTMLDivElement {
  if (host) {
    return host;
  }

  const panelHost = document.createElement("div");
  panelHost.id = PANEL_HOST_ID;

  const shadow = panelHost.attachShadow({ mode: "open" });

  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = chrome.runtime.getURL("panel.css");
  shadow.append(link);

  const handle = document.createElement("div");
  handle.className = "gigscout-panel-handle";
  handle.textContent = "GigScout";

  const content = document.createElement("pre");
  content.className = "gigscout-panel-content";
  content.textContent = "{}";

  const preventContextMenu = (event: Event) => {
    event.preventDefault();
  };

  handle.addEventListener("mousedown", (event) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    const pos = currentPanelPosition();
    panelDrag = {
      startX: event.clientX,
      startY: event.clientY,
      originX: pos.x,
      originY: pos.y,
    };
  });
  handle.addEventListener("contextmenu", preventContextMenu);
  shadow.addEventListener("contextmenu", preventContextMenu);

  shadow.append(handle, content);
  document.documentElement.append(panelHost);

  host = panelHost;
  contentEl = content;
  return panelHost;
}

export async function showPanel(): Promise<void> {
  const panelHost = ensurePanelHost();
  const stored = await getPanelPosition();
  applyPanelPosition(stored ?? defaultPanelPosition());
  panelHost.classList.add("gigscout-panel--visible");
  wasPointerOverPanel = isPointerOverPanelBounds();
}

export function updateInsight(msg: InsightReceivedMessage): void {
  console.debug(`sent to panel ${JSON.stringify(msg)}`);
  ensurePanelHost();
  if (contentEl) {
    contentEl.textContent = JSON.stringify(msg.insight, null, 2);
  }
}

export function isInsidePanel(node: Node): boolean {
  if (!host) {
    return false;
  }
  return node === host || host.contains(node);
}

/** Hit-test including shadow DOM (open shadow retargeting). */
export function isPointerEventInsidePanel(event: Event): boolean {
  if (!host) {
    return false;
  }
  return event.composedPath().includes(host);
}

export function trackPointerAndPanelVisibility(event: PointerEvent): void {
  lastPointerX = event.clientX;
  lastPointerY = event.clientY;
  const overPanel = isPointerOverPanelBounds();
  if (wasPointerOverPanel && !overPanel && !event.ctrlKey) {
    tryHidePanel();
  }
  wasPointerOverPanel = overPanel;
}

export function handlePanelDragMove(event: MouseEvent): void {
  lastPointerX = event.clientX;
  lastPointerY = event.clientY;
  if (!panelDrag) {
    return;
  }
  const next = clampPanelPosition({
    x: panelDrag.originX + (event.clientX - panelDrag.startX),
    y: panelDrag.originY + (event.clientY - panelDrag.startY),
  });
  applyPanelPosition(next);
}

export async function handlePanelDragEnd(): Promise<void> {
  if (!panelDrag) {
    return;
  }
  panelDrag = undefined;
  await savePanelPosition(currentPanelPosition());
  tryHidePanel();
}

export function handleDocumentContextMenu(event: MouseEvent): void {
  if (!isPanelShown()) {
    return;
  }
  lastPointerX = event.clientX;
  lastPointerY = event.clientY;
  if (isPointerOverPanelBounds()) {
    event.preventDefault();
  }
}
