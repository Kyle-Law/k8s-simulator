import type { Question } from "./types";
import { newEnv, addHost, b64 } from "./envHelpers";
import { put, ensureNamespace, get, reconcile, list } from "../cluster/ClusterEngine";

const NS1 = "team-khaki-us-east-ad1";
const NS2 = "team-khaki-us-east-ad2";
const NEW_PASSWORD = "4c!29f_Ee2e";

export const q11: Question = {
  id: "q11",
  title: "Secret Management",
  prompt: `Solve this question on: ssh cks2546

There is Secret db-con in Namespace team-khaki-us-east-ad1. Update the password to
4c!29f_Ee2e and ensure all Pods currently using the Secret will work with the updated
value.

Move Secret user-data from Namespace team-khaki-us-east-ad1 to team-khaki-us-east-ad2.

Convert ConfigMap app-data in Namespace team-khaki-us-east-ad1 to a Secret and delete
the ConfigMap afterwards. Ensure all Pods that used the ConfigMap will continue to work
and are now using the values from the Secret.`,

  seed: () => {
    const env = newEnv();
    addHost(env, "cks2546", { isControlPlane: true });
    ensureNamespace(env.cluster, NS1);
    ensureNamespace(env.cluster, NS2);

    put(env.cluster, {
      apiVersion: "v1",
      kind: "Secret",
      metadata: { name: "db-con", namespace: NS1 },
      immutable: true,
      data: {
        host: b64("4dd0-89ef-936823251813.db.us-east.app"),
        user: b64("system"),
        password: b64("old-password-123"),
      },
    });

    put(env.cluster, {
      apiVersion: "v1",
      kind: "Secret",
      metadata: { name: "user-data", namespace: NS1 },
      data: { user1: b64("1534"), user2: b64("4ad5"), user3: b64("a2cf") },
    });

    put(env.cluster, {
      apiVersion: "v1",
      kind: "ConfigMap",
      metadata: { name: "app-data", namespace: NS1 },
      data: {
        "app.interface.properties": "load=lazy3\nloader=lazy3.v3.loader\nallow.renew=true\nallow.pass=c395e8d2\n",
        interface_file_name: "app.interface.properties",
        token: "c395e8d2-2525-4621-a99e-9bf111f4caeb",
      },
    });

    put(env.cluster, {
      apiVersion: "apps/v1",
      kind: "Deployment",
      metadata: { name: "app-green-sky", namespace: NS1 },
      spec: {
        replicas: 2,
        selector: { matchLabels: { app: "app-green-sky" } },
        template: {
          metadata: { labels: { app: "app-green-sky" } },
          spec: {
            containers: [
              {
                name: "app",
                image: "nginx:1-alpine",
                env: [
                  { name: "DB_PASSWORD", valueFrom: { secretKeyRef: { name: "db-con", key: "password" } } },
                  { name: "DB_HOST", valueFrom: { secretKeyRef: { name: "db-con", key: "host" } } },
                  { name: "DB_USER", valueFrom: { secretKeyRef: { name: "db-con", key: "user" } } },
                ],
              },
            ],
          },
        },
      },
    });

    put(env.cluster, {
      apiVersion: "apps/v1",
      kind: "Deployment",
      metadata: { name: "app-purple-sunrise", namespace: NS1 },
      spec: {
        replicas: 1,
        selector: { matchLabels: { app: "app-purple-sunrise" } },
        template: {
          metadata: { labels: { app: "app-purple-sunrise" } },
          spec: {
            containers: [{ name: "app", image: "nginx:1-alpine", volumeMounts: [{ name: "app-config", mountPath: "/app/config" }] }],
            volumes: [{ name: "app-config", configMap: { name: "app-data" } }],
          },
        },
      },
    });

    reconcile(env.cluster);
    return env;
  },

  validate: (env) => {
    const missing: string[] = [];
    const dbCon = get(env.cluster, "Secret", NS1, "db-con");
    if (!dbCon) missing.push("Secret db-con no longer exists in team-khaki-us-east-ad1");
    else {
      const pw = dbCon.data?.password ? atob(dbCon.data.password) : "";
      if (pw !== NEW_PASSWORD) missing.push(`Secret db-con password must decode to "${NEW_PASSWORD}"`);
      if (dbCon.immutable !== true) missing.push("Secret db-con must remain immutable: true");
    }
    const greenPods = env.cluster.objects["deployment/" + NS1 + "/app-green-sky"];
    if (greenPods) {
      const pods = list(env.cluster, "Pod", NS1).filter((p) => p.metadata.labels?.["app.kubernetes.io/managed-by-deployment"] === "app-green-sky");
      const stale = pods.some((p: any) => p.status?._env?.DB_PASSWORD !== NEW_PASSWORD);
      if (stale) missing.push("app-green-sky Pods must be recreated (e.g. scale to 0 and back up) to pick up the new password");
    }

    if (get(env.cluster, "Secret", NS1, "user-data")) missing.push("Secret user-data must no longer exist in team-khaki-us-east-ad1");
    const moved = get(env.cluster, "Secret", NS2, "user-data");
    if (!moved || atob(moved.data?.user1 ?? "") !== "1534") missing.push("Secret user-data must exist in team-khaki-us-east-ad2 with unchanged data");

    if (get(env.cluster, "ConfigMap", NS1, "app-data")) missing.push("ConfigMap app-data must be deleted from team-khaki-us-east-ad1");
    const newSecret = get(env.cluster, "Secret", NS1, "app-data");
    if (!newSecret) {
      missing.push("Secret app-data must exist in team-khaki-us-east-ad1 with the ConfigMap's data");
    } else {
      const tokenVal = newSecret.data?.token ? atob(newSecret.data.token) : newSecret.stringData?.token;
      if (tokenVal !== "c395e8d2-2525-4621-a99e-9bf111f4caeb") missing.push("Secret app-data token value must match the original ConfigMap value");
    }
    const purpleDep = get(env.cluster, "Deployment", NS1, "app-purple-sunrise");
    const vol = purpleDep?.spec?.template?.spec?.volumes?.find((v: any) => v.name === "app-config");
    if (!vol?.secret || vol.secret.secretName !== "app-data") missing.push("Deployment app-purple-sunrise volume app-config must reference secret.secretName: app-data");

    return missing.length === 0
      ? { passed: true, message: "All Secret operations completed correctly." }
      : { passed: false, message: missing.join("; ") };
  },
};
