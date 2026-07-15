import { key, type ClusterState, type K8sObject } from "./types";

export function put(cluster: ClusterState, obj: K8sObject): void {
  const k = key(obj.kind, obj.metadata.namespace, obj.metadata.name);
  cluster.objects[k] = obj;
}

export function get(
  cluster: ClusterState,
  kind: string,
  namespace: string | undefined,
  name: string,
): K8sObject | undefined {
  return cluster.objects[key(kind, namespace, name)];
}

export function remove(
  cluster: ClusterState,
  kind: string,
  namespace: string | undefined,
  name: string,
): boolean {
  const k = key(kind, namespace, name);
  if (!(k in cluster.objects)) return false;
  delete cluster.objects[k];
  return true;
}

export function list(cluster: ClusterState, kind: string, namespace?: string): K8sObject[] {
  return Object.values(cluster.objects).filter(
    (o) =>
      o.kind.toLowerCase() === kind.toLowerCase() &&
      (namespace === undefined || o.metadata.namespace === namespace),
  );
}

export function ensureNamespace(cluster: ClusterState, name: string): void {
  if (get(cluster, "Namespace", undefined, name)) return;
  put(cluster, {
    apiVersion: "v1",
    kind: "Namespace",
    metadata: { name, labels: { "kubernetes.io/metadata.name": name } },
    status: { phase: "Active" },
  });
}

function b64decode(s: string): string {
  try {
    return atob(s);
  } catch {
    return "";
  }
}

function resolveEnv(cluster: ClusterState, ns: string | undefined, containers: any[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const c of containers ?? []) {
    for (const e of c.env ?? []) {
      if (typeof e.value === "string") {
        result[e.name] = e.value;
      } else if (e.valueFrom?.secretKeyRef) {
        const s = get(cluster, "Secret", ns, e.valueFrom.secretKeyRef.name);
        const raw = s?.data?.[e.valueFrom.secretKeyRef.key];
        if (raw !== undefined) result[e.name] = b64decode(raw);
      } else if (e.valueFrom?.configMapKeyRef) {
        const cm = get(cluster, "ConfigMap", ns, e.valueFrom.configMapKeyRef.name);
        const raw = cm?.data?.[e.valueFrom.configMapKeyRef.key];
        if (raw !== undefined) result[e.name] = raw;
      }
    }
  }
  return result;
}

function resolveMounts(
  cluster: ClusterState,
  ns: string | undefined,
  containers: any[],
  volumes: any[],
): Record<string, Record<string, string>> {
  const mounts: Record<string, Record<string, string>> = {};
  const volByName: Record<string, any> = {};
  for (const v of volumes ?? []) volByName[v.name] = v;

  for (const c of containers ?? []) {
    for (const vm of c.volumeMounts ?? []) {
      const v = volByName[vm.name];
      if (!v) continue;
      const files: Record<string, string> = {};
      if (v.configMap) {
        const cm = get(cluster, "ConfigMap", ns, v.configMap.name);
        Object.assign(files, cm?.data ?? {});
      } else if (v.secret) {
        const s = get(cluster, "Secret", ns, v.secret.secretName);
        for (const [k2, val] of Object.entries(s?.data ?? {})) files[k2] = b64decode(val as string);
        for (const [k2, val] of Object.entries(s?.stringData ?? {})) files[k2] = val as string;
      } else if (v.projected) {
        for (const src of v.projected.sources ?? []) {
          if (src.serviceAccountToken) {
            files[src.serviceAccountToken.path ?? "token"] = `<jwt-token-exp${src.serviceAccountToken.expirationSeconds ?? 3600}s>`;
          }
        }
      } else if (v.emptyDir) {
        // writable scratch dir, starts empty
      }
      mounts[vm.mountPath] = files;
    }
  }
  return mounts;
}

let podCounter = 1;
function shortHash(): string {
  return (podCounter++).toString(36).padStart(5, "0");
}

function templateHash(template: any): string {
  return JSON.stringify(template ?? {});
}

// Regenerate Pods owned by Deployments so `get pods` / `exec` behave realistically.
// Pods are only recreated when replica count or the pod template changes -
// mirrors real k8s: editing an unrelated Secret does NOT refresh already-running Pods.
export function reconcile(cluster: ClusterState): void {
  const deployments = list(cluster, "Deployment");
  for (const dep of deployments) {
    const ns = dep.metadata.namespace;
    const name = dep.metadata.name;
    const replicas: number = dep.spec?.replicas ?? 1;
    const template = dep.spec?.template ?? {};
    const hash = templateHash(template);
    const existing = list(cluster, "Pod", ns).filter(
      (p) => p.metadata.labels?.["app.kubernetes.io/managed-by-deployment"] === name,
    );
    const upToDate = existing.length === replicas && existing.every((p) => p.status?._templateHash === hash);
    if (upToDate) continue;

    for (const p of existing) remove(cluster, "Pod", ns, p.metadata.name);
    const containers = template.spec?.containers ?? [];
    const volumes = template.spec?.volumes ?? [];
    for (let i = 0; i < replicas; i++) {
      const podName = `${name}-${shortHash()}`;
      put(cluster, {
        apiVersion: "v1",
        kind: "Pod",
        metadata: {
          name: podName,
          namespace: ns,
          labels: {
            ...(template.metadata?.labels ?? {}),
            "app.kubernetes.io/managed-by-deployment": name,
          },
          annotations: template.metadata?.annotations,
        },
        spec: { ...(template.spec ?? {}), nodeName: template.spec?.nodeName ?? dep.status?._pinNode },
        status: {
          phase: "Running",
          podIP: `10.244.${i}.${podCounter % 250}`,
          _templateHash: hash,
          _env: resolveEnv(cluster, ns, containers),
          _mounts: resolveMounts(cluster, ns, containers, volumes),
        },
      });
    }
  }
}

export function execInPod(
  cluster: ClusterState,
  ns: string | undefined,
  podName: string,
  cmd: string[],
): { output: string; exitCode: number } {
  const pod = get(cluster, "Pod", ns, podName);
  if (!pod) return { output: `Error from server (NotFound): pods "${podName}" not found`, exitCode: 1 };

  const [prog, ...args] = cmd;
  const env: Record<string, string> = pod.status?._env ?? {};
  const mounts: Record<string, Record<string, string>> = pod.status?._mounts ?? {};

  const findMount = (path: string) => {
    for (const [mp, files] of Object.entries(mounts)) {
      if (path === mp) return { mp, files, rel: "" };
      if (path.startsWith(mp.endsWith("/") ? mp : mp + "/")) {
        return { mp, files, rel: path.slice(mp.length).replace(/^\//, "") };
      }
    }
    return undefined;
  };

  const containers = pod.spec?.containers ?? [];
  const readOnlyRoot = containers.some((c: any) => c.securityContext?.readOnlyRootFilesystem);

  if (prog === "env") {
    return { output: Object.entries(env).map(([k, v]) => `${k}=${v}`).join("\n"), exitCode: 0 };
  }
  if (prog === "cat") {
    const path = args[0] ?? "";
    const m = findMount(path);
    if (m && m.rel && m.files[m.rel] !== undefined) return { output: m.files[m.rel], exitCode: 0 };
    if (m && !m.rel) return { output: `cat: ${path}: Is a directory`, exitCode: 1 };
    return { output: `cat: ${path}: No such file or directory`, exitCode: 1 };
  }
  if (prog === "find") {
    const path = args[0] ?? "/";
    const m = findMount(path);
    if (m) return { output: Object.keys(m.files).map((f) => `${m.mp}/${f}`).join("\n") || m.mp, exitCode: 0 };
    return { output: path, exitCode: 0 };
  }
  if (prog === "ls") {
    const path = args[args.length - 1] ?? "/";
    const m = findMount(path);
    if (m && !m.rel) return { output: Object.keys(m.files).join("  "), exitCode: 0 };
    return { output: "", exitCode: 0 };
  }
  if (prog === "touch") {
    const path = args[0] ?? "";
    const m = findMount(path);
    const writable = (m && mounts[m.mp]) !== undefined; // any explicit mount (e.g. emptyDir) is writable
    if (readOnlyRoot && !writable) {
      return { output: `touch: ${path}: Read-only file system`, exitCode: 1 };
    }
    return { output: "", exitCode: 0 };
  }
  if (prog === "dmesg") {
    const runtimeClass = pod.spec?.runtimeClassName;
    if (runtimeClass === "gvisor") {
      return {
        output: [
          "[    0.000000] Starting gVisor...",
          "[    0.336731] Waiting for children...",
          "[    0.807396] Rewriting operating system in Javascript...",
          "[    0.838661] Committing treasure map to memory...",
          "[    1.082234] Adversarially training Redcode AI...",
          "[    1.452222] Synthesizing system calls...",
          "[    1.751229] Daemonizing children...",
          "[    2.198949] Verifying that no non-zero bytes made their way into /dev/zero...",
          "[    2.381878] Singleplexing /dev/ptmx...",
          "[    2.398376] Checking naughty and nice process list...",
          "[    2.544323] Creating cloned children...",
          "[    3.010573] Setting up VFS...",
          "[    3.467349] Setting up FUSE...",
          "[    3.738725] Ready!",
        ].join("\n"),
        exitCode: 0,
      };
    }
    return { output: "[    0.000000] Linux version 5.15.0 (standard kernel, no sandbox)", exitCode: 0 };
  }

  return { output: "", exitCode: 0 };
}
