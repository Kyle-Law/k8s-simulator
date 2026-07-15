import type { Question } from "./types";
import { newEnv, addHost, stubExact, stubRegex } from "./envHelpers";
import { put, ensureNamespace, get } from "../cluster/ClusterEngine";

const NS = "metadata-access";

function cnpAllowsMetadata(cnp: any): boolean {
  const denies = cnp?.spec?.egressDeny ?? [];
  const denied = denies.some(
    (d: any) =>
      (d.toCIDR ?? []).some((c: string) => c.startsWith("192.168.100.21")) &&
      (d.toPorts ?? []).some((tp: any) => (tp.ports ?? []).some((p: any) => String(p.port) === "9055")),
  );
  return !denied;
}

export const q13: Question = {
  id: "q13",
  title: "CiliumNetworkPolicy Metadata Server",
  prompt: `Solve this question on: ssh cks8930

There is a metadata service available at http://192.168.100.21:9055 on which nodes can
reach sensitive data. Access to this needs to be restricted from Pods.

In Namespace metadata-access create a CiliumNetworkPolicy named default to:
- Allow egress to 0.0.0.0/0
- Allow egress to Endpoints in the same Namespace
- Allow egress to Endpoints in the kube-system Namespace
- Deny egress to 192.168.100.21 on port 9055

There are existing plain Nginx Pods with open port 80 in the Namespace which can be used
for testing but need to remain unchanged. Perform simple connectivity tests like:
k -n metadata-access exec POD_NAME -- curl URL`,

  seed: () => {
    const env = newEnv();
    addHost(env, "cks8930", { isControlPlane: true });
    ensureNamespace(env.cluster, NS);
    put(env.cluster, {
      apiVersion: "v1",
      kind: "Pod",
      metadata: { name: "pod1-abcde", namespace: NS, labels: {} },
      spec: { containers: [{ name: "nginx", image: "nginx:1-alpine" }] },
      status: { phase: "Running", podIP: "10.244.1.254", _env: {}, _mounts: {} },
    });
    put(env.cluster, {
      apiVersion: "v1",
      kind: "Pod",
      metadata: { name: "pod2-fghij", namespace: NS, labels: {} },
      spec: { containers: [{ name: "nginx", image: "nginx:1-alpine" }] },
      status: { phase: "Running", podIP: "10.244.1.179", _env: {}, _mounts: {} },
    });

    env.stubs.push(
      stubRegex(/exec (-it )?(-n metadata-access )?pod1-abcde -- curl (http:\/\/)?192\.168\.100\.21:9055/, (_c, e) => {
        const cnp = get(e.cluster, "CiliumNetworkPolicy", NS, "default");
        return cnp && !cnpAllowsMetadata(cnp) ? "^C command terminated with exit code 130" : "metadata server";
      }),
    );
    env.stubs.push(stubRegex(/curl (http:\/\/)?192\.168\.100\.21:9099/, () => "other server"));
    env.stubs.push(
      stubRegex(/nslookup kubernetes\.default\.svc\.cluster\.local/, () =>
        "Server:         10.96.0.10\nAddress:        10.96.0.10:53\n\nName:   kubernetes.default.svc.cluster.local\nAddress: 10.96.0.1",
      ),
    );
    env.stubs.push(stubRegex(/curl google\.com/, () => "<HTML><HEAD>\n<TITLE>301 Moved</TITLE></HEAD>\n<BODY>\n<H1>301 Moved</H1>\n</BODY></HTML>"));
    env.stubs.push(stubExact("k -n metadata-access exec pod1-abcde -- curl 10.244.1.179", "Welcome to nginx!"));
    return env;
  },

  validate: (env) => {
    const cnp = get(env.cluster, "CiliumNetworkPolicy", NS, "default");
    if (!cnp) return { passed: false, message: 'CiliumNetworkPolicy "default" was not created in namespace metadata-access' };
    const missing: string[] = [];
    const egress = cnp.spec?.egress ?? [];
    if (!egress.some((e: any) => (e.toCIDR ?? []).includes("0.0.0.0/0"))) missing.push("egress must allow 0.0.0.0/0");
    if (!egress.some((e: any) => (e.toEndpoints ?? []).some((s: any) => Object.keys(s.matchLabels ?? {}).length === 0))) {
      missing.push("egress must allow Endpoints in the same namespace (toEndpoints: [{}])");
    }
    if (
      !egress.some((e: any) =>
        (e.toEndpoints ?? []).some((s: any) => s.matchLabels?.["io.kubernetes.pod.namespace"] === "kube-system"),
      )
    ) {
      missing.push("egress must allow Endpoints in kube-system namespace");
    }
    if (!cnpAllowsMetadata(cnp)) {
      // good: denial is present
    } else {
      missing.push("egressDeny must block 192.168.100.21 on port 9055");
    }
    return missing.length === 0
      ? { passed: true, message: "CiliumNetworkPolicy correctly restricts access to the metadata server." }
      : { passed: false, message: missing.join("; ") };
  },
};
