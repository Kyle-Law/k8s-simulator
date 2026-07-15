import type { DirNode } from "./fs";
import type { ClusterState } from "../cluster/types";

export interface HostDef {
  name: string;
  fs: DirNode;
  kubectlAccess: boolean;
  reachableFrom: string[]; // host names from which `ssh <this host>` is allowed
  isControlPlane?: boolean;
}

export interface StackFrame {
  hostName: string;
  user: "candidate" | "root";
  cwd: string;
}

export interface StubMatch {
  test: (cmdline: string, ctx: ExecContext) => boolean;
  run: (cmdline: string, ctx: ExecContext) => string;
}

export interface TermLogEntry {
  kind: "input" | "output";
  text: string;
  promptText?: string;
}

export interface Environment {
  hosts: Record<string, HostDef>;
  cluster: ClusterState;
  stack: StackFrame[];
  stubs: StubMatch[];
  vars: Record<string, string>;
  termLog: TermLogEntry[];
}

export interface ExecContext {
  env: Environment;
  frame: StackFrame;
  host: HostDef;
  requestEditor?: (path: string, initialContent: string, onSave: (content: string) => void) => void;
}
