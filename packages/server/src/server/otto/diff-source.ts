import type { DiffBody } from "@getpaseo/protocol/binary-frames/index";
import type { ParsedDiffFile } from "@getpaseo/protocol/messages";

type SourcePair = NonNullable<ParsedDiffFile["structuralSource"]>;

// The binary transport stays unchanged. Only JSON subscribers that requested evidence
// receive the verified source pair alongside the materialized file.
const pairs = new WeakMap<DiffBody, SourcePair>();

export function rememberDiffSource(body: DiffBody, source: SourcePair | undefined) {
  if (source) pairs.set(body, source);
}

export function materializeDiffSource(file: ParsedDiffFile, body: DiffBody | null) {
  const source = body && pairs.get(body);
  if (source) file.structuralSource = source;
  return file;
}

export function retainDiffSource(body: DiffBody, remaining: number) {
  const source = pairs.get(body);
  if (!source) return 0;
  const size = Buffer.byteLength(source.before) + Buffer.byteLength(source.after);
  if (size <= remaining) return size;
  pairs.delete(body);
  return 0;
}
