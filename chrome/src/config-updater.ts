import { CONFIG_FILES } from "../generated/config-files";
import {
  getConfigBaseUrl,
  getConfigData,
  getConfigEtags,
  saveConfig,
} from "./storage";

/**
 * Downloads the schema and selector files into storage. Uses the stored ETag
 * for each file to make conditional requests; a `304 Not Modified` leaves the
 * cached version untouched. Failures are logged and never abort the pass.
 */
export async function updateConfig(): Promise<void> {
  const baseUrl = (await getConfigBaseUrl()).replace(/\/$/, "");
  const data = await getConfigData();
  const etags = await getConfigEtags();

  let changed = false;

  for (const relPath of CONFIG_FILES) {
    try {
      const headers: Record<string, string> = {};
      const currentEtag = etags[relPath];
      if (currentEtag !== undefined && data[relPath] !== undefined) {
        headers["If-None-Match"] = currentEtag;
      }

      const response = await fetch(`${baseUrl}/${relPath}`, {
        headers,
        cache: "no-store",
      });

      if (response.status === 304) {
        continue;
      }

      if (!response.ok) {
        console.error(`config: failed to fetch ${relPath}: HTTP ${response.status}`);
        continue;
      }

      data[relPath] = await response.json();
      const etag = response.headers.get("ETag");
      if (etag !== null) {
        etags[relPath] = etag;
      } else {
        delete etags[relPath];
      }

      changed = true;
      console.info(`config: updated ${relPath}`);
    } catch (error) {
      console.error(`config: error updating ${relPath}`, error);
    }
  }

  if (changed) {
    await saveConfig(data, etags);
  }
}
