import type { Question } from "./types";
import { newEnv, addHost, readFile, seedFile, stubRegex, stubExact } from "./envHelpers";
import { put, ensureNamespace } from "../cluster/ClusterEngine";

const MANIFEST_PATH = "/etc/kubernetes/manifests/kube-apiserver.yaml";

const MANIFEST_BEFORE = `apiVersion: v1
kind: Pod
metadata:
  annotations:
    kubeadm.kubernetes.io/kube-apiserver.advertise-address.endpoint: 192.168.100.31:6443
  labels:
    component: kube-apiserver
    tier: control-plane
  name: kube-apiserver
  namespace: kube-system
spec:
  containers:
  - command:
    - kube-apiserver
    - --advertise-address=192.168.100.11
    - --allow-privileged=true
    - --authorization-mode=Node,RBAC
    - --client-ca-file=/etc/kubernetes/pki/ca.crt
    - --enable-admission-plugins=NodeRestriction
    - --enable-bootstrap-token-auth=true
    - --etcd-cafile=/etc/kubernetes/pki/etcd/ca.crt
    - --etcd-certfile=/etc/kubernetes/pki/apiserver-etcd-client.crt
    - --etcd-keyfile=/etc/kubernetes/pki/apiserver-etcd-client.key
    - --etcd-servers=https://127.0.0.1:2379
    - --kubelet-client-certificate=/etc/kubernetes/pki/apiserver-kubelet-client.crt
    - --kubelet-client-key=/etc/kubernetes/pki/apiserver-kubelet-client.key
    - --kubelet-preferred-address-types=InternalIP,ExternalIP,Hostname
    - --kubernetes-service-node-port=31000
    - --proxy-client-cert-file=/etc/kubernetes/pki/front-proxy-client.crt
    - --proxy-client-key-file=/etc/kubernetes/pki/front-proxy-client.key
    image: registry.k8s.io/kube-apiserver:v1.32.1
    name: kube-apiserver
`;

function hasActiveNodePortFlag(manifest: string): boolean {
  return /^\s*-\s*--kubernetes-service-node-port=\d+/m.test(manifest);
}

export const q03: Question = {
  id: "q03",
  title: "Apiserver Security",
  prompt: `Controlling Access to the Kubernetes API

Solve this question on: ssh cks8930

You received a list from the DevSecOps team which performed a security investigation of
the cluster. The list states the following about the apiserver setup:

Accessible through a NodePort Service

Change the apiserver setup so that:

Only accessible through a ClusterIP Service

Use sudo -i to become root which may be required for this question.`,

  seed: () => {
    const env = newEnv();
    addHost(env, "cks8930", { isControlPlane: true });
    seedFile(env, "cks8930", MANIFEST_PATH, MANIFEST_BEFORE, "root");
    ensureNamespace(env.cluster, "default");
    put(env.cluster, {
      apiVersion: "v1",
      kind: "Service",
      metadata: { name: "kubernetes", namespace: "default" },
      spec: { type: "NodePort", clusterIP: "10.96.0.1", ports: [{ port: 443, nodePort: 31000, protocol: "TCP" }] },
    });

    env.stubs.push(
      stubExact(
        "ps aux | grep kube-apiserver",
        () =>
          `root       27622  7.4 15.3 1105924 311788 ?      Ssl  10:31  11:03 kube-apiserver --advertise-address=192.168.100.11${
            hasActiveNodePortFlag(readFile(env, "cks8930", MANIFEST_PATH) ?? "") ? " --kubernetes-service-node-port=31000" : ""
          } --authorization-mode=Node,RBAC ...`,
      ),
    );
    env.stubs.push(
      stubRegex(/^k(ubectl)?\s+(-n\s+default\s+)?delete\s+svc(ice)?\s+kubernetes$/, (_c, e) => {
        const manifest = readFile(e, "cks8930", MANIFEST_PATH) ?? "";
        const nodePort = hasActiveNodePortFlag(manifest);
        put(e.cluster, {
          apiVersion: "v1",
          kind: "Service",
          metadata: { name: "kubernetes", namespace: "default" },
          spec: nodePort
            ? { type: "NodePort", clusterIP: "10.96.0.1", ports: [{ port: 443, nodePort: 31000, protocol: "TCP" }] }
            : { type: "ClusterIP", clusterIP: "10.96.0.1", ports: [{ port: 443, protocol: "TCP" }] },
        });
        return "service/kubernetes deleted\nservice/kubernetes created";
      }),
    );
    return env;
  },

  validate: (env) => {
    const manifest = readFile(env, "cks8930", MANIFEST_PATH) ?? "";
    const flagRemoved = !hasActiveNodePortFlag(manifest);
    const svc = env.cluster.objects["service/default/kubernetes"];
    const svcOk = svc?.spec?.type === "ClusterIP";
    const missing: string[] = [];
    if (!flagRemoved) missing.push("kube-apiserver manifest still sets --kubernetes-service-node-port");
    if (!svcOk) missing.push('Service "kubernetes" in default namespace is not ClusterIP (delete+recreate it after editing the manifest)');
    return missing.length === 0
      ? { passed: true, message: "Apiserver is now only reachable via ClusterIP." }
      : { passed: false, message: missing.join("; ") };
  },
};
