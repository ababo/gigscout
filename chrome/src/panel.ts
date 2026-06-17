import type { Insight, InsightReceivedMessage } from "./message";
import panelDefinitionJson from "./panel.json";
import {
  getPanelPosition,
  savePanelPosition,
  type PanelPosition,
} from "./storage";

const PANEL_WIDTH = 300;
const PANEL_MARGIN = 16;

const PANEL_HOST_ID = "gigscout-panel";

const relativeTimeFormat = new Intl.RelativeTimeFormat(undefined, {
  numeric: "auto",
});

type ColorBand = {
  max?: number;
  color: string;
};

type TextFieldDef = {
  type: "text";
  value: string;
  hint: string;
};

type ProgressFieldDef = {
  type: "progress";
  label: string;
  value: string;
  hint: string;
  colors: ColorBand[];
};

type DistributionFieldDef = {
  type: "distribution";
  label: string;
  min: string;
  avg: string;
  max: string;
  hint: string;
};

type FieldDef = TextFieldDef | ProgressFieldDef | DistributionFieldDef;

type SectionDef = {
  caption: string;
  fields: FieldDef[];
};

type PanelDefinition = {
  loadingHint: string;
  emptyHint: string;
  sections: SectionDef[];
};

const panelDefinition = panelDefinitionJson as PanelDefinition;

type PanelDrag = {
  startX: number;
  startY: number;
  originX: number;
  originY: number;
};

let host: HTMLDivElement | null = null;
let contentEl: HTMLDivElement | null = null;
let panelDrag: PanelDrag | undefined;
let lastPointerX = 0;
let lastPointerY = 0;
let wasPointerOverPanel = false;

function isPresent(value: unknown): boolean {
  if (value === null || value === undefined) {
    return false;
  }
  if (typeof value === "string" && value.trim() === "") {
    return false;
  }
  if (typeof value === "number" && Number.isNaN(value)) {
    return false;
  }
  return true;
}

function resolvePath(path: string, insight: Insight): unknown {
  const parts = path.trim().split(".");
  let current: unknown = insight;
  for (const part of parts) {
    if (current === null || typeof current !== "object") {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function resolveExpression(expression: string, insight: Insight): unknown {
  const trimmed = expression.trim();
  const timeAgoMatch = /^timeAgo\((.+)\)$/.exec(trimmed);
  if (timeAgoMatch?.[1]) {
    const observedAt = resolvePath(timeAgoMatch[1], insight);
    if (typeof observedAt !== "string") {
      return undefined;
    }
    return formatTimeAgo(observedAt);
  }
  return resolvePath(trimmed, insight);
}

function interpolateTemplate(
  template: string,
  insight: Insight,
): string | null {
  let missing = false;
  const result = template.replace(
    /\$\$\{([^}]+)\}|\$\{([^}]+)\}|\$\$/g,
    (
      match,
      dollarExpression: string | undefined,
      expression: string | undefined,
    ) => {
      if (match === "$$") {
        return "$";
      }
      const resolvedExpression = dollarExpression ?? expression;
      if (resolvedExpression === undefined) {
        missing = true;
        return "";
      }
      const resolved = resolveExpression(resolvedExpression, insight);
      if (!isPresent(resolved)) {
        missing = true;
        return "";
      }
      const text = String(resolved);
      return dollarExpression !== undefined ? `$${text}` : text;
    },
  );
  if (missing) {
    return null;
  }
  return result;
}

function resolveNumericTemplate(
  template: string,
  insight: Insight,
): number | null {
  const match = /^\$\{([^}]+)\}$/.exec(template.trim());
  if (!match?.[1]) {
    return null;
  }
  const resolved = resolveExpression(match[1], insight);
  if (typeof resolved === "number") {
    return Number.isFinite(resolved) ? resolved : null;
  }
  if (typeof resolved === "string") {
    const parsed = Number.parseFloat(resolved);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function formatTimeAgo(isoTimestamp: string): string {
  const observedMs = Date.parse(isoTimestamp);
  if (Number.isNaN(observedMs)) {
    return "";
  }
  const seconds = Math.round((observedMs - Date.now()) / 1000);
  const absSeconds = Math.abs(seconds);
  if (absSeconds < 60) {
    return relativeTimeFormat.format(seconds, "second");
  }
  const minutes = Math.round(seconds / 60);
  if (Math.abs(minutes) < 60) {
    return relativeTimeFormat.format(minutes, "minute");
  }
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) {
    return relativeTimeFormat.format(hours, "hour");
  }
  const days = Math.round(hours / 24);
  if (Math.abs(days) < 30) {
    return relativeTimeFormat.format(days, "day");
  }
  const months = Math.round(days / 30);
  if (Math.abs(months) < 12) {
    return relativeTimeFormat.format(months, "month");
  }
  const years = Math.round(months / 12);
  return relativeTimeFormat.format(years, "year");
}

function pickColor(value: number, colors: ColorBand[]): string {
  for (const band of colors) {
    if (band.max === undefined) {
      return band.color;
    }
    if (value <= band.max) {
      return band.color;
    }
  }
  const last = colors[colors.length - 1];
  return last?.color ?? "green";
}

function appendHint(parent: HTMLElement, hint: string): void {
  const hintEl = document.createElement("div");
  hintEl.className = "field-hint";
  hintEl.textContent = hint;
  parent.append(hintEl);
}

function renderTextField(
  field: TextFieldDef,
  insight: Insight,
): HTMLElement | null {
  const value = interpolateTemplate(field.value, insight);
  if (value === null) {
    return null;
  }

  const wrapper = document.createElement("div");
  wrapper.className = "panel-field field-text";

  const valueEl = document.createElement("div");
  valueEl.className = "field-text-value";
  valueEl.textContent = value;
  wrapper.append(valueEl);
  appendHint(wrapper, field.hint);
  return wrapper;
}

function renderProgressField(
  field: ProgressFieldDef,
  insight: Insight,
): HTMLElement | null {
  const value = resolveNumericTemplate(field.value, insight);
  if (value === null) {
    return null;
  }

  const clamped = Math.min(1, Math.max(0, value));
  const percent = Math.round(clamped * 100);
  const color = pickColor(clamped, field.colors);

  const wrapper = document.createElement("div");
  wrapper.className = "panel-field field-progress";

  const labelRow = document.createElement("div");
  labelRow.className = "field-label-row";

  const labelEl = document.createElement("div");
  labelEl.className = "field-label";
  labelEl.textContent = field.label;

  const percentEl = document.createElement("div");
  percentEl.className = "field-percent";
  percentEl.textContent = `${percent}%`;

  labelRow.append(labelEl, percentEl);

  const track = document.createElement("div");
  track.className = "progress-track";

  const fill = document.createElement("div");
  fill.className = "progress-fill";
  fill.dataset.color = color;
  fill.style.width = `${percent}%`;

  track.append(fill);
  wrapper.append(labelRow, track);
  appendHint(wrapper, field.hint);
  return wrapper;
}

function renderDistributionField(
  field: DistributionFieldDef,
  insight: Insight,
): HTMLElement | null {
  const bids = insight.job?.bids;
  if (
    bids === undefined ||
    !Number.isFinite(bids.min) ||
    !Number.isFinite(bids.avg) ||
    !Number.isFinite(bids.max)
  ) {
    return null;
  }

  const minLabel = interpolateTemplate(field.min, insight);
  const avgLabel = interpolateTemplate(field.avg, insight);
  const maxLabel = interpolateTemplate(field.max, insight);
  const hint = interpolateTemplate(field.hint, insight);
  if (minLabel === null || avgLabel === null || maxLabel === null || hint === null) {
    return null;
  }

  const span = bids.max - bids.min;
  const markerPercent =
    span > 0 ? Math.min(100, Math.max(0, ((bids.avg - bids.min) / span) * 100)) : 50;

  const wrapper = document.createElement("div");
  wrapper.className = "panel-field field-distribution";

  const labelEl = document.createElement("div");
  labelEl.className = "field-label";
  labelEl.textContent = field.label;
  wrapper.append(labelEl);

  const trackWrap = document.createElement("div");
  trackWrap.className = "distribution-track-wrap";

  const track = document.createElement("div");
  track.className = "distribution-track";

  const marker = document.createElement("div");
  marker.className = "distribution-marker";
  marker.style.left = `${markerPercent}%`;

  trackWrap.append(track, marker);

  const labels = document.createElement("div");
  labels.className = "distribution-labels";

  const minEl = document.createElement("span");
  minEl.className = "distribution-min";
  minEl.textContent = minLabel;

  const avgEl = document.createElement("span");
  avgEl.className = "distribution-avg";
  avgEl.textContent = avgLabel;

  const maxEl = document.createElement("span");
  maxEl.className = "distribution-max";
  maxEl.textContent = maxLabel;

  labels.append(minEl, avgEl, maxEl);
  wrapper.append(trackWrap, labels);
  appendHint(wrapper, hint);
  return wrapper;
}

function renderField(field: FieldDef, insight: Insight): HTMLElement | null {
  switch (field.type) {
    case "text":
      return renderTextField(field, insight);
    case "progress":
      return renderProgressField(field, insight);
    case "distribution":
      return renderDistributionField(field, insight);
    default:
      return null;
  }
}

function renderPanelHint(container: HTMLElement, text: string): void {
  container.replaceChildren();
  const hint = document.createElement("p");
  hint.className = "panel-empty";
  hint.textContent = text;
  container.append(hint);
}

function renderPanelContent(container: HTMLElement, insight: Insight): void {
  container.replaceChildren();

  for (const section of panelDefinition.sections) {
    const renderedFields = section.fields
      .map((field) => renderField(field, insight))
      .filter((field): field is HTMLElement => field !== null);

    if (renderedFields.length === 0) {
      continue;
    }

    const fieldset = document.createElement("fieldset");
    fieldset.className = "panel-section";

    const legend = document.createElement("legend");
    legend.textContent = section.caption;
    fieldset.append(legend, ...renderedFields);
    container.append(fieldset);
  }

  if (container.childElementCount === 0) {
    const empty = document.createElement("p");
    empty.className = "panel-empty";
    empty.textContent = panelDefinition.emptyHint;
    container.append(empty);
  }
}

function defaultPanelPosition(): PanelPosition {
  return {
    x: Math.max(
      PANEL_MARGIN,
      window.innerWidth - PANEL_WIDTH - PANEL_MARGIN,
    ),
    y: PANEL_MARGIN,
  };
}

function panelHeight(): number {
  return host?.getBoundingClientRect().height ?? 0;
}

function clampPanelPosition(position: PanelPosition): PanelPosition {
  const maxX = Math.max(PANEL_MARGIN, window.innerWidth - PANEL_WIDTH);
  const height = panelHeight();
  const maxY = Math.max(
    PANEL_MARGIN,
    window.innerHeight - (height > 0 ? height : window.innerHeight),
  );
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

export function isPanelShown(): boolean {
  return host?.classList.contains("gigscout-panel--visible") ?? false;
}

function isPointerOverPanelBounds(): boolean {
  return isPointerOverPanelAt(lastPointerX, lastPointerY);
}

export function isPointerOverPanelAt(
  clientX: number,
  clientY: number,
): boolean {
  if (!isPanelShown() || !host) {
    return false;
  }
  const rect = host.getBoundingClientRect();
  return (
    clientX >= rect.left &&
    clientX <= rect.right &&
    clientY >= rect.top &&
    clientY <= rect.bottom
  );
}

export function getLastPointer(): { x: number; y: number } {
  return { x: lastPointerX, y: lastPointerY };
}

/** Topmost page element under (x, y), skipping the GigScout panel host. */
export function hitTestPageTarget(
  clientX: number,
  clientY: number,
): Element | null {
  for (const element of document.elementsFromPoint(clientX, clientY)) {
    if (!isInsidePanel(element)) {
      return element;
    }
  }
  return null;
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

  // Guard against re-injection: if a panel from a previous script instance is
  // already in the DOM, reclaim it rather than creating a duplicate.
  const existing = document.getElementById(PANEL_HOST_ID);
  if (existing instanceof HTMLDivElement) {
    host = existing;
    contentEl =
      existing.shadowRoot?.querySelector<HTMLDivElement>(
        ".gigscout-panel-content",
      ) ?? null;
    return existing;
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

  const content = document.createElement("div");
  content.className = "gigscout-panel-content";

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

export function showPanelLoading(): void {
  ensurePanelHost();
  if (contentEl) {
    renderPanelHint(contentEl, panelDefinition.loadingHint);
    if (isPanelShown()) {
      applyPanelPosition(currentPanelPosition());
    }
  }
}

export function updateInsight(msg: InsightReceivedMessage): void {
  console.debug(`sent to panel ${JSON.stringify(msg)}`);
  ensurePanelHost();
  if (contentEl) {
    renderPanelContent(contentEl, msg.insight);
    if (isPanelShown()) {
      applyPanelPosition(currentPanelPosition());
    }
  }
}

export function isInsidePanel(node: Node): boolean {
  if (!host) {
    return false;
  }
  return node === host || host.contains(node);
}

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
