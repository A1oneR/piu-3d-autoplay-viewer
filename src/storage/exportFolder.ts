import { readExportDirectory, saveExportDirectory } from './viewerStorage';

type Folder = FileSystemDirectoryHandle & {
  values(): AsyncIterableIterator<FileSystemHandle>;
  requestPermission?(options: {mode: 'readwrite'}): Promise<PermissionState>;
};
type Picker = (options: { mode: 'read' | 'readwrite'; id: string }) => Promise<Folder>;
const picker = (window as Window & { showDirectoryPicker?: Picker }).showDirectoryPicker;
export const canPickFolder = !!picker;
export function pickFolder(mode: 'read' | 'readwrite') {
  return picker!.call(window, { mode, id: 'piu-simfiles' });
}

export async function folderFiles(folder: Folder) {
  const scores: FileSystemFileHandle[] = [], music: FileSystemFileHandle[] = [];
  for await (const item of folder.values()) {
    if (item.kind !== 'file') continue;
    if (/\.(sm|ssc)$/i.test(item.name)) scores.push(item as FileSystemFileHandle);
    if (/\.(wav|mp3|ogg)$/i.test(item.name)) music.push(item as FileSystemFileHandle);
  }
  scores.sort((a, b) => Number(/\.LR(?:-\d+)?\./i.test(a.name)) - Number(/\.LR(?:-\d+)?\./i.test(b.name))
    || a.name.localeCompare(b.name));
  return { scores, music };
}

export class ExportLocation {
  private directory?: Folder;
  readonly ready: Promise<void>;
  constructor(private readonly key: string, folder?: FileSystemDirectoryHandle) {
    this.directory = folder as Folder | undefined;
    this.ready = folder ? saveExportDirectory(key, folder)
      : readExportDirectory(key).then(saved => { this.directory ??= saved as Folder | undefined; });
  }
  get name() { return this.directory?.name; }
  async choose(change = false): Promise<FileSystemDirectoryHandle | undefined> {
    if (!picker) return;
    let folder = !change && this.directory;
    if (folder && await folder.requestPermission?.({ mode: 'readwrite' }) === 'denied') {
      throw new Error('目录未授权，请用「另选目录」重新选择。');
    }
    if (!folder) folder = await pickFolder('readwrite');
    this.directory = folder;
    void saveExportDirectory(this.key, folder);
    return folder;
  }
}

export function downloadFile(data: Blob, name: string) {
  const url = URL.createObjectURL(data);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export async function saveBatch(directory: FileSystemDirectoryHandle | undefined, filename: string,
  files: { suffix: string; text: string }[]): Promise<string> {
  const base = filename.replace(/\.(?:sm|ssc)$/i, '').replace(/\.LR(?:-\d+)?$/i, '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 80) || 'chart';
  const prefix = base + '.LR';
  if (!directory) {
    const { zipSync, strToU8 } = await import('three/examples/jsm/libs/fflate.module.js');
    const zipped = zipSync(Object.fromEntries(files.map(f => [prefix + f.suffix, strToU8(f.text)])));
    downloadFile(new Blob([new Uint8Array(zipped)], { type: 'application/zip' }), prefix + '.zip');
    return prefix + '.zip';
  }
  const exists = async (name: string) => {
    try { await directory.getFileHandle(name); return true; }
    catch (err) {
      if (err instanceof DOMException && err.name === 'NotFoundError') return false;
      throw err;
    }
  };
  // Pick one unused suffix for the entire set, including partial earlier exports.
  let stem = prefix;
  for (let i = 2; ; i++) {
    if (!(await Promise.all(files.map(f => exists(stem + f.suffix)))).some(Boolean)) break;
    stem = prefix + '-' + i;
  }
  let written = 0;
  for (const file of files) {
    const name = stem + file.suffix;
    try {
      const handle = await directory.getFileHandle(name, { create: true });
      const stream = await handle.createWritable();
      try {
        await stream.write(file.text);
        await stream.close();
      } catch (err) {
        await stream.abort().catch(() => {});
        throw err;
      }
      written++;
    } catch (err) {
      throw new Error(name + ' · ' + written + '/' + files.length + ' · ' + String(err));
    }
  }
  return directory.name + '/' + stem + files[0].suffix;
}
