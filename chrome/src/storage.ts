export const BACKEND_URL_STORAGE_KEY = "backendUrl";
export const DEFAULT_BACKEND_URL = "ws://127.0.0.1:3000";

export async function getBackendUrl(): Promise<string> {
  const result = await chrome.storage.local.get(BACKEND_URL_STORAGE_KEY);
  const url = result[BACKEND_URL_STORAGE_KEY];

  return typeof url === "string" && url.length > 0 ? url : DEFAULT_BACKEND_URL;
}
