import type { Environment, HostDef, StubMatch } from "../env/types";
import { dir, writeFile as fsWriteFile, readFile as fsReadFile } from "../env/fs";
import { emptyCluster } from "../cluster/types";

export function newEnv(): Environment {
  const terminalFs = dir(0o755, "root");
  fsWriteFile(terminalFs, "/home/candidate/.keep", "", "candidate");
  const terminal: HostDef = {
    name: "terminal",
    fs: terminalFs,
    kubectlAccess: true,
    reachableFrom: [],
  };
  return {
    hosts: { terminal },
    cluster: emptyCluster(),
    stack: [{ hostName: "terminal", user: "candidate", cwd: "/home/candidate" }],
    stubs: [],
    vars: {},
    termLog: [],
  };
}

export function addHost(
  env: Environment,
  name: string,
  opts: { kubectlAccess?: boolean; reachableFrom?: string[]; isControlPlane?: boolean } = {},
): HostDef {
  const fs = dir(0o755, "root");
  fsWriteFile(fs, "/home/candidate/.keep", "", "candidate");
  const host: HostDef = {
    name,
    fs,
    kubectlAccess: opts.kubectlAccess ?? true,
    reachableFrom: opts.reachableFrom ?? ["terminal"],
    isControlPlane: opts.isControlPlane,
  };
  env.hosts[name] = host;
  return host;
}

export function seedFile(env: Environment, hostName: string, path: string, content: string, owner = "root"): void {
  fsWriteFile(env.hosts[hostName].fs, path, content, owner);
}

export function readFile(env: Environment, hostName: string, path: string): string | undefined {
  return fsReadFile(env.hosts[hostName].fs, path);
}

export function stubExact(match: string, output: string | ((env: Environment) => string)): StubMatch {
  return {
    test: (cmdline) => cmdline.trim() === match,
    run: (_cmdline, ctx) => (typeof output === "string" ? output : output(ctx.env)),
  };
}

export function stubContains(needle: string, output: string | ((env: Environment) => string)): StubMatch {
  return {
    test: (cmdline) => cmdline.includes(needle),
    run: (_cmdline, ctx) => (typeof output === "string" ? output : output(ctx.env)),
  };
}

export function stubRegex(re: RegExp, run: (cmdline: string, env: Environment) => string): StubMatch {
  return {
    test: (cmdline) => re.test(cmdline),
    run: (cmdline, ctx) => run(cmdline, ctx.env),
  };
}

export function b64(s: string): string {
  return btoa(s);
}
