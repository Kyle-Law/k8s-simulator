import type { Question } from "./types";
import { newEnv, addHost, readFile, seedFile } from "./envHelpers";
import { put, ensureNamespace, list } from "../cluster/ClusterEngine";
import { parseAllDocs } from "../kubectl/yaml";

const FILE_PATH = "/opt/course/4/stream-multiplex.yaml";

const SEED_YAML = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: stream-multiplex
  namespace: team-coral
spec:
  replicas: 2
  selector:
    matchLabels:
      id: stream-multiplex
  template:
    metadata:
      labels:
        id: stream-multiplex
    spec:
      containers:
        - image: httpd:2-alpine
          name: httpd
          resources:
            requests:
              cpu: 20m
              memory: 20Mi
`;

export const q04: Question = {
  id: "q04",
  title: "ServiceAccount Token Expiration",
  prompt: `Configure Service Accounts for Pods

Solve this question on: ssh cks5608

Update file /opt/course/4/stream-multiplex.yaml with the following changes:

Pods should have annotation token-lifetime with value 1200
ServiceAccount stream-multiplex should be used
Disable automounting of ServiceAccount tokens
The ServiceAccount token should be mounted at /var/run/secrets/custom/ with an
expiration of 1200s

Create the Deployment and ensure it's running without errors.`,

  seed: () => {
    const env = newEnv();
    addHost(env, "cks5608", { isControlPlane: true });
    seedFile(env, "cks5608", FILE_PATH, SEED_YAML, "candidate");
    ensureNamespace(env.cluster, "team-coral");
    put(env.cluster, {
      apiVersion: "v1",
      kind: "ServiceAccount",
      metadata: { name: "stream-multiplex", namespace: "team-coral" },
    });
    put(env.cluster, {
      apiVersion: "v1",
      kind: "ServiceAccount",
      metadata: { name: "default", namespace: "team-coral" },
    });
    return env;
  },

  validate: (env) => {
    const yamlText = readFile(env, "cks5608", FILE_PATH);
    const missing: string[] = [];
    if (!yamlText) missing.push(`${FILE_PATH} does not exist`);
    else {
      try {
        const doc = parseAllDocs(yamlText)[0];
        const podSpec = doc?.spec?.template?.spec;
        const annotations = doc?.spec?.template?.metadata?.annotations ?? {};
        if (String(annotations["token-lifetime"]) !== "1200") missing.push('pod template missing annotation token-lifetime: "1200"');
        if (podSpec?.serviceAccountName !== "stream-multiplex") missing.push("spec.serviceAccountName must be stream-multiplex");
        if (podSpec?.automountServiceAccountToken !== false) missing.push("spec.automountServiceAccountToken must be false");
        const vol = (podSpec?.volumes ?? []).find((v: any) => v.projected?.sources?.some((s: any) => s.serviceAccountToken));
        const src = vol?.projected?.sources?.find((s: any) => s.serviceAccountToken)?.serviceAccountToken;
        if (!src || Number(src.expirationSeconds) !== 1200) missing.push("projected serviceAccountToken volume with expirationSeconds: 1200 is required");
        const container = (podSpec?.containers ?? [])[0];
        const mount = (container?.volumeMounts ?? []).find((m: any) => m.mountPath === "/var/run/secrets/custom" || m.mountPath === "/var/run/secrets/custom/");
        if (!mount || mount.name !== vol?.name) missing.push("container must mount the token volume at /var/run/secrets/custom");
      } catch {
        missing.push("file is not valid YAML");
      }
    }
    const deploy = env.cluster.objects["deployment/team-coral/stream-multiplex"];
    if (!deploy) missing.push("Deployment stream-multiplex was not created in the cluster (kubectl apply -f the file)");
    const pods = list(env.cluster, "Pod", "team-coral").filter((p) => p.metadata.labels?.["app.kubernetes.io/managed-by-deployment"] === "stream-multiplex");
    if (deploy && pods.length !== (deploy.spec?.replicas ?? 0)) missing.push("Deployment Pods are not all running");

    return missing.length === 0
      ? { passed: true, message: "Deployment configured and running correctly." }
      : { passed: false, message: missing.join("; ") };
  },
};
