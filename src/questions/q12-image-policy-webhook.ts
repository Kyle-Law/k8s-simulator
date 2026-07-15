import type { Question } from "./types";
import { newEnv, addHost, readFile, seedFile, stubRegex } from "./envHelpers";
import { put, ensureNamespace } from "../cluster/ClusterEngine";

const MANIFEST_PATH = "/etc/kubernetes/manifests/kube-apiserver.yaml";
const ADMISSION_CFG_PATH = "/opt/course/12/webhook/admission-config.yaml";
const WEBHOOK_YAML_PATH = "/opt/course/12/webhook/webhook.yaml";

const MANIFEST_BEFORE = `apiVersion: v1
kind: Pod
metadata:
  name: kube-apiserver
  namespace: kube-system
spec:
  containers:
  - command:
    - kube-apiserver
    - --advertise-address=192.168.100.31
    - --enable-admission-plugins=NodeRestriction
    - --client-ca-file=/etc/kubernetes/pki/ca.crt
    image: registry.k8s.io/kube-apiserver:v1.32.1
    name: kube-apiserver
    volumeMounts: []
  volumes: []
`;

export const q12: Question = {
  id: "q12",
  title: "ImagePolicyWebhook",
  prompt: `Admission Control in Kubernetes

Solve this question on: ssh cks4024

Team White created an ImagePolicyWebhook solution at /opt/course/12/webhook on cks4024
which needs to be enabled for the cluster. There is an existing and working
webhook-backend Service in Namespace team-white which will be the ImagePolicyWebhook
backend.

Create an AdmissionConfiguration at /opt/course/12/webhook/admission-config.yaml which
contains the following ImagePolicyWebhook configuration in the same file:

imagePolicy:
  kubeConfigFile: /etc/kubernetes/webhook/webhook.yaml
  allowTTL: 10
  denyTTL: 10
  retryBackoff: 20
  defaultAllow: true

Configure the apiserver to:
- Mount /opt/course/12/webhook at /etc/kubernetes/webhook
- Use the AdmissionConfiguration at path /etc/kubernetes/webhook/admission-config.yaml
- Enable the ImagePolicyWebhook admission plugin

As result the ImagePolicyWebhook backend should prevent container images containing
danger-danger from being used, any other image should still work.

Create a backup of /etc/kubernetes/manifests/kube-apiserver.yaml outside of
/etc/kubernetes/manifests so you can revert back in case of issues.
Use sudo -i to become root which may be required for this question.`,

  seed: () => {
    const env = newEnv();
    addHost(env, "cks4024", { isControlPlane: true });
    seedFile(env, "cks4024", MANIFEST_PATH, MANIFEST_BEFORE, "root");
    seedFile(
      env,
      "cks4024",
      WEBHOOK_YAML_PATH,
      `apiVersion: v1\nclusters:\n- cluster:\n    certificate-authority: /etc/kubernetes/webhook/webhook-backend.crt\n    server: https://10.111.10.111\n  name: webhook\ncontexts:\n- context:\n    cluster: webhook\n    user: webhook-backend.team-white.svc\n  name: webhook\ncurrent-context: webhook\nkind: Config\n`,
      "candidate",
    );
    ensureNamespace(env.cluster, "team-white");
    put(env.cluster, {
      apiVersion: "v1",
      kind: "Service",
      metadata: { name: "webhook-backend", namespace: "team-white" },
      spec: { clusterIP: "10.111.10.111", ports: [{ port: 443, protocol: "TCP" }] },
    });

    const webhookEnabled = () => {
      const manifest = readFile(env, "cks4024", MANIFEST_PATH) ?? "";
      const cfg = readFile(env, "cks4024", ADMISSION_CFG_PATH) ?? "";
      return (
        manifest.includes("ImagePolicyWebhook") &&
        manifest.includes("--admission-control-config-file=/etc/kubernetes/webhook/admission-config.yaml") &&
        manifest.includes("/etc/kubernetes/webhook") &&
        cfg.includes("imagePolicy")
      );
    };
    env.stubs.push(
      stubRegex(/^k(ubectl)?\s+run\s+\S+\s+--image=\S*danger-danger/, () =>
        webhookEnabled()
          ? `Error from server (Forbidden): pods "test1" is forbidden: image policy webhook backend denied one or more images: Images containing danger-danger are not allowed`
          : `pod/test1 created`,
      ),
    );
    return env;
  },

  validate: (env) => {
    const manifest = readFile(env, "cks4024", MANIFEST_PATH) ?? "";
    const cfg = readFile(env, "cks4024", ADMISSION_CFG_PATH) ?? "";
    const missing: string[] = [];
    if (!cfg.includes("kubeConfigFile: /etc/kubernetes/webhook/webhook.yaml") || !cfg.includes("defaultAllow: true")) {
      missing.push(`${ADMISSION_CFG_PATH} must contain the required ImagePolicyWebhook AdmissionConfiguration`);
    }
    if (!/ImagePolicyWebhook/.test(manifest)) missing.push("apiserver manifest must enable the ImagePolicyWebhook admission plugin");
    if (!manifest.includes("--admission-control-config-file=/etc/kubernetes/webhook/admission-config.yaml")) {
      missing.push("apiserver manifest must set --admission-control-config-file=/etc/kubernetes/webhook/admission-config.yaml");
    }
    if (!manifest.includes("/etc/kubernetes/webhook") || !manifest.includes("/opt/course/12/webhook")) {
      missing.push("apiserver manifest must mount /opt/course/12/webhook at /etc/kubernetes/webhook");
    }
    return missing.length === 0
      ? { passed: true, message: "ImagePolicyWebhook enabled correctly." }
      : { passed: false, message: missing.join("; ") };
  },
};
