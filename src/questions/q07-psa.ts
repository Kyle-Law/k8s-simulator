import type { Question } from "./types";
import { newEnv, addHost, readFile, seedFile, stubRegex } from "./envHelpers";
import { ensureNamespace, put } from "../cluster/ClusterEngine";
import { parseAllDocs } from "../kubectl/yaml";

const POD_PATH = "/opt/course/7/bad-pod.yaml";
const LOG_PATH = "/opt/course/7/bad-pod.log";

const BAD_POD_YAML = `apiVersion: v1
kind: Pod
metadata:
  name: bad-pod
  namespace: team-sepia
spec:
  containers:
    - name: nginx
      image: nginx:1-alpine
      securityContext:
        allowPrivilegeEscalation: true
`;

const WARNING_TEXT = `Warning: would violate PodSecurity "restricted:latest": allowPrivilegeEscalation != false (container "nginx" must set securityContext.allowPrivilegeEscalation=false), unrestricted capabilities (container "nginx" must set securityContext.capabilities.drop=["ALL"]), runAsNonRoot != true (pod or container "nginx" must set securityContext.runAsNonRoot=true), seccompProfile (pod or container "nginx" must set securityContext.seccompProfile.type to "RuntimeDefault" or "Localhost")`;

export const q07: Question = {
  id: "q07",
  title: "Pod Security Standard and Admission",
  prompt: `Solve this question on: ssh cks5608

Implement specific security policies in Namespace team-sepia.

Configure Pod Security Admission in mode audit for level baseline
Configure Pod Security Admission in mode warn for level restricted

Afterwards create the Pod from /opt/course/7/bad-pod.yaml and write any warnings or
errors into /opt/course/7/bad-pod.log`,

  seed: () => {
    const env = newEnv();
    addHost(env, "cks5608", { isControlPlane: true });
    ensureNamespace(env.cluster, "team-sepia");
    seedFile(env, "cks5608", POD_PATH, BAD_POD_YAML, "candidate");
    env.stubs.push(
      stubRegex(/apply.*bad-pod\.yaml|bad-pod\.yaml.*apply/, (_c, e) => {
        const ns = e.cluster.objects["namespace/_/team-sepia"];
        if (ns?.metadata.labels?.["pod-security.kubernetes.io/enforce"] === "restricted") {
          return `Error from server (Forbidden): error when creating "bad-pod.yaml": pods "bad-pod" is forbidden: violates PodSecurity "restricted:latest": allowPrivilegeEscalation != false, unrestricted capabilities, runAsNonRoot != true, seccompProfile`;
        }
        const doc = parseAllDocs(BAD_POD_YAML)[0];
        put(e.cluster, { ...doc, status: { phase: "Running", _env: {}, _mounts: {} } });
        if (ns?.metadata.labels?.["pod-security.kubernetes.io/warn"] === "restricted") {
          return `${WARNING_TEXT}\npod/bad-pod created`;
        }
        return "pod/bad-pod created";
      }),
    );
    return env;
  },

  validate: (env) => {
    const ns = env.cluster.objects["namespace/_/team-sepia"];
    const missing: string[] = [];
    if (ns?.metadata.labels?.["pod-security.kubernetes.io/audit"] !== "baseline") missing.push("namespace missing label pod-security.kubernetes.io/audit=baseline");
    if (ns?.metadata.labels?.["pod-security.kubernetes.io/warn"] !== "restricted") missing.push("namespace missing label pod-security.kubernetes.io/warn=restricted");
    const pod = env.cluster.objects["pod/team-sepia/bad-pod"];
    if (!pod) missing.push("Pod bad-pod was not created in team-sepia");
    const log = readFile(env, "cks5608", LOG_PATH);
    if (!log || !log.includes('would violate PodSecurity "restricted')) missing.push(`${LOG_PATH} must contain the PodSecurity warning text (redirect stderr: kubectl apply -f bad-pod.yaml 2> ${LOG_PATH})`);
    return missing.length === 0
      ? { passed: true, message: "Pod Security Admission configured and warning captured." }
      : { passed: false, message: missing.join("; ") };
  },
};
