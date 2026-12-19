// The few Node APIs the settings-reference generator and its tests use, so the project does not need @types/node.
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string;
  /** Raw bytes (the city bundles' binary files). */
  export function readFileSync(path: string): { buffer: ArrayBuffer; byteOffset: number; byteLength: number };
  export function writeFileSync(path: string, data: string): void;
}
declare module 'node:path' {
  export function resolve(...parts: string[]): string;
  export function join(...parts: string[]): string;
  export function dirname(path: string): string;
}
declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string;
}
declare const process: { cwd(): string; env: Record<string, string | undefined> };
