import { assert } from "./http";
// Inspect central-directory metadata before ExcelJS expands compressed XML in memory.
export function validateXlsxArchive(buffer: Buffer) {
  assert(buffer.length >= 22 && buffer.readUInt32LE(0) === 0x04034b50, 400, "INVALID_XLSX", "File is not an XLSX ZIP archive");
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) if (buffer.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  assert(end >= 0, 400, "INVALID_XLSX", "Archive directory is missing");
  const count = buffer.readUInt16LE(end + 10); let offset = buffer.readUInt32LE(end + 16); let total = 0;
  assert(count <= 5000 && offset < end, 400, "ARCHIVE_LIMIT", "Workbook has too many entries or an unsupported ZIP64 directory");
  for (let i = 0; i < count; i++) {
    assert(offset + 46 <= end && buffer.readUInt32LE(offset) === 0x02014b50, 400, "INVALID_XLSX", "Archive directory is invalid");
    const size = buffer.readUInt32LE(offset + 24), nameLength = buffer.readUInt16LE(offset + 28), extraLength = buffer.readUInt16LE(offset + 30), commentLength = buffer.readUInt16LE(offset + 32);
    assert(offset + 46 + nameLength + extraLength + commentLength <= end, 400, "INVALID_XLSX", "Archive entry exceeds its directory");
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
    assert(!name.toLowerCase().includes("vbaproject") && !name.split(/[\\/]/).includes(".."), 400, "UNSUPPORTED_WORKBOOK", "Macro-enabled or unsafe archives are not supported");
    total += size; assert(total <= 50 * 1024 * 1024, 413, "ARCHIVE_LIMIT", "Expanded workbook exceeds the 50 MB limit");
    offset += 46 + nameLength + extraLength + commentLength;
  }
}
