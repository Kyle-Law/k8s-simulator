import { loadAll, dump as yamlDump } from "js-yaml";

export function parseAllDocs(text: string): any[] {
  return loadAll(text).filter((d) => d !== null && d !== undefined);
}

export function dump(obj: any): string {
  return yamlDump(obj, { lineWidth: -1, noRefs: true });
}
