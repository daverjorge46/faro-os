// Types for faro-seal.mjs (used by core's tests; the tool itself has no dependencies).
export const MAGIC: Buffer;
export function codeOf(key: Buffer): string;
export function keyOfCode(code: string): Buffer;
export function readKey(arg: string): Buffer;
export function seal(key: Buffer, input: AsyncIterable<Buffer>, output: NodeJS.WritableStream): Promise<void>;
export function open(key: Buffer, input: AsyncIterable<Buffer>, output: NodeJS.WritableStream): Promise<void>;
