// .harness.json files via the File System Access API where available (Chromium),
// with download / <input type=file> fallbacks elsewhere.

type FileHandle = {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>;
};
type PickerType = { description: string; accept: Record<string, string[]> };
type FsWindow = Window & {
  showOpenFilePicker?: (o: { types: PickerType[]; multiple?: boolean }) => Promise<FileHandle[]>;
  showSaveFilePicker?: (o: { suggestedName: string; types: PickerType[] }) => Promise<FileHandle>;
};

const types: PickerType[] = [{ description: "Harness project", accept: { "application/json": [".json"] } }];
const fs = () => window as FsWindow;
export const supportsFileHandles = () => typeof fs().showSaveFilePicker === "function";

let current: FileHandle | null = null;
export const currentFileName = () => current?.name ?? null;
export const forgetFile = () => {
  current = null;
};

export function download(name: string, content: string, mime: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type: mime }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

/** Ask for a JSON file. Resolves null when the user cancels. */
export async function openFile(): Promise<{ text: string; name: string; size: number } | null> {
  const w = fs();
  if (w.showOpenFilePicker) {
    try {
      const [handle] = await w.showOpenFilePicker({ types });
      if (!handle) return null;
      const file = await handle.getFile();
      current = handle;
      return { text: await file.text(), name: file.name, size: file.size };
    } catch (e) {
      if (isAbort(e)) return null;
      throw e;
    }
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.onchange = async () => {
      const file = input.files?.[0];
      resolve(file ? { text: await file.text(), name: file.name, size: file.size } : null);
    };
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
}

/** Save to the opened file, or ask where to save. Falls back to a download. Returns the file name. */
export async function saveFile(content: string, suggestedName: string, saveAs = false): Promise<string | null> {
  const w = fs();
  if (!w.showSaveFilePicker) {
    download(suggestedName, content, "application/json");
    return suggestedName;
  }
  try {
    if (!current || saveAs) current = await w.showSaveFilePicker({ suggestedName, types });
    const writable = await current.createWritable();
    await writable.write(content);
    await writable.close();
    return current.name;
  } catch (e) {
    if (isAbort(e)) return null;
    throw e;
  }
}
