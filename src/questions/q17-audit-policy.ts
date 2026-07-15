import type { Question } from "./types";
import { newEnv, addHost, readFile, seedFile, stubExact } from "./envHelpers";

const MANIFEST_PATH = "/etc/kubernetes/manifests/kube-apiserver.yaml";
const POLICY_PATH = "/etc/kubernetes/audit/policy.yaml";
const LOG_PATH = "/etc/kubernetes/audit/logs/audit.log";

const MANIFEST_BEFORE = `apiVersion: v1
kind: Pod
metadata:
  name: kube-apiserver
  namespace: kube-system
spec:
  containers:
  - command:
    - kube-apiserver
    - --audit-policy-file=/etc/kubernetes/audit/policy.yaml
    - --audit-log-path=/etc/kubernetes/audit/logs/audit.log
    - --audit-log-maxsize=5
    - --audit-log-maxbackup=2
    image: registry.k8s.io/kube-apiserver:v1.32.1
    name: kube-apiserver
`;

const POLICY_BEFORE = `apiVersion: audit.k8s.io/v1
kind: Policy
rules:
- level: Metadata
`;

const OLD_LOG_ENTRY = `{"kind":"Event","apiVersion":"audit.k8s.io/v1","level":"Metadata","auditID":"stale-0001","stage":"ResponseComplete","requestURI":"/api/v1/pods","verb":"list","user":{"username":"system:kube-scheduler","groups":["system:authenticated"]},"objectRef":{"resource":"pods"}}`;

function backupIsOne(manifest: string): boolean {
  return /--audit-log-maxbackup=1\b/.test(manifest);
}

function policyIsCorrect(policy: string): boolean {
  return (
    /level:\s*Metadata/.test(policy) &&
    /resources:\s*\["?secrets"?\]/.test(policy.replace(/\n/g, " ")) &&
    /level:\s*RequestResponse/.test(policy) &&
    /system:nodes/.test(policy)
  );
}

export const q17: Question = {
  id: "q17",
  title: "Audit Log Policy",
  prompt: `Auditing

Solve this question on: ssh cks3477

Audit Logging has been enabled in the cluster with an Audit Policy located at
/etc/kubernetes/audit/policy.yaml on cks3477.

Change the configuration so that only one backup of the logs is stored.

Alter the Policy in a way that it only stores logs:
- From Secret resources, level Metadata
- From "system:nodes" userGroups, level RequestResponse

After you update the Policy make sure to empty the log file so it only contains entries
according to your changes, like using echo > /etc/kubernetes/audit/logs/audit.log.

You can use yq to render JSON more readable, like cat data.json | yq -p json -o json
Use sudo -i to become root which may be required for this question.`,

  seed: () => {
    const env = newEnv();
    addHost(env, "cks3477", { isControlPlane: true });
    seedFile(env, "cks3477", MANIFEST_PATH, MANIFEST_BEFORE, "root");
    seedFile(env, "cks3477", POLICY_PATH, POLICY_BEFORE, "root");
    seedFile(env, "cks3477", LOG_PATH, Array.from({ length: 20 }, () => OLD_LOG_ENTRY).join("\n"), "root");

    env.stubs.push(stubExact("cat /etc/kubernetes/audit/logs/audit.log | tail | yq -p json -o json", () => "(rendered audit entries)"));
    return env;
  },

  validate: (env) => {
    const missing: string[] = [];
    const manifest = readFile(env, "cks3477", MANIFEST_PATH) ?? "";
    if (!backupIsOne(manifest)) missing.push("apiserver manifest must set --audit-log-maxbackup=1");
    const policy = readFile(env, "cks3477", POLICY_PATH) ?? "";
    if (!policyIsCorrect(policy)) {
      missing.push("audit policy must log Secrets at Metadata level and system:nodes userGroup at RequestResponse level (everything else unlogged)");
    }
    const log = readFile(env, "cks3477", LOG_PATH) ?? "";
    if (log.includes("stale-0001")) missing.push("audit.log must be emptied after applying the new policy (echo > audit.log)");
    return missing.length === 0
      ? { passed: true, message: "Audit policy and log rotation configured correctly." }
      : { passed: false, message: missing.join("; ") };
  },
};
