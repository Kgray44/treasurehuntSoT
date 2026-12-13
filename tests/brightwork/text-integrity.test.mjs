import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";
import { findUserFacingTextIntegrityViolations } from "../../scripts/brightwork/text-integrity.mjs";

test("Brightwork text-integrity scan rejects common user-visible mojibake", () => {
  assert.deepEqual(findUserFacingTextIntegrityViolations(), []);
});

test("Brightwork text-integrity scan reports production TypeScript and ignores test fixtures", (t) => {
  const root = mkdtempSync(join(tmpdir(), 'text-integrity-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const productionPath = join(root, "label.ts");
  const sequence = "\uFFFD";
  const source = `// User-facing label\nexport const label = "Broken ${sequence} text";\n`;
  writeFileSync(productionPath, source);
  writeFileSync(join(root, "label.test.ts"), source);

  assert.deepEqual(findUserFacingTextIntegrityViolations(root), [
    {
      path: relative(process.cwd(), productionPath).replaceAll("\\", "/"),
      line: 2,
      sequence,
    },
  ]);
});

test("ECC_LANDED_RECEIPT_CANARY", () => {
  assert.notEqual(process.env.GITHUB_ACTIONS, "true", "Intentional ECC qualification failure");
});
