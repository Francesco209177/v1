import { chmod, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";

/**
 * Creates a directory only the owner can enter.
 *
 * The data directory holds the Matter fabric keys and the device registry, so nobody else on the host may read it.
 * The mode is applied even when the directory already exists.
 */
export async function ensurePrivateDir(path: string): Promise<void> {
    await mkdir(path, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") {
        await chmod(path, 0o700);
    }
}

/**
 * Replaces a file's content so that a reader, or a crash in the middle, sees either the old or the new content and
 * never a partial one. The data is flushed to disk before the rename. The file is readable by the owner only.
 */
export async function writeFileAtomic(path: string, content: string): Promise<void> {
    const dir = dirname(path);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const tmp = join(dir, `.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`);
    const handle = await open(tmp, "w", 0o600);
    try {
        await handle.writeFile(content, "utf8");
        await handle.sync();
    } finally {
        await handle.close();
    }
    try {
        await rename(tmp, path);
    } catch (error) {
        await rm(tmp, { force: true });
        throw error;
    }
}

/** Reads and parses a JSON file. Returns `undefined` when the file does not exist; other failures are thrown. */
export async function readJsonFile<T>(path: string): Promise<T | undefined> {
    let text: string;
    try {
        text = await readFile(path, "utf8");
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return undefined;
        }
        throw error;
    }
    return JSON.parse(text) as T;
}
