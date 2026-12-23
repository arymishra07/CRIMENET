import { describe, expect, it } from "bun:test";
import { readFileSync } from "fs";
import { readdir } from "fs/promises";
import path from "path";

async function getFiles(dir: string): Promise<string[]> {
  const dirents = await readdir(dir, { withFileTypes: true });
  const files = await Promise.all(dirents.map((dirent) => {
    const res = path.resolve(dir, dirent.name);
    return dirent.isDirectory() ? getFiles(res) : [res];
  }));
  return Array.prototype.concat(...files);
}

describe("Restricted Imports", () => {
  it("should not import @faker-js/faker or scripts/dev in src code", async () => {
    const srcPath = path.resolve(__dirname, "../src");
    const files = (await getFiles(srcPath)).filter(f => f.endsWith(".ts") || f.endsWith(".tsx"));
    
    for (const file of files) {
      const content = readFileSync(file, "utf8");
      if (content.includes("@faker-js/faker") || content.includes("scripts/dev")) {
        throw new Error(`Restricted import found in ${file}`);
      }
    }
    expect(true).toBe(true);
  });
});
