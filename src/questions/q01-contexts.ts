import type { Question } from "./types";
import { newEnv, addHost, readFile, b64 } from "./envHelpers";

const CERT_PEM = `-----BEGIN CERTIFICATE-----
MIIDHzCCAgegAwIBAgIQN5Qe/Rj/PhaqckEI23LPnjANBgkqhkiG9w0BAQsFADAV
MRMwEQYDVQQDEwppbmZyYS1wcm9kMB4XDTI0MDEwMTAwMDAwMFoXDTI1MDEwMTAw
MDAwMFowMzEXMBUGA1UEChMOc3lzdGVtOm1hc3RlcnMxGDAWBgNVBAMTD3Jlc3Ry
aWN0ZWRVc2VyMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEArandomkey
1234567890abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ12
34567890abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ1234
-----END CERTIFICATE-----`;

const CONTEXTS = ["gianna@infra-prod", "kubernetes-admin@kubernetes", "restricted@infra-prod"];

export const q01: Question = {
  id: "q01",
  title: "Contexts",
  prompt: `Configure Access to Multiple Clusters — Cluster Access with kubeconfig

Solve this question on: ssh cks3477

You have access to multiple clusters from your main terminal through kubectl contexts.
Write all context names into /opt/course/1/contexts on cks3477, one per line.

From the kubeconfig extract the certificate of user restricted@infra-prod and write it
decoded to /opt/course/1/cert.`,

  seed: () => {
    const env = newEnv();
    addHost(env, "cks3477", { isControlPlane: true });
    env.vars["__kubeconfig_contexts"] = JSON.stringify(CONTEXTS);
    env.vars["__kubeconfig_users"] = JSON.stringify({ "restricted@infra-prod": b64(CERT_PEM) });
    return env;
  },

  validate: (env) => {
    const contexts = readFile(env, "cks3477", "/opt/course/1/contexts");
    const cert = readFile(env, "cks3477", "/opt/course/1/cert");
    const missing: string[] = [];
    if (!contexts) missing.push("/opt/course/1/contexts does not exist");
    else {
      for (const c of CONTEXTS) if (!contexts.includes(c)) missing.push(`contexts file missing "${c}"`);
    }
    if (!cert) missing.push("/opt/course/1/cert does not exist");
    else if (!cert.includes("BEGIN CERTIFICATE") || !cert.includes("END CERTIFICATE")) {
      missing.push("/opt/course/1/cert does not look like a decoded PEM certificate");
    }
    return missing.length === 0
      ? { passed: true, message: "Contexts and certificate written correctly." }
      : { passed: false, message: missing.join("; ") };
  },
};
