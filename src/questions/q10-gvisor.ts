import type { Question } from "./types";
import { newEnv, addHost, readFile, stubExact } from "./envHelpers";
import { get, put, ensureNamespace } from "../cluster/ClusterEngine";

const DMESG_PATH = "/opt/course/10/gvisor-test-dmesg";

export const q10: Question = {
  id: "q10",
  title: "Container Runtime Sandbox gVisor",
  prompt: `Runtime Class

Solve this question on: ssh cks7262 (worker: ssh cks7262-node1 from cks7262)

Team purple wants to run some of their workloads more securely. Worker node
cks7262-node1 is already configured so that containerd supports the runsc/gvisor
runtime.

Create a RuntimeClass named gvisor with handler runsc

Create a Pod that uses the RuntimeClass. The Pod should be in Namespace team-purple,
named gvisor-test and of image nginx:1-alpine

Ensure the Pod only ever runs on a node named cks7262-node1

Write the output of the dmesg command of the successfully started Pod into
/opt/course/10/gvisor-test-dmesg on cks7262`,

  seed: () => {
    const env = newEnv();
    addHost(env, "cks7262", { isControlPlane: true });
    addHost(env, "cks7262-node1", { kubectlAccess: false, reachableFrom: ["cks7262"] });
    ensureNamespace(env.cluster, "team-purple");
    put(env.cluster, { apiVersion: "v1", kind: "Node", metadata: { name: "cks7262-node1", labels: {} } });

    env.stubs.push(stubExact("runsc --version", "runsc version release-20240820.0\nspec: 1.1.0-rc.1"));
    env.stubs.push(
      stubExact(
        "cat /etc/containerd/config.toml | grep runsc",
        '[plugins."io.containerd.grpc.v1.cri".containerd.runtimes.runsc]\n  runtime_type = "io.containerd.runsc.v1"',
      ),
    );
    return env;
  },

  validate: (env) => {
    const missing: string[] = [];
    const rc = get(env.cluster, "RuntimeClass", undefined, "gvisor");
    if (!rc || rc.handler !== "runsc") missing.push('RuntimeClass "gvisor" with handler "runsc" is required');
    const pod = env.cluster.objects["pod/team-purple/gvisor-test"];
    if (!pod) missing.push("Pod gvisor-test was not created in team-purple");
    else {
      if (pod.spec?.runtimeClassName !== "gvisor") missing.push("Pod must set spec.runtimeClassName: gvisor");
      const pinned = pod.spec?.nodeName === "cks7262-node1" || pod.spec?.nodeSelector?.["kubernetes.io/hostname"] === "cks7262-node1";
      if (!pinned) missing.push("Pod must be pinned to node cks7262-node1 (spec.nodeName or nodeSelector kubernetes.io/hostname)");
      if (pod.spec?.containers?.[0]?.image !== "nginx:1-alpine") missing.push("Pod container image must be nginx:1-alpine");
    }
    const dmesg = readFile(env, "cks7262", DMESG_PATH);
    if (!dmesg || !dmesg.includes("Starting gVisor")) missing.push(`${DMESG_PATH} must contain the gVisor dmesg output (kubectl exec gvisor-test -- dmesg)`);
    return missing.length === 0
      ? { passed: true, message: "gVisor RuntimeClass and Pod configured correctly." }
      : { passed: false, message: missing.join("; ") };
  },
};
