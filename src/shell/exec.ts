import type { Environment, ExecContext } from "../env/types";
import { tokenize, splitPipeline } from "./tokenize";
import { runBuiltin } from "./builtins";
import { kubectlExecute } from "../kubectl/execute";
import { writeFile, resolvePath, readFile } from "../env/fs";

export type EditorRequestFn = (path: string, initialContent: string, onSave: (content: string) => void) => void;

function makeCtx(env: Environment, requestEditor?: EditorRequestFn): ExecContext {
  const frame = env.stack[env.stack.length - 1];
  const host = env.hosts[frame.hostName];
  return { env, frame, host, requestEditor };
}

function runSingle(argv: string[], ctx: ExecContext, stdin: string | undefined, cmdline: string): { output: string; exitCode: number } {
  if (argv.length === 0) return { output: "", exitCode: 0 };

  let a = argv;
  while (a[0] === "watch") a = a.slice(1);

  // VAR=value prefix (e.g. ETCDCTL_API=3 etcdctl ...)
  while (a.length > 0 && /^[A-Z_][A-Z0-9_]*=/.test(a[0])) {
    const [k, v] = a[0].split("=");
    ctx.env.vars[k] = v;
    a = a.slice(1);
  }
  if (a.length === 0) return { output: "", exitCode: 0 };

  for (const stub of ctx.env.stubs) {
    if (stub.test(cmdline, ctx)) return { output: stub.run(cmdline, ctx), exitCode: 0 };
  }

  if (a[0] === "k" || a[0] === "kubectl") {
    return { output: kubectlExecute(a.slice(1), ctx, stdin), exitCode: 0 };
  }

  const result = runBuiltin(a, ctx, stdin);
  if (result.handled) return { output: result.output, exitCode: result.exitCode };

  return { output: `${a[0]}: command not found`, exitCode: 127 };
}

export function runCommand(cmdline: string, env: Environment, requestEditor?: EditorRequestFn): string {
  const trimmed = cmdline.trim();
  if (!trimmed) return "";

  const ctxForStub = makeCtx(env, requestEditor);
  for (const stub of env.stubs) {
    if (stub.test(trimmed, ctxForStub)) return stub.run(trimmed, ctxForStub);
  }

  const tokens = tokenize(trimmed);
  const stages = splitPipeline(tokens);

  let stdin: string | undefined;
  let output = "";
  for (const stage of stages) {
    const ctx = makeCtx(env, requestEditor);
    const result = runSingle(stage.argv, ctx, stdin, trimmed);
    output = result.output;
    stdin = result.output;

    if (stage.redirect) {
      const abs = resolvePath(stage.redirect.target, ctx.frame.cwd);
      const prior = stage.redirect.append ? readFile(ctx.host.fs, abs) ?? "" : "";
      const sep = prior && output ? "\n" : "";
      writeFile(ctx.host.fs, abs, prior + sep + output, ctx.frame.user);
      output = "";
    }
  }
  return output;
}

export function prompt(env: Environment): string {
  const frame = env.stack[env.stack.length - 1];
  const host = env.hosts[frame.hostName];
  const user = frame.user === "root" ? "root" : "candidate";
  const short = frame.cwd === "/home/candidate" || frame.cwd === "/root" ? "~" : frame.cwd;
  return `${user}@${host.name}:${short}${user === "root" ? "#" : "$"}`;
}
