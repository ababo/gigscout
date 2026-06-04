export const BACKEND_URL_STORAGE_KEY = "backendUrl";
export const DEFAULT_BACKEND_URL = __DEFAULT_BACKEND_URL__;

export const CONFIG_BASE_URL_STORAGE_KEY = "configBaseUrl";
export const DEFAULT_CONFIG_BASE_URL = __DEFAULT_CONFIG_BASE_URL__;

export const CONFIG_DATA_STORAGE_KEY = "configData";
export const CONFIG_ETAGS_STORAGE_KEY = "configEtags";

export const PANEL_POSITION_STORAGE_KEY = "panelPosition";

export type PanelPosition = {
  x: number;
  y: number;
};

export async function getBackendUrl(): Promise<string> {
  const result = await chrome.storage.local.get(BACKEND_URL_STORAGE_KEY);
  const url = result[BACKEND_URL_STORAGE_KEY];

  return typeof url === "string" && url.length > 0 ? url : DEFAULT_BACKEND_URL;
}

export async function getConfigBaseUrl(): Promise<string> {
  const result = await chrome.storage.local.get(CONFIG_BASE_URL_STORAGE_KEY);
  const url = result[CONFIG_BASE_URL_STORAGE_KEY];

  return typeof url === "string" && url.length > 0
    ? url
    : DEFAULT_CONFIG_BASE_URL;
}

/** Parsed contents of each downloaded config file, keyed by its relative path. */
export type ConfigData = Record<string, unknown>;

/** ETag of each downloaded config file, keyed by its relative path. */
export type ConfigEtags = Record<string, string>;

export async function getConfigData(): Promise<ConfigData> {
  const result = await chrome.storage.local.get(CONFIG_DATA_STORAGE_KEY);
  const data = result[CONFIG_DATA_STORAGE_KEY];

  return isRecord(data) ? data : {};
}

export async function getConfigEtags(): Promise<ConfigEtags> {
  const result = await chrome.storage.local.get(CONFIG_ETAGS_STORAGE_KEY);
  const etags = result[CONFIG_ETAGS_STORAGE_KEY];

  if (!isRecord(etags)) {
    return {};
  }

  const cleaned: ConfigEtags = {};
  for (const [key, value] of Object.entries(etags)) {
    if (typeof value === "string") {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

export async function saveConfig(
  data: ConfigData,
  etags: ConfigEtags,
): Promise<void> {
  await chrome.storage.local.set({
    [CONFIG_DATA_STORAGE_KEY]: data,
    [CONFIG_ETAGS_STORAGE_KEY]: etags,
  });
}

export async function getPanelPosition(): Promise<PanelPosition | null> {
  const result = await chrome.storage.local.get(PANEL_POSITION_STORAGE_KEY);
  const pos = result[PANEL_POSITION_STORAGE_KEY];
  if (
    typeof pos !== "object" ||
    pos === null ||
    typeof (pos as PanelPosition).x !== "number" ||
    typeof (pos as PanelPosition).y !== "number"
  ) {
    return null;
  }
  return pos as PanelPosition;
}

export async function savePanelPosition(position: PanelPosition): Promise<void> {
  await chrome.storage.local.set({
    [PANEL_POSITION_STORAGE_KEY]: position,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
