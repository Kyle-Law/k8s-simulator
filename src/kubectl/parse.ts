export interface ParsedArgs {
  positional: string[];
  flags: Record<string, string | boolean>;
}

export const SHORT_WITH_VALUE = new Set(["n", "o", "l", "f"]);

export function parseArgs(args: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq >= 0) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const name = a.slice(2);
        const next = args[i + 1];
        if (next !== undefined && !next.startsWith("-")) {
          flags[name] = next;
          i++;
        } else {
          flags[name] = true;
        }
      }
    } else if (a.startsWith("-") && a.length > 1 && Number.isNaN(Number(a))) {
      const short = a[1];
      if (SHORT_WITH_VALUE.has(short) && a.length > 2) {
        // -oyaml / -o=yaml / -ojsonpath="..."
        flags[short] = a[2] === "=" ? a.slice(3) : a.slice(2);
      } else {
        const name = a.slice(1);
        if (SHORT_WITH_VALUE.has(name)) {
          flags[name] = args[i + 1] ?? "";
          i++;
        } else {
          flags[name] = true;
        }
      }
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

export function flagStr(f: ParsedArgs["flags"], ...names: string[]): string | undefined {
  for (const n of names) {
    const v = f[n];
    if (typeof v === "string") return v;
  }
  return undefined;
}

export function flagBool(f: ParsedArgs["flags"], ...names: string[]): boolean {
  return names.some((n) => f[n] === true || typeof f[n] === "string");
}
