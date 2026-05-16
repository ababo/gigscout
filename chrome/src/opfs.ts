export async function getFile(path: string): Promise<File | null> {
  try {
    const { directory, name } = await resolveParentDirectory(path, false);
    const fileHandle = await directory.getFileHandle(name);

    return fileHandle.getFile();
  } catch (error) {
    if (isNotFoundError(error)) {
      return null;
    }

    throw error;
  }
}

export async function downloadFile(
  url: string,
  path: string,
  onProgress?: (downloadedBytes: number, totalBytes?: number) => void,
): Promise<void> {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Failed to download ${url}: ${response.status}`);
  }

  if (!response.body) {
    throw new Error(`Download response for ${url} has no body`);
  }

  const totalBytes = parseContentLength(response.headers.get("content-length"));
  const tempPath = `${path}.download`;

  try {
    await writeStreamToFile(response.body, tempPath, totalBytes, onProgress);
    const tempFile = await getFile(tempPath);

    if (!tempFile) {
      throw new Error(`Temporary OPFS download file ${tempPath} was not found`);
    }

    await writeStreamToFile(tempFile.stream(), path);
  } finally {
    await removeFileIfExists(tempPath);
  }
}

export async function createDirectory(path: string): Promise<void> {
  const parts = path.split("/").filter(Boolean);
  let directory = await navigator.storage.getDirectory();

  for (const part of parts) {
    directory = await directory.getDirectoryHandle(part, { create: true });
  }
}

async function writeStreamToFile(
  stream: ReadableStream<Uint8Array>,
  path: string,
  totalBytes?: number,
  onProgress?: (downloadedBytes: number, totalBytes?: number) => void,
): Promise<void> {
  const { directory, name } = await resolveParentDirectory(path, true);
  const fileHandle = await directory.getFileHandle(name, { create: true });
  const writable = await fileHandle.createWritable({ keepExistingData: false });
  const reader = stream.getReader();
  let downloadedBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      await writable.write(value as unknown as FileSystemWriteChunkType);
      downloadedBytes += value.byteLength;
      onProgress?.(downloadedBytes, totalBytes);
    }
  } finally {
    reader.releaseLock();
    await writable.close();
  }
}

async function removeFileIfExists(path: string): Promise<void> {
  try {
    const { directory, name } = await resolveParentDirectory(path, false);
    await directory.removeEntry(name);
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw error;
    }
  }
}

async function resolveParentDirectory(
  path: string,
  create: boolean,
): Promise<{ directory: FileSystemDirectoryHandle; name: string }> {
  const parts = path.split("/").filter(Boolean);
  const name = parts.pop();

  if (!name) {
    throw new Error("OPFS path must include a file name");
  }

  let directory = await navigator.storage.getDirectory();

  for (const part of parts) {
    directory = await directory.getDirectoryHandle(part, { create });
  }

  return { directory, name };
}

function parseContentLength(value: string | null): number | undefined {
  if (!value) {
    return undefined;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : undefined;
}

function isNotFoundError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "NotFoundError";
}
