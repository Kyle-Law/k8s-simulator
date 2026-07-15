import type { Question } from "./types";
import { newEnv, addHost, readFile, seedFile, stubRegex } from "./envHelpers";
import { put, ensureNamespace, get, list } from "../cluster/ClusterEngine";

const EC_PATH = "/etc/kubernetes/etcd/ec.yaml";
const MANIFEST_PATH = "/etc/kubernetes/manifests/kube-apiserver.yaml";
const PASSWORD_PATH = "/opt/course/14/password.txt";
const NS = "team-magenta";
const PASSWORD = "wHaTaSeCuRePaSs!";
const RECREATED_KEY = "__secrets_recreated";

const EC_YAML = `apiVersion: apiserver.config.k8s.io/v1
kind: EncryptionConfiguration
resources:
  - resources:
      - secrets
    providers:
      - aesgcm:
          keys:
            - name: key1
              secret: d0hhVGFTZUN1UmVQYVNzIQ==
      - identity: {}
`;

const MANIFEST_BEFORE = `apiVersion: v1
kind: Pod
metadata:
  name: kube-apiserver
  namespace: kube-system
spec:
  containers:
  - command:
    - kube-apiserver
    - --advertise-address=192.168.100.21
    - --client-ca-file=/etc/kubernetes/pki/ca.crt
    image: registry.k8s.io/kube-apiserver:v1.32.1
    name: kube-apiserver
`;

function encryptionConfigured(manifest: string): boolean {
  return manifest.includes("--encryption-provider-config=/etc/kubernetes/etcd/ec.yaml") && manifest.includes("/etc/kubernetes/etcd");
}

export const q14: Question = {
  id: "q14",
  title: "ETCD Secret Encryption",
  prompt: `Encrypting Confidential Data at Rest

Solve this question on: ssh cks7262

An internal security audit requires to have secrets in the cluster encrypted. The team
already created the needed EncryptionConfiguration at /etc/kubernetes/etcd/ec.yaml.

Write the non-encoded password that the aesgcm provider of that EncryptionConfiguration
uses into /opt/course/14/password.txt

The Apiserver should mount /etc/kubernetes/etcd on the host to /etc/kubernetes/etcd
inside the container

The Apiserver should use the EncryptionConfiguration from /etc/kubernetes/etcd/ec.yaml
inside the container

All Secrets in Namespace team-magenta should be stored encrypted in ETCD`,

  seed: () => {
    const env = newEnv();
    addHost(env, "cks7262", { isControlPlane: true });
    seedFile(env, "cks7262", EC_PATH, EC_YAML, "root");
    seedFile(env, "cks7262", MANIFEST_PATH, MANIFEST_BEFORE, "root");
    ensureNamespace(env.cluster, NS);
    for (const n of ["proxy-01", "proxy-02", "proxy-03"]) {
      put(env.cluster, {
        apiVersion: "v1",
        kind: "Secret",
        metadata: { name: n, namespace: NS },
        data: { token: btoa("686501a5") },
      });
    }
    env.vars[RECREATED_KEY] = "false";

    env.stubs.push(
      stubRegex(/get secrets -o json \| k(ubectl)? replace -f -/, (_c, e) => {
        e.vars[RECREATED_KEY] = "true";
        const secrets = list(e.cluster, "Secret", NS);
        return secrets.map((s) => `secret/${s.metadata.name} replaced`).join("\n");
      }),
    );
    env.stubs.push(
      stubRegex(/etcdctl.*get \/registry\/secrets\/team-magenta\/proxy-01/, (_c, e) => {
        const manifest = readFile(e, "cks7262", MANIFEST_PATH) ?? "";
        const encrypted = encryptionConfigured(manifest) && e.vars[RECREATED_KEY] === "true";
        return encrypted
          ? "/registry/secrets/team-magenta/proxy-01\nk8s:enc:aesgcm:v1:key1:\\x93\\xb1\\xf2... (binary garbage)"
          : '/registry/secrets/team-magenta/proxy-01\nk8s\x00\n\nv1Secret\nproxy-01\n"team-magenta"...token686501a5...';
      }),
    );
    return env;
  },

  validate: (env) => {
    const missing: string[] = [];
    const pw = readFile(env, "cks7262", PASSWORD_PATH);
    if (pw?.trim() !== PASSWORD) missing.push(`${PASSWORD_PATH} must contain the decoded password "${PASSWORD}"`);
    const manifest = readFile(env, "cks7262", MANIFEST_PATH) ?? "";
    if (!encryptionConfigured(manifest)) missing.push("apiserver manifest must set --encryption-provider-config and mount /etc/kubernetes/etcd");
    if (env.vars[RECREATED_KEY] !== "true") missing.push("Secrets in team-magenta must be re-saved (kubectl get secrets -o json | kubectl replace -f -) after enabling encryption");
    const s = get(env.cluster, "Secret", NS, "proxy-01");
    if (!s || atob(s.data?.token ?? "") !== "686501a5") missing.push("Secret proxy-01 token value must remain unchanged (686501a5)");
    return missing.length === 0
      ? { passed: true, message: "Secrets are now encrypted at rest." }
      : { passed: false, message: missing.join("; ") };
  },
};
