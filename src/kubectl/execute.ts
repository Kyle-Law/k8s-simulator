import type { ExecContext } from "../env/types";
import { readFile, resolvePath } from "../env/fs";
import { parseArgs, flagStr, SHORT_WITH_VALUE } from "./parse";
import { parseAllDocs, dump } from "./yaml";
import { get, put, remove, list, ensureNamespace, reconcile, execInPod } from "../cluster/ClusterEngine";
import { formatGetTable } from "./format";
import type { K8sObject } from "../cluster/types";

const KIND_ALIASES: Record<string, string> = {
  po: "pod",
  pods: "pod",
  deploy: "deployment",
  deployments: "deployment",
  svc: "service",
  services: "service",
  ns: "namespace",
  namespaces: "namespace",
  cm: "configmap",
  configmaps: "configmap",
  secrets: "secret",
  sa: "serviceaccount",
  serviceaccounts: "serviceaccount",
  node: "node",
  nodes: "node",
  ing: "ingress",
  ingresses: "ingress",
  runtimeclasses: "runtimeclass",
  rc: "runtimeclass",
  cnp: "ciliumnetworkpolicy",
  ciliumnetworkpolicies: "ciliumnetworkpolicy",
};

function canonKind(k: string): string {
  const lower = k.toLowerCase().replace(/,.*$/, "");
  return KIND_ALIASES[lower] ?? lower;
}

function labelString(labels?: Record<string, string>): string {
  if (!labels || Object.keys(labels).length === 0) return "<none>";
  return Object.entries(labels).map(([k, v]) => `${k}=${v}`).join(",");
}

function matchesSelector(obj: K8sObject, selector: string): boolean {
  const pairs = selector.split(",").map((p) => p.trim()).filter(Boolean);
  return pairs.every((p) => {
    const [k, v] = p.split("=");
    return obj.metadata.labels?.[k] === v;
  });
}

function currentNamespace(_ctx: ExecContext, flags: ReturnType<typeof parseArgs>["flags"]): string {
  return flagStr(flags, "n", "namespace") ?? "default";
}

function readFileArg(ctx: ExecContext, path: string, stdin?: string): string {
  if (path === "-") return stdin ?? "";
  const abs = resolvePath(path, ctx.frame.cwd);
  const content = readFile(ctx.host.fs, abs);
  if (content === undefined) throw new Error(`error: the path "${path}" does not exist`);
  return content;
}

function applyDoc(ctx: ExecContext, doc: any, defaultNs: string): K8sObject {
  const obj = doc as K8sObject;
  if (!obj.metadata) obj.metadata = { name: "unnamed" };
  const namespacedKinds = ["pod", "deployment", "service", "configmap", "secret", "serviceaccount", "ingress", "ciliumnetworkpolicy"];
  if (namespacedKinds.includes(obj.kind.toLowerCase()) && !obj.metadata.namespace) {
    obj.metadata.namespace = defaultNs;
  }
  if (obj.metadata.namespace) ensureNamespace(ctx.env.cluster, obj.metadata.namespace);
  put(ctx.env.cluster, obj);
  return obj;
}

// kubectl allows global flags (e.g. `-n ns`) before the verb: `k -n foo get pods`.
// Pull any such leading flags out and re-append them after the verb so the rest
// of this file can assume `args[0]` is always the verb.
function extractVerb(args: string[]): { verb: string; rest: string[] } {
  const leading: string[] = [];
  let i = 0;
  while (i < args.length && args[i].startsWith("-")) {
    const a = args[i];
    leading.push(a);
    if (a.startsWith("--")) {
      if (!a.includes("=") && args[i + 1] !== undefined && !args[i + 1].startsWith("-")) {
        leading.push(args[++i]);
      }
    } else if (a.length === 2 && SHORT_WITH_VALUE.has(a[1])) {
      if (args[i + 1] !== undefined) leading.push(args[++i]);
    }
    i++;
  }
  return { verb: args[i], rest: [...args.slice(i + 1), ...leading] };
}

export function kubectlExecute(rawArgs: string[], ctx: ExecContext, stdin?: string): string {
  const { verb, rest } = extractVerb(rawArgs);
  const cluster = ctx.env.cluster;

  try {
    switch (verb) {
      case "config": {
        const sub = rest[0];
        if (sub === "get-contexts") {
          const { flags } = parseArgs(rest.slice(1));
          const contexts: string[] = ctx.env.vars["__kubeconfig_contexts"]
            ? JSON.parse(ctx.env.vars["__kubeconfig_contexts"])
            : [];
          if (flags["o"] === "name") return contexts.join("\n");
          return ["CURRENT   NAME", ...contexts.map((c) => `          ${c}`)].join("\n");
        }
        if (sub === "view") {
          const { flags } = parseArgs(rest.slice(1));
          const jp = flagStr(flags, "o");
          if (jp && jp.startsWith("jsonpath")) {
            const userMatch = jp.match(/name == '([^']+)'\)\]\.user\.client-certificate-data/);
            if (userMatch) {
              const users: Record<string, string> = ctx.env.vars["__kubeconfig_users"]
                ? JSON.parse(ctx.env.vars["__kubeconfig_users"])
                : {};
              return users[userMatch[1]] ?? "";
            }
            const contexts: string[] = ctx.env.vars["__kubeconfig_contexts"]
              ? JSON.parse(ctx.env.vars["__kubeconfig_contexts"])
              : [];
            return contexts.join(" ");
          }
          return ctx.env.vars["__kubeconfig_raw"] ?? "";
        }
        return `error: unknown config subcommand`;
      }

      case "get": {
        const { positional, flags } = parseArgs(rest);
        const kind = canonKind(positional[0] ?? "");
        const name = positional[1];
        const ns = flags["A"] || flags["all-namespaces"] ? undefined : currentNamespace(ctx, flags);
        const selector = flagStr(flags, "l", "selector");
        let objs = name ? [get(cluster, kind, ns, name)].filter(Boolean) as K8sObject[] : list(cluster, kind, ns);
        if (selector) objs = objs.filter((o) => matchesSelector(o, selector));
        if (name && objs.length === 0) {
          return `Error from server (NotFound): ${kind}s "${name}" not found`;
        }
        const out = flagStr(flags, "o");
        if (out === "yaml") {
          if (objs.length === 1 && name) return dump(objs[0]);
          return dump({ apiVersion: "v1", kind: "List", items: objs });
        }
        if (out === "name") return objs.map((o) => `${kind}/${o.metadata.name}`).join("\n");
        return formatGetTable(kind, objs, flags["o"] === "wide" || flags["wide"] === true, flags["A"] === true || flags["all-namespaces"] === true);
      }

      case "describe": {
        const { positional, flags } = parseArgs(rest);
        const kind = canonKind(positional[0] ?? "");
        const name = positional[1];
        const ns = currentNamespace(ctx, flags);
        const obj = name ? get(cluster, kind, ns, name) : undefined;
        if (!obj) return `Error from server (NotFound): ${kind}s "${name}" not found`;
        const lines = [
          `Name:         ${obj.metadata.name}`,
          `Namespace:    ${obj.metadata.namespace ?? "<none>"}`,
          `Labels:       ${labelString(obj.metadata.labels)}`,
          `Annotations:  ${labelString(obj.metadata.annotations)}`,
        ];
        if (kind === "pod") {
          lines.push(`Status:       ${obj.status?.phase ?? "Running"}`);
          lines.push(`IP:           ${obj.status?.podIP ?? "<none>"}`);
          lines.push(`Node:         ${obj.spec?.nodeName ?? "<none>"}`);
          for (const c of obj.spec?.containers ?? []) {
            lines.push(`Containers:`);
            lines.push(`  ${c.name}:`);
            lines.push(`    Image:      ${c.image}`);
          }
        }
        lines.push("Events:       <none>");
        return lines.join("\n");
      }

      case "create":
      case "apply":
      case "replace": {
        const { positional, flags } = parseArgs(rest);
        const fileArg = flagStr(flags, "f");
        if (fileArg !== undefined) {
          const text = readFileArg(ctx, fileArg, stdin);
          const docs = parseAllDocs(text);
          const defaultNs = currentNamespace(ctx, flags);
          const created = docs.map((d) => applyDoc(ctx, d, defaultNs));
          reconcile(cluster);
          return created.map((o) => `${o.kind.toLowerCase()}/${o.metadata.name} ${verb === "create" ? "created" : verb === "replace" ? "replaced" : "configured"}`).join("\n");
        }
        // create ns <name>
        if (positional[0] === "ns" || positional[0] === "namespace") {
          const name = positional[1];
          ensureNamespace(cluster, name);
          return `namespace/${name} created`;
        }
        // create secret tls <name> --key <path> --cert <path> -n ns
        if (positional[0] === "secret" && positional[1] === "tls") {
          const name = positional[2];
          const ns = currentNamespace(ctx, flags);
          const keyPath = flagStr(flags, "key");
          const certPath = flagStr(flags, "cert");
          const keyContent = keyPath ? readFileArg(ctx, keyPath) : "";
          const certContent = certPath ? readFileArg(ctx, certPath) : "";
          ensureNamespace(cluster, ns);
          put(cluster, {
            apiVersion: "v1",
            kind: "Secret",
            type: "kubernetes.io/tls",
            metadata: { name, namespace: ns },
            data: { "tls.crt": btoa(certContent), "tls.key": btoa(keyContent) },
          });
          return `secret/${name} created`;
        }
        // create deploy <name> --image=IMG [--replicas=N] [-n ns] [--dry-run=client -o yaml]
        if (positional[0] === "deploy" || positional[0] === "deployment") {
          return handleCreateDeployment(positional[1], flags, ctx);
        }
        return `error: unsupported create/apply invocation`;
      }

      case "run": {
        const { positional, flags } = parseArgs(rest);
        const name = positional[0];
        const image = flagStr(flags, "image");
        const ns = currentNamespace(ctx, flags);
        const obj: K8sObject = {
          apiVersion: "v1",
          kind: "Pod",
          metadata: { name, namespace: ns },
          spec: { containers: [{ name, image }] },
          status: { phase: "Running", _env: {}, _mounts: {} },
        };
        if (flagStr(flags, "dry-run") === "client") {
          if (flagStr(flags, "o") === "yaml") return dump(obj);
          return `pod/${name} created (dry run)`;
        }
        ensureNamespace(cluster, ns);
        if (image && /danger-danger/.test(image)) {
          return `Error from server (Forbidden): pods "${name}" is forbidden: image policy webhook backend denied one or more images: Images containing danger-danger are not allowed`;
        }
        put(cluster, obj);
        return `pod/${name} created`;
      }

      case "delete": {
        const { positional, flags } = parseArgs(rest);
        const fileArg = flagStr(flags, "f");
        if (fileArg !== undefined) {
          const text = readFileArg(ctx, fileArg, stdin);
          const docs = parseAllDocs(text);
          const out: string[] = [];
          for (const d of docs) {
            remove(cluster, d.kind, d.metadata?.namespace, d.metadata?.name);
            out.push(`${d.kind.toLowerCase()}/${d.metadata.name} deleted`);
          }
          reconcile(cluster);
          return out.join("\n");
        }
        const kind = canonKind(positional[0] ?? "");
        const name = positional[1];
        const ns = currentNamespace(ctx, flags);
        const ok = remove(cluster, kind, ns, name);
        reconcile(cluster);
        if (!ok) return `Error from server (NotFound): ${kind}s "${name}" not found`;
        return `${kind}/${name} deleted`;
      }

      case "edit": {
        const { positional, flags } = parseArgs(rest);
        const kind = canonKind(positional[0] ?? "");
        const name = positional[1];
        const ns = currentNamespace(ctx, flags);
        const obj = get(cluster, kind, ns, name);
        if (!obj) return `Error from server (NotFound): ${kind}s "${name}" not found`;
        if (ctx.requestEditor) {
          ctx.requestEditor(`(live edit) ${kind}/${name}`, dump(obj), (content) => {
            try {
              const updated = parseAllDocs(content)[0];
              put(cluster, updated);
              reconcile(cluster);
            } catch {
              // ignore invalid yaml on save
            }
          });
        }
        return `${kind}/${name} edited`;
      }

      case "label": {
        const { positional, flags } = parseArgs(rest);
        const kind = canonKind(positional[0] ?? "");
        const name = positional[1];
        const ns = kind === "node" ? undefined : currentNamespace(ctx, flags);
        const obj = get(cluster, kind, ns, name);
        if (!obj) return `Error from server (NotFound): ${kind}s "${name}" not found`;
        obj.metadata.labels = obj.metadata.labels ?? {};
        for (const pair of positional.slice(2)) {
          const [k, v] = pair.split("=");
          obj.metadata.labels[k] = v;
        }
        return `${kind}/${name} labeled`;
      }

      case "annotate": {
        const { positional, flags } = parseArgs(rest);
        const kind = canonKind(positional[0] ?? "");
        const name = positional[1];
        const ns = currentNamespace(ctx, flags);
        const obj = get(cluster, kind, ns, name);
        if (!obj) return `Error from server (NotFound): ${kind}s "${name}" not found`;
        obj.metadata.annotations = obj.metadata.annotations ?? {};
        for (const pair of positional.slice(2)) {
          const [k, v] = pair.split("=");
          obj.metadata.annotations[k] = v;
        }
        return `${kind}/${name} annotated`;
      }

      case "scale": {
        const { positional, flags } = parseArgs(rest);
        const nameArg = positional[0].includes("/") ? positional[0].split("/")[1] : positional[1];
        const ns = currentNamespace(ctx, flags);
        const obj = get(cluster, "deployment", ns, nameArg);
        if (!obj) return `Error from server (NotFound): deployments "${nameArg}" not found`;
        const replicas = Number(flagStr(flags, "replicas") ?? "1");
        obj.spec.replicas = replicas;
        reconcile(cluster);
        return `deployment.apps/${nameArg} scaled`;
      }

      case "expose": {
        const { positional, flags } = parseArgs(rest);
        const nameArg = positional[0].includes("/") ? positional[0].split("/")[1] : positional[1];
        const ns = currentNamespace(ctx, flags);
        const dep = get(cluster, "deployment", ns, nameArg);
        if (!dep) return `Error from server (NotFound): deployments "${nameArg}" not found`;
        const port = Number(flagStr(flags, "port") ?? "80");
        const targetPort = Number(flagStr(flags, "target-port") ?? String(port));
        const svcName = flagStr(flags, "name") ?? nameArg;
        put(cluster, {
          apiVersion: "v1",
          kind: "Service",
          metadata: { name: svcName, namespace: ns },
          spec: {
            type: "ClusterIP",
            clusterIP: "10.96.0." + ((Object.keys(cluster.objects).length % 200) + 10),
            selector: dep.spec?.template?.metadata?.labels ?? {},
            ports: [{ port, targetPort, protocol: "TCP" }],
          },
        });
        return `service/${svcName} exposed`;
      }

      case "set": {
        if (rest[0] === "image") {
          const { positional, flags } = parseArgs(rest.slice(1));
          const [, nameArg] = positional[0].split("/");
          const ns = currentNamespace(ctx, flags);
          const dep = get(cluster, "deployment", ns, nameArg);
          if (!dep) return `Error from server (NotFound): deployments "${nameArg}" not found`;
          for (const pair of positional.slice(1)) {
            const [cname, image] = pair.split("=");
            const c = (dep.spec?.template?.spec?.containers ?? []).find((cc: any) => cc.name === cname);
            if (c) c.image = image;
          }
          reconcile(cluster);
          return `deployment.apps/${nameArg} image updated`;
        }
        return `error: unsupported set invocation`;
      }

      case "exec": {
        const dashIdx = rest.indexOf("--");
        const { positional, flags } = parseArgs(dashIdx >= 0 ? rest.slice(0, dashIdx) : rest);
        const cmd = dashIdx >= 0 ? rest.slice(dashIdx + 1) : [];
        const ns = currentNamespace(ctx, flags);
        const result = execInPod(cluster, ns, positional[0], cmd);
        return result.output;
      }

      case "logs": {
        const { positional, flags } = parseArgs(rest);
        const ns = currentNamespace(ctx, flags);
        const pod = get(cluster, "pod", ns, positional[0]);
        if (!pod) return `Error from server (NotFound): pods "${positional[0]}" not found`;
        return (pod.status as any)?._logs ?? "";
      }

      default:
        return `error: unknown command "${verb}" for "kubectl"`;
    }
  } catch (e: any) {
    return e.message ?? String(e);
  }
}

function handleCreateDeployment(name: string, flags: ReturnType<typeof parseArgs>["flags"], ctx: ExecContext): string {
  const image = flagStr(flags, "image");
  const replicas = Number(flagStr(flags, "replicas") ?? "1");
  const ns = currentNamespace(ctx, flags);
  const obj: K8sObject = {
    apiVersion: "apps/v1",
    kind: "Deployment",
    metadata: { name, namespace: ns, labels: { app: name } },
    spec: {
      replicas,
      selector: { matchLabels: { app: name } },
      template: { metadata: { labels: { app: name } }, spec: { containers: [{ name, image }] } },
    },
  };
  if (flagStr(flags, "dry-run") === "client") {
    if (flagStr(flags, "o") === "yaml") return dump(obj);
    return `deployment.apps/${name} created (dry run)`;
  }
  ensureNamespace(ctx.env.cluster, ns);
  put(ctx.env.cluster, obj);
  reconcile(ctx.env.cluster);
  return `deployment.apps/${name} created`;
}
