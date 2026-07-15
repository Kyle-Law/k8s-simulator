import type { Question } from "./types";
import { newEnv, addHost, readFile, seedFile, stubRegex } from "./envHelpers";

const CM_MANIFEST = "/etc/kubernetes/manifests/kube-controller-manager.yaml";
const ETCD_DIR_META = "__etcd_owner";
const KUBELET_CONFIG = "/var/lib/kubelet/config.yaml";
const KUBELET_MODE = "__kubelet_config_mode";

const CM_BEFORE = `apiVersion: v1
kind: Pod
metadata:
  name: kube-controller-manager
  namespace: kube-system
spec:
  containers:
  - command:
    - kube-controller-manager
    - --allocate-node-cidrs=true
    - --authentication-kubeconfig=/etc/kubernetes/controller-manager.conf
    - --bind-address=127.0.0.1
    - --client-ca-file=/etc/kubernetes/pki/ca.crt
    - --cluster-cidr=10.244.0.0/16
    image: registry.k8s.io/kube-controller-manager:v1.32.1
    name: kube-controller-manager
`;

function hasProfilingFalse(manifest: string): boolean {
  return /--profiling=false/.test(manifest);
}

export const q05: Question = {
  id: "q05",
  title: "CIS Benchmark",
  prompt: `Securing a Cluster

Solve this question on: ssh cks7262 (worker: ssh cks7262-node1 from cks7262)

You're asked to evaluate specific settings of the cluster against the CIS Benchmark
recommendations. Use the kube-bench tool which is already installed on the nodes.

On the controlplane node ensure (correct if necessary) that the CIS recommendations are
set for:
- The --profiling argument of the kube-controller-manager
- The ownership of directory /var/lib/etcd

On the worker node ensure (correct if necessary) that the CIS recommendations are set for:
- The permissions of the kubelet configuration /var/lib/kubelet/config.yaml
- The --client-ca-file argument of the kubelet

Use sudo -i to become root which may be required for this question.`,

  seed: () => {
    const env = newEnv();
    addHost(env, "cks7262", { isControlPlane: true });
    addHost(env, "cks7262-node1", { kubectlAccess: false, reachableFrom: ["cks7262"] });
    seedFile(env, "cks7262", CM_MANIFEST, CM_BEFORE, "root");
    seedFile(env, "cks7262-node1", KUBELET_CONFIG, "authentication:\n  x509:\n    clientCAFile: /etc/kubernetes/pki/ca.crt\n", "root");
    env.vars[ETCD_DIR_META] = "root:root";
    env.vars[KUBELET_MODE] = "777";

    env.stubs.push(
      stubRegex(/^chown\s+etcd:etcd\s+\/var\/lib\/etcd$/, (_c, e) => {
        e.vars[ETCD_DIR_META] = "etcd:etcd";
        return "";
      }),
    );
    env.stubs.push(
      stubRegex(/^chmod\s+600\s+\/var\/lib\/kubelet\/config\.yaml$/, (_c, e) => {
        e.vars[KUBELET_MODE] = "600";
        return "";
      }),
    );
    env.stubs.push(
      stubRegex(/^ls\s+-lh\s+\/var\/lib\s*\|\s*grep\s+etcd$/, (_c, e) =>
        `drwx------  3 ${e.vars[ETCD_DIR_META].replace(":", " ")} 4.0K Jan 1 00:00 etcd`,
      ),
    );
    env.stubs.push(stubRegex(/^stat\s+-c\s+%U:%G\s+\/var\/lib\/etcd$/, (_c, e) => e.vars[ETCD_DIR_META]));
    env.stubs.push(stubRegex(/^stat\s+-c\s+%a\s+\/var\/lib\/kubelet\/config\.yaml$/, (_c, e) => e.vars[KUBELET_MODE]));
    env.stubs.push(
      stubRegex(/kube-bench run --targets=master/, (cmdline, e) => {
        const manifest = readFile(e, "cks7262", CM_MANIFEST) ?? "";
        const profilingOk = hasProfilingFalse(manifest);
        const etcdOk = e.vars[ETCD_DIR_META] === "etcd:etcd";
        if (cmdline.includes("1.3.2")) return profilingOk ? "[PASS] 1.3.2 Ensure that the --profiling argument is set to false (Automated)" : "[FAIL] 1.3.2 Ensure that the --profiling argument is set to false (Automated)";
        if (cmdline.includes("1.1.12")) return etcdOk ? "[PASS] 1.1.12 Ensure that the etcd data directory ownership is set to etcd:etcd (Automated)" : "[FAIL] 1.1.12 Ensure that the etcd data directory ownership is set to etcd:etcd (Automated)";
        const fails = (profilingOk ? 0 : 1) + (etcdOk ? 0 : 1);
        return `== Summary master ==\n${39 + (2 - fails)} checks PASS\n${fails} checks FAIL\n10 checks WARN\n0 checks INFO`;
      }),
    );
    env.stubs.push(
      stubRegex(/kube-bench run --targets=node/, (cmdline, e) => {
        const modeOk = e.vars[KUBELET_MODE] === "600";
        if (cmdline.includes("4.1.9")) return modeOk ? "[PASS] 4.1.9 Ensure that the kubelet.conf file permissions are set to 600 or more restrictive (Automated)" : "[FAIL] 4.1.9 Ensure that the kubelet.conf file permissions are set to 600 or more restrictive (Automated)";
        if (cmdline.includes("client-ca-file")) return "[PASS] 4.2.3 Ensure that the --client-ca-file argument is set as appropriate (Automated)";
        const fails = modeOk ? 0 : 1;
        return `== Summary node ==\n${16 + (1 - fails)} checks PASS\n${fails + 1} checks FAIL\n6 checks WARN\n0 checks INFO`;
      }),
    );
    env.stubs.push(stubRegex(/^ps -ef \| grep kubelet$/, () => "root  1234  1  0 09:00 ?  00:01:00 /usr/bin/kubelet --config=/var/lib/kubelet/config.yaml --client-ca-file=/etc/kubernetes/pki/ca.crt"));
    return env;
  },

  validate: (env) => {
    const manifest = readFile(env, "cks7262", CM_MANIFEST) ?? "";
    const missing: string[] = [];
    if (!hasProfilingFalse(manifest)) missing.push("kube-controller-manager manifest must set --profiling=false");
    if (env.vars[ETCD_DIR_META] !== "etcd:etcd") missing.push("/var/lib/etcd must be owned by etcd:etcd");
    if (env.vars[KUBELET_MODE] !== "600") missing.push("/var/lib/kubelet/config.yaml must have mode 600");
    const kubeletConfig = readFile(env, "cks7262-node1", KUBELET_CONFIG) ?? "";
    if (!kubeletConfig.includes("clientCAFile: /etc/kubernetes/pki/ca.crt")) missing.push("kubelet clientCAFile must remain set to /etc/kubernetes/pki/ca.crt");
    return missing.length === 0
      ? { passed: true, message: "All CIS Benchmark recommendations satisfied." }
      : { passed: false, message: missing.join("; ") };
  },
};
