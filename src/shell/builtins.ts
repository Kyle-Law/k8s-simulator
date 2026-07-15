import type { ExecContext } from "../env/types";
import {
  resolvePath,
  lookup,
  lookupDir,
  mkdirp,
  writeFile,
  readFile,
  removeNode,
  copyNode,
  listDir,
} from "../env/fs";

export interface BuiltinResult {
  handled: boolean;
  output: string;
  exitCode: number;
}

function ok(output: string): BuiltinResult {
  return { handled: true, output, exitCode: 0 };
}
function fail(output: string): BuiltinResult {
  return { handled: true, output, exitCode: 1 };
}

function requireRoot(ctx: ExecContext, path: string): string | undefined {
  const guarded = ["/etc/kubernetes", "/etc/docker", "/etc/falco", "/var/lib/etcd", "/var/lib/kubelet"];
  if (guarded.some((g) => path.startsWith(g)) && ctx.frame.user !== "root") {
    return `${path}: Permission denied`;
  }
  return undefined;
}

export function runBuiltin(argv: string[], ctx: ExecContext, stdin?: string): BuiltinResult {
  const [cmd, ...args] = argv;
  const { env, frame, host } = ctx;

  switch (cmd) {
    case "pwd":
      return ok(frame.cwd);

    case "cd": {
      const target = args[0] ? resolvePath(args[0], frame.cwd) : "/root";
      const node = lookupDir(host.fs, target);
      if (!node) return fail(`cd: ${args[0]}: No such file or directory`);
      frame.cwd = target;
      return ok("");
    }

    case "ls": {
      const flags = args.filter((a) => a.startsWith("-"));
      const paths = args.filter((a) => !a.startsWith("-"));
      const target = resolvePath(paths[0] ?? ".", frame.cwd);
      const names = listDir(host.fs, target);
      if (!names) return fail(`ls: cannot access '${paths[0] ?? "."}': No such file or directory`);
      if (flags.some((f) => f.includes("l"))) {
        const dirNode = lookupDir(host.fs, target)!;
        return ok(
          names
            .map((n) => {
              const child = dirNode.children[n];
              const kind = child.type === "dir" ? "d" : "-";
              return `${kind}rwxr-xr-x  ${child.owner}  ${n}`;
            })
            .join("\n"),
        );
      }
      return ok(names.join("  "));
    }

    case "cat": {
      if (args.length === 0) return ok(stdin ?? "");
      const outputs = args.map((a) => {
        const target = resolvePath(a, frame.cwd);
        const content = readFile(host.fs, target);
        return content !== undefined ? content : `cat: ${a}: No such file or directory`;
      });
      return ok(outputs.join("\n"));
    }

    case "echo": {
      let text = args.join(" ");
      if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
        text = text.slice(1, -1);
      }
      return ok(text);
    }

    case "mkdir": {
      const path = args.filter((a) => !a.startsWith("-")).pop();
      if (!path) return fail("mkdir: missing operand");
      const guard = requireRoot(ctx, resolvePath(path, frame.cwd));
      if (guard) return fail(`mkdir: cannot create directory '${path}': ${guard}`);
      mkdirp(host.fs, resolvePath(path, frame.cwd), frame.user);
      return ok("");
    }

    case "cp": {
      const [src, dest] = args.filter((a) => !a.startsWith("-"));
      const srcAbs = resolvePath(src, frame.cwd);
      const node = lookup(host.fs, srcAbs);
      if (!node) return fail(`cp: cannot stat '${src}': No such file or directory`);
      const destAbs = resolvePath(dest, frame.cwd);
      const destParts = destAbs.split("/").filter(Boolean);
      const destName = destParts.pop()!;
      const parent = mkdirp(host.fs, "/" + destParts.join("/"), frame.user);
      parent.children[destName] = copyNode(node);
      return ok("");
    }

    case "mv": {
      const [src, dest] = args.filter((a) => !a.startsWith("-"));
      const srcAbs = resolvePath(src, frame.cwd);
      const node = lookup(host.fs, srcAbs);
      if (!node) return fail(`mv: cannot stat '${src}': No such file or directory`);
      const destAbs = resolvePath(dest, frame.cwd);
      const destDir = lookupDir(host.fs, destAbs);
      let finalAbs = destAbs;
      if (destDir) {
        const srcName = srcAbs.split("/").filter(Boolean).pop()!;
        finalAbs = destAbs.replace(/\/$/, "") + "/" + srcName;
      }
      const destParts = finalAbs.split("/").filter(Boolean);
      const destName = destParts.pop()!;
      const parent = mkdirp(host.fs, "/" + destParts.join("/"), frame.user);
      parent.children[destName] = node;
      removeNode(host.fs, srcAbs);
      return ok("");
    }

    case "rm": {
      const path = args.filter((a) => !a.startsWith("-")).pop();
      if (!path) return fail("rm: missing operand");
      removeNode(host.fs, resolvePath(path, frame.cwd));
      return ok("");
    }

    case "chmod": {
      const [mode, path] = args;
      const node = lookup(host.fs, resolvePath(path, frame.cwd));
      if (!node) return fail(`chmod: cannot access '${path}': No such file or directory`);
      node.mode = parseInt(mode, 8);
      return ok("");
    }

    case "chown": {
      const [owner, path] = args;
      const node = lookup(host.fs, resolvePath(path, frame.cwd));
      if (!node) return fail(`chown: cannot access '${path}': No such file or directory`);
      node.owner = owner.split(":")[0];
      return ok("");
    }

    case "stat": {
      const flags = args.filter((a) => a.startsWith("-"));
      const path = args[args.length - 1];
      const node = lookup(host.fs, resolvePath(path, frame.cwd));
      if (!node) return fail(`stat: cannot statx '${path}': No such file or directory`);
      const fmt = flags.find((f) => f.startsWith("-c"));
      if (fmt?.includes("%a")) return ok(node.mode.toString(8));
      if (fmt?.includes("%U:%G") || fmt?.includes("%U")) return ok(`${node.owner}:${node.owner}`);
      return ok(`  File: ${path}\n  Access: (${node.mode.toString(8)})  Uid: ${node.owner}`);
    }

    case "grep": {
      const flags = args.filter((a) => a.startsWith("-"));
      const rest = args.filter((a) => !a.startsWith("-"));
      const pattern = rest[0];
      const invert = flags.some((f) => f.includes("v"));
      let text = stdin;
      if (rest.length > 1) {
        text = readFile(host.fs, resolvePath(rest[1], frame.cwd)) ?? "";
      }
      const re = new RegExp(pattern.replace(/^\^/, "^").replace(/\$$/, "$"));
      const lines = (text ?? "").split("\n").filter((l) => (invert ? !re.test(l) : re.test(l)));
      return ok(lines.join("\n"));
    }

    case "wc": {
      const text = stdin ?? "";
      const lines = text.length === 0 ? 0 : text.split("\n").length;
      if (args.includes("-l")) return ok(String(lines));
      return ok(String(lines));
    }

    case "head":
    case "tail": {
      const text = (stdin ?? "").split("\n");
      const n = 10;
      return ok(cmd === "head" ? text.slice(0, n).join("\n") : text.slice(-n).join("\n"));
    }

    case "base64": {
      const decode = args.includes("-d") || args.includes("--decode");
      const text = stdin ?? "";
      try {
        return ok(decode ? atob(text.trim()) : btoa(text));
      } catch {
        return fail("base64: invalid input");
      }
    }

    case "find": {
      const path = args[0] ?? ".";
      return ok(resolvePath(path, frame.cwd));
    }

    case "whoami":
      return ok(frame.user === "root" ? "root" : "candidate");

    case "sudo": {
      if (args[0] === "-i") {
        frame.user = "root";
        return ok("");
      }
      return runBuiltin(args, { ...ctx, frame: { ...frame, user: "root" } }, stdin);
    }

    case "ssh": {
      const target = args[args.length - 1];
      const targetHost = env.hosts[target];
      if (!targetHost) return fail(`ssh: Could not resolve hostname ${target}: Name or service not known`);
      if (!targetHost.reachableFrom.includes(frame.hostName)) {
        return fail(`ssh: connect to host ${target} port 22: No route to host`);
      }
      env.stack.push({ hostName: target, user: "candidate", cwd: "/home/candidate" });
      return ok(`Welcome to ${target}`);
    }

    case "exit": {
      if (env.stack.length > 1) env.stack.pop();
      return ok("logout");
    }

    case "scp": {
      const [src, destArg] = args;
      const [destHost, destPath] = destArg.includes(":") ? destArg.split(":") : [undefined, destArg];
      const content = readFile(host.fs, resolvePath(src, frame.cwd));
      if (content === undefined) return fail(`scp: ${src}: No such file or directory`);
      const target = destHost ? env.hosts[destHost] : host;
      if (!target) return fail(`ssh: Could not resolve hostname ${destHost}`);
      const fname = src.split("/").pop()!;
      writeFile(target.fs, destPath.endsWith("/") ? destPath + fname : destPath, content, "candidate");
      return ok("");
    }

    case "vim":
    case "vi":
    case "nano": {
      const path = args[args.length - 1];
      if (!path) return fail(`${cmd}: missing filename`);
      const abs = resolvePath(path, frame.cwd);
      const guard = requireRoot(ctx, abs);
      if (guard) return fail(guard);
      const existing = readFile(host.fs, abs) ?? "";
      if (ctx.requestEditor) {
        ctx.requestEditor(`${host.name}:${abs}`, existing, (content) => {
          writeFile(host.fs, abs, content, frame.user);
        });
      }
      return ok("");
    }

    case "service":
    case "systemctl": {
      return ok(`${args.join(" ")}: active (running)`);
    }

    case "watch": {
      return { handled: false, output: "", exitCode: 0 };
    }

    default:
      return { handled: false, output: "", exitCode: 0 };
  }
}
