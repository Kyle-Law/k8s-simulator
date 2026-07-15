import type { K8sObject } from "../cluster/types";

function pad(cols: string[][]): string {
  if (cols.length === 0) return "";
  const widths: number[] = [];
  for (const row of cols) {
    row.forEach((c, i) => {
      widths[i] = Math.max(widths[i] ?? 0, c.length);
    });
  }
  return cols
    .map((row) => row.map((c, i) => c.padEnd(widths[i] + 3)).join("").trimEnd())
    .join("\n");
}

function age(): string {
  return "1h";
}

export function formatGetTable(kind: string, objs: K8sObject[], wide: boolean, showNs: boolean): string {
  if (objs.length === 0) return `No resources found.`;
  const k = kind.toLowerCase();
  let header: string[];
  let rows: string[][];

  if (k === "pod") {
    header = ["NAME", "READY", "STATUS", "RESTARTS", "AGE"];
    if (wide) header = [...header, "IP", "NODE"];
    rows = objs.map((o) => {
      const base = [o.metadata.name, "1/1", o.status?.phase ?? "Running", "0", age()];
      return wide ? [...base, o.status?.podIP ?? "<none>", o.spec?.nodeName ?? "<none>"] : base;
    });
  } else if (k === "deployment") {
    header = ["NAME", "READY", "UP-TO-DATE", "AVAILABLE", "AGE"];
    rows = objs.map((o) => {
      const r = o.spec?.replicas ?? 1;
      return [o.metadata.name, `${r}/${r}`, String(r), String(r), age()];
    });
  } else if (k === "service") {
    header = ["NAME", "TYPE", "CLUSTER-IP", "EXTERNAL-IP", "PORT(S)", "AGE"];
    rows = objs.map((o) => {
      const type = o.spec?.type ?? "ClusterIP";
      const ports = (o.spec?.ports ?? [])
        .map((p: any) => (type === "NodePort" && p.nodePort ? `${p.port}:${p.nodePort}/${p.protocol ?? "TCP"}` : `${p.port}/${p.protocol ?? "TCP"}`))
        .join(",");
      return [o.metadata.name, type, o.spec?.clusterIP ?? "10.96.0.1", "<none>", ports || "<none>", age()];
    });
  } else if (k === "namespace") {
    header = ["NAME", "STATUS", "AGE"];
    rows = objs.map((o) => [o.metadata.name, o.status?.phase ?? "Active", age()]);
  } else if (k === "node") {
    header = ["NAME", "STATUS", "ROLES", "AGE", "VERSION"];
    rows = objs.map((o) => [
      o.metadata.name,
      "Ready",
      o.metadata.labels?.["node-role.kubernetes.io/control-plane"] !== undefined ? "control-plane" : "<none>",
      age(),
      o.status?.nodeInfo?.kubeletVersion ?? "v1.32.1",
    ]);
  } else if (k === "configmap") {
    header = ["NAME", "DATA", "AGE"];
    rows = objs.map((o) => [o.metadata.name, String(Object.keys(o.data ?? {}).length), age()]);
  } else if (k === "secret") {
    header = ["NAME", "TYPE", "DATA", "AGE"];
    rows = objs.map((o) => [o.metadata.name, o.type ?? "Opaque", String(Object.keys(o.data ?? {}).length), age()]);
  } else if (k === "serviceaccount" || k === "sa") {
    header = ["NAME", "SECRETS", "AGE"];
    rows = objs.map((o) => [o.metadata.name, "0", age()]);
  } else if (k === "ingress" || k === "ing") {
    header = ["NAME", "CLASS", "HOSTS", "ADDRESS", "PORTS", "AGE"];
    rows = objs.map((o) => {
      const hosts = (o.spec?.rules ?? []).map((r: any) => r.host).join(",");
      const ports = o.spec?.tls ? "80, 443" : "80";
      return [o.metadata.name, o.spec?.ingressClassName ?? "nginx", hosts || "*", "192.168.100.51", ports, age()];
    });
  } else if (k === "runtimeclass") {
    header = ["NAME", "HANDLER", "AGE"];
    rows = objs.map((o) => [o.metadata.name, o.handler ?? "", age()]);
  } else {
    header = ["NAME", "AGE"];
    rows = objs.map((o) => [o.metadata.name, age()]);
  }

  if (showNs) {
    header = ["NAMESPACE", ...header];
    rows = rows.map((r, i) => [objs[i].metadata.namespace ?? "default", ...r]);
  }

  return pad([header, ...rows]);
}
