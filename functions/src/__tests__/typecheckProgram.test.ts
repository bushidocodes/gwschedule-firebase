import { execFileSync } from "node:child_process";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const functionsRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");

function projectFiles(listFilesOutput: string): string[] {
  const nodeModules = `${sep}node_modules${sep}`;
  return listFilesOutput
    .split("\n")
    .map((line) => line.trim())
    .filter(
      (line) => line.startsWith(functionsRoot) && !line.includes(nodeModules),
    );
}

describe("tsc typecheck", () => {
  it("includes unit tests and the smoke script", () => {
    const output = execFileSync(
      process.execPath,
      [
        join(functionsRoot, "node_modules/typescript/bin/tsc"),
        "--noEmit",
        "--listFiles",
        "--pretty",
        "false",
      ],
      { cwd: functionsRoot, encoding: "utf8" },
    );

    expect(projectFiles(output)).toEqual(
      expect.arrayContaining([
        join(functionsRoot, "src/__tests__/courseScraper.test.ts"),
        join(functionsRoot, "scripts/smoke.ts"),
      ]),
    );
  });
});
