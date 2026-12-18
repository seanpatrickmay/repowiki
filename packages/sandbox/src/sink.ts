import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/**
 * Where captured images go. The server's `ObjectStore` satisfies this structurally, so the hosted
 * worker can hand it the R2 store; the CLI uses `fsSink` and writes under the wiki's directory.
 */
export interface ScreenshotSink {
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
}

export function fsSink(root: string): ScreenshotSink {
  return {
    async put(key, body) {
      if (key.split("/").includes("..") || key.startsWith("/")) throw new Error(`bad key ${key}`);
      const path = join(root, ...key.split("/"));
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, body);
    },
  };
}
