import type { Question } from "./types";
import { newEnv, addHost, seedFile, stubRegex } from "./envHelpers";
import { put, ensureNamespace, get } from "../cluster/ClusterEngine";

const NS = "team-pink";
const KEY_PATH = "/opt/course/15/tls.key";
const CRT_PATH = "/opt/course/15/tls.crt";

export const q15: Question = {
  id: "q15",
  title: "Configure TLS on Ingress",
  prompt: `Ingress

Solve this question on: ssh cks2546

In Namespace team-pink there is an existing Nginx Ingress resource named secure which
accepts two paths /app and /api which point to different ClusterIP Services.

From your main terminal you can connect to it using for example:
HTTP: curl -v http://secure-ingress.test:31080/app
HTTPS: curl -kv https://secure-ingress.test:31443/app

Right now it uses a default generated TLS certificate by the Nginx Ingress Controller.

You're asked to instead use the key and certificate provided at
/opt/course/15/tls.key and /opt/course/15/tls.crt. As it's a self-signed certificate you
need to use curl -k when connecting to it.`,

  seed: () => {
    const env = newEnv();
    addHost(env, "cks2546", { isControlPlane: true });
    ensureNamespace(env.cluster, NS);
    seedFile(env, "cks2546", KEY_PATH, "-----BEGIN PRIVATE KEY-----\nfakekeydata\n-----END PRIVATE KEY-----\n", "candidate");
    seedFile(env, "cks2546", CRT_PATH, "-----BEGIN CERTIFICATE-----\nfakecertdata\n-----END CERTIFICATE-----\n", "candidate");
    put(env.cluster, {
      apiVersion: "networking.k8s.io/v1",
      kind: "Ingress",
      metadata: { name: "secure", namespace: NS },
      spec: {
        ingressClassName: "nginx",
        rules: [
          {
            host: "secure-ingress.test",
            http: {
              paths: [
                { path: "/app", pathType: "ImplementationSpecific", backend: { service: { name: "secure-app", port: { number: 80 } } } },
                { path: "/api", pathType: "ImplementationSpecific", backend: { service: { name: "secure-api", port: { number: 80 } } } },
              ],
            },
          },
        ],
      },
    });
    put(env.cluster, { apiVersion: "v1", kind: "Service", metadata: { name: "secure-app", namespace: NS }, spec: { ports: [{ port: 80 }] } });
    put(env.cluster, { apiVersion: "v1", kind: "Service", metadata: { name: "secure-api", namespace: NS }, spec: { ports: [{ port: 80 }] } });

    env.stubs.push(stubRegex(/curl (-v )?http:\/\/secure-ingress\.test:31080\/app/, () => "This is the backend APP!"));
    env.stubs.push(stubRegex(/curl (-v )?http:\/\/secure-ingress\.test:31080\/api/, () => "This is the API Server!"));
    env.stubs.push(
      stubRegex(/curl -kv https:\/\/secure-ingress\.test:31443\/(app|api)/, (cmdline, e) => {
        const ing = get(e.cluster, "Ingress", NS, "secure");
        const usesCustom = !!ing?.spec?.tls?.some((t: any) => t.secretName === "tls-secret");
        const body = cmdline.includes("/app") ? "This is the backend APP!" : "This is the API Server!";
        const certBlock = usesCustom
          ? "* Server certificate:\n*  subject: CN=secure-ingress.test; O=secure-ingress.test\n*  issuer: CN=secure-ingress.test; O=secure-ingress.test"
          : "* Server certificate:\n*  subject: O=Acme Co; CN=Kubernetes Ingress Controller Fake Certificate\n*  issuer: O=Acme Co; CN=Kubernetes Ingress Controller Fake Certificate";
        return `${certBlock}\n\n${body}`;
      }),
    );
    return env;
  },

  validate: (env) => {
    const missing: string[] = [];
    const secret = get(env.cluster, "Secret", NS, "tls-secret");
    if (!secret || secret.type !== "kubernetes.io/tls") missing.push('Secret "tls-secret" of type kubernetes.io/tls must exist in team-pink');
    const ing = get(env.cluster, "Ingress", NS, "secure");
    const tls = ing?.spec?.tls?.find((t: any) => t.secretName === "tls-secret");
    if (!tls) missing.push("Ingress secure must reference spec.tls[].secretName: tls-secret");
    else if (!tls.hosts?.includes("secure-ingress.test")) missing.push("Ingress tls.hosts must include secure-ingress.test");
    const paths = ing?.spec?.rules?.[0]?.http?.paths ?? [];
    if (paths.length !== 2) missing.push("Ingress rules for /app and /api must remain unchanged");
    return missing.length === 0
      ? { passed: true, message: "Ingress now serves the custom TLS certificate." }
      : { passed: false, message: missing.join("; ") };
  },
};
