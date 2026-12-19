// The few Node APIs the settings-reference generator and its test use, so the project does not need @types/node.
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function writeFileSync(path: string, data: string): void;
}
declare module 'node:path' {
  export function resolve(...parts: string[]): string;
}
declare const process: { cwd(): string; env: Record<string, string | undefined> };
