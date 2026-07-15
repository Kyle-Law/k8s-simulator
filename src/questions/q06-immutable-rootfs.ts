import type { Question } from "./types";
import { newEnv, addHost, readFile, seedFile } from "./envHelpers";
import { put, ensureNamespace, reconcile } from "../cluster/ClusterEngine";
import { parseAllDocs } from "../kubectl/yaml";

const ORIG_PATH = "/opt/course/6/immutable-deployment.yaml";
const NEW_PATH = "/opt/course/6/immutable-deployment-new.yaml";

const SEED_YAML = `apiVersion: apps/v1
kind: Deployment
metadata:
  namespace: team-purple
  name: immutable-deployment
  labels:
    app: immutable-deployment
spec:
  replicas: 1
  selector:
    matchLabels:
      app: immutable-deployment
  template:
    metadata:
      labels:
        app: immutable-deployment
    spec:
      containers:
      - image: busybox:1
        command: ['sh', '-c', 'tail -f /dev/null']
        imagePullPolicy: IfNotPresent
        name: busybox
      restartPolicy: Always
`;

export const q06: Question = {
  id: "q06",
  title: "Immutable Root FileSystem",
  prompt: `Configure a Security Context

Solve this question on: ssh cks2546

The Deployment immutable-deployment in Namespace team-purple should run immutable, it's
created from file /opt/course/6/immutable-deployment.yaml on cks2546. Even after a
successful break-in, it shouldn't be possible for an attacker to modify the filesystem
of the running container.

Modify the Deployment in a way that no processes inside the container can modify the
local filesystem, only /tmp directory should be writable. Don't modify the Docker image.

Save the updated YAML under /opt/course/6/immutable-deployment-new.yaml on cks2546 and
update the running Deployment.`,

  seed: () => {
    const env = newEnv();
    addHost(env, "cks2546", { isControlPlane: true });
    seedFile(env, "cks2546", ORIG_PATH, SEED_YAML, "candidate");
    ensureNamespace(env.cluster, "team-purple");
    const doc = parseAllDocs(SEED_YAML)[0];
    put(env.cluster, doc);
    reconcile(env.cluster);
    return env;
  },

  validate: (env) => {
    const yamlText = readFile(env, "cks2546", NEW_PATH);
    const missing: string[] = [];
    if (!yamlText) {
      return { passed: false, message: `${NEW_PATH} does not exist` };
    }
    let container: any;
    try {
      const doc = parseAllDocs(yamlText)[0];
      container = (doc?.spec?.template?.spec?.containers ?? [])[0];
      if (!container?.securityContext?.readOnlyRootFilesystem) missing.push("container must set securityContext.readOnlyRootFilesystem: true");
      const mount = (container?.volumeMounts ?? []).find((m: any) => m.mountPath === "/tmp");
      if (!mount) missing.push("container must mount a volume at /tmp");
      const vol = (doc?.spec?.template?.spec?.volumes ?? []).find((v: any) => v.name === mount?.name);
      if (!vol?.emptyDir) missing.push("an emptyDir volume backing the /tmp mount is required");
    } catch {
      missing.push("file is not valid YAML");
    }

    const deploy = env.cluster.objects["deployment/team-purple/immutable-deployment"];
    const liveContainer = deploy?.spec?.template?.spec?.containers?.[0];
    if (!liveContainer?.securityContext?.readOnlyRootFilesystem) {
      missing.push("the running Deployment does not reflect the readOnlyRootFilesystem change (re-apply immutable-deployment-new.yaml)");
    }

    return missing.length === 0
      ? { passed: true, message: "Deployment is now immutable except for /tmp." }
      : { passed: false, message: missing.join("; ") };
  },
};
