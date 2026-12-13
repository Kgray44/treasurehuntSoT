import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { requireStudioWorkspace } from "@/chronicle/studio-authorization";
import { requirePlayerIdentity } from "@/platform/auth";
import { watchglassCaptureEnabled } from "@/watchglass/capture-policy";

export const runtime = "nodejs";

function crc32(source: Buffer) {
  let state = 0xffffffff;
  for (const byte of source) {
    state ^= byte;
    for (let bit = 0; bit < 8; bit++) state = (state >>> 1) ^ (state & 1 ? 0xedb88320 : 0);
  }
  return (state ^ 0xffffffff) >>> 0;
}

function zip(entries: Array<{ name: string; bytes: Buffer }>) {
  const local: Buffer[] = [];
  const indexed: Buffer[] = [];
  let offset = 0;
  for (const { name, bytes } of entries) {
    const filename = Buffer.from(name);
    const checksum = crc32(bytes);
    const file = Buffer.alloc(30);
    file.writeUInt32LE(0x04034b50);
    file.writeUInt16LE(20, 4);
    file.writeUInt16LE(33, 12);
    file.writeUInt32LE(checksum, 14);
    file.writeUInt32LE(bytes.length, 18);
    file.writeUInt32LE(bytes.length, 22);
    file.writeUInt16LE(filename.length, 26);
    const directoryEntry = Buffer.alloc(46);
    directoryEntry.writeUInt32LE(0x02014b50);
    directoryEntry.writeUInt16LE(20, 4);
    directoryEntry.writeUInt16LE(20, 6);
    directoryEntry.writeUInt16LE(33, 14);
    directoryEntry.writeUInt32LE(checksum, 16);
    directoryEntry.writeUInt32LE(bytes.length, 20);
    directoryEntry.writeUInt32LE(bytes.length, 24);
    directoryEntry.writeUInt16LE(filename.length, 28);
    directoryEntry.writeUInt32LE(offset, 42);
    local.push(file, filename, bytes);
    indexed.push(directoryEntry, filename);
    offset += file.length + filename.length + bytes.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(
    indexed.reduce((bytes, entry) => bytes + entry.length, 0),
    12,
  );
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...local, ...indexed, end]));
}

export async function GET() {
  if (!watchglassCaptureEnabled()) return new Response(null, { status: 404 });
  if (!(await requireStudioWorkspace()) && !(await requirePlayerIdentity())) return new Response(null, { status: 403 });
  try {
    const root = join(process.cwd(), "scripts", "watchglass");
    const bundle = zip(
      await Promise.all(
        ["windows-companion.mjs", "windows-window-provider.ps1", "pairing.mjs", "README.txt"].map(async (name) => ({
          name,
          bytes: await readFile(join(root, name)),
        })),
      ),
    );
    return new Response(bundle, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": 'attachment; filename="watchglass-companion.zip"',
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response(null, { status: 503, headers: { "Cache-Control": "private, no-store" } });
  }
}
