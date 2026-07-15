import type { Question } from "./types";
import { newEnv, addHost, readFile, seedFile, stubExact, stubRegex } from "./envHelpers";
import { get, put, list } from "../cluster/ClusterEngine";

const PROFILE_SRC = "/opt/course/9/profile";
const PROFILE_INSTALLED = "/etc/apparmor.d/very-secure";
const LOGS_PATH = "/opt/course/9/logs";

const PROFILE_CONTENT = `#include <tunables/global>

profile very-secure flags=(attach_disconnected) {
  #include <abstractions/base>

  file,

  # Deny all file writes.
  deny /** w,
}
`;

const CRASH_LOGS = `/docker-entrypoint.sh: 13: /docker-entrypoint.sh: cannot create /dev/null: Permission denied
/docker-entrypoint.sh: No files found in /docker-entrypoint.d/, skipping configuration
2024/09/07 16:19:08 [emerg] 1#1: mkdir() "/var/cache/nginx/client_temp" failed (13: Permission denied)
nginx: [emerg] mkdir() "/var/cache/nginx/client_temp" failed (13: Permission denied)`;

export const q09: Question = {
  id: "q09",
  title: "AppArmor Profile",
  prompt: `Solve this question on: ssh cks7262 (worker: ssh cks7262-node1 from cks7262)

Some containers need to run more secure and restricted. There is an existing AppArmor
profile located at /opt/course/9/profile on cks7262 for this.

Install the AppArmor profile on node cks7262-node1.

Add label security=apparmor to the node

Create a Deployment named apparmor in Namespace default with:
- One replica of image nginx:1-alpine
- NodeSelector for security=apparmor
- Single container named c1 with the AppArmor profile enabled only for this container

The Pod might not run properly with the profile enabled. Write the logs of the Pod into
/opt/course/9/logs on cks7262 so another team can work on getting the application running.

Use sudo -i to become root which may be required for this question.`,

  seed: () => {
    const env = newEnv();
    addHost(env, "cks7262", { isControlPlane: true });
    addHost(env, "cks7262-node1", { kubectlAccess: false, reachableFrom: ["cks7262"] });
    seedFile(env, "cks7262", PROFILE_SRC, PROFILE_CONTENT, "candidate");
    put(env.cluster, {
      apiVersion: "v1",
      kind: "Node",
      metadata: { name: "cks7262", labels: { "node-role.kubernetes.io/control-plane": "" } },
    });
    put(env.cluster, { apiVersion: "v1", kind: "Node", metadata: { name: "cks7262-node1", labels: {} } });

    env.stubs.push(
      stubRegex(/^scp .*profile cks7262-node1:/, (_c, e) => {
        seedFile(e, "cks7262-node1", "/root/profile", PROFILE_CONTENT, "root");
        return "profile   100%  200   1.0KB/s";
      }),
    );
    env.stubs.push(
      stubRegex(/apparmor_parser -q .*profile/, (_c, e) => {
        seedFile(e, "cks7262-node1", PROFILE_INSTALLED, PROFILE_CONTENT, "root");
        return "";
      }),
    );
    env.stubs.push(
      stubExact("apparmor_status", (e) => {
        const installed = readFile(e, "cks7262-node1", PROFILE_INSTALLED) !== undefined;
        return [
          "apparmor module is loaded.",
          `${installed ? 7 : 6} profiles are loaded.`,
          `${installed ? 2 : 1} profiles are in enforce mode.`,
          "   cri-containerd.apparmor.d",
          ...(installed ? ["   very-secure"] : []),
        ].join("\n");
      }),
    );
    env.stubs.push(
      stubRegex(/^k(ubectl)?\s+logs\s+apparmor-\S+/, (_c, e) => {
        const deploy = e.cluster.objects["deployment/default/apparmor"];
        const ap = deploy?.spec?.template?.spec?.containers?.[0]?.securityContext?.appArmorProfile;
        return ap?.type === "Localhost" && ap?.localhostProfile === "very-secure" ? CRASH_LOGS : "";
      }),
    );
    env.stubs.push(
      stubRegex(/^k(ubectl)?\s+get\s+pod\s+-owide\s*\|\s*grep\s+apparmor$/, (_c, e) => {
        const pods = list(e.cluster, "Pod", "default").filter((p) => p.metadata.labels?.["app.kubernetes.io/managed-by-deployment"] === "apparmor");
        return pods.map((p) => `${p.metadata.name}   0/1   CrashLoopBackOff   3   2m   ${p.status?.podIP}   cks7262-node1   <none>   <none>`).join("\n");
      }),
    );
    return env;
  },

  validate: (env) => {
    const missing: string[] = [];
    const installed = readFile(env, "cks7262-node1", PROFILE_INSTALLED) !== undefined;
    if (!installed) missing.push("AppArmor profile very-secure was not installed on cks7262-node1 (apparmor_parser -q profile)");
    const node = get(env.cluster, "Node", undefined, "cks7262-node1");
    if (node?.metadata.labels?.security !== "apparmor") missing.push("node cks7262-node1 is missing label security=apparmor");
    const deploy = env.cluster.objects["deployment/default/apparmor"];
    if (!deploy) {
      missing.push("Deployment apparmor was not created in namespace default");
    } else {
      const podSpec = deploy.spec?.template?.spec;
      if (podSpec?.nodeSelector?.security !== "apparmor") missing.push("pod template must set nodeSelector security=apparmor");
      const containers = podSpec?.containers ?? [];
      if (containers.length !== 1 || containers[0]?.name !== "c1") missing.push("deployment must have exactly one container named c1");
      const ap = containers[0]?.securityContext?.appArmorProfile;
      if (ap?.type !== "Localhost" || ap?.localhostProfile !== "very-secure") missing.push('container c1 must set securityContext.appArmorProfile: {type: Localhost, localhostProfile: "very-secure"}');
    }
    const logs = readFile(env, "cks7262", LOGS_PATH);
    if (!logs || !logs.includes("Permission denied")) missing.push(`${LOGS_PATH} must contain the Pod's crash logs (kubectl logs <pod> > ${LOGS_PATH})`);

    return missing.length === 0
      ? { passed: true, message: "AppArmor profile installed and Deployment configured correctly." }
      : { passed: false, message: missing.join("; ") };
  },
};
