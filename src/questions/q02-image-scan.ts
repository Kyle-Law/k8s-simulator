import type { Question } from "./types";
import { newEnv, addHost, readFile, stubExact } from "./envHelpers";

const CVE_HIT = (pkg: string, cve: string, sev: string) => `│ ${pkg}  │ ${cve}  │ ${sev}`;

const IMAGES: Record<string, string> = {
  "trivy image nginx:1.16.1-alpine | grep -E 'CVE-2020-10878|CVE-2020-1967'": [
    CVE_HIT("libcrypto1.1", "CVE-2020-1967", "HIGH"),
    CVE_HIT("libssl1.1", "CVE-2020-1967", ""),
  ].join("\n"),
  "trivy image k8s.gcr.io/kube-apiserver:v1.18.0 | grep -E 'CVE-2020-10878|CVE-2020-1967'":
    "│                        │ CVE-2020-10878",
  "trivy image k8s.gcr.io/kube-controller-manager:v1.18.0 | grep -E 'CVE-2020-10878|CVE-2020-1967'":
    "│                        │ CVE-2020-10878",
  "trivy image docker.io/weaveworks/weave-kube:2.7.0 | grep -E 'CVE-2020-10878|CVE-2020-1967'": "",
};

export const q02: Question = {
  id: "q02",
  title: "Image Vulnerability Scanning",
  prompt: `Image Vulnerability Scanning

Solve this question on: ssh cks8930

The Vulnerability Scanner trivy is installed on your main terminal. Use it to scan the
following images for known CVEs:

nginx:1.16.1-alpine
k8s.gcr.io/kube-apiserver:v1.18.0
k8s.gcr.io/kube-controller-manager:v1.18.0
docker.io/weaveworks/weave-kube:2.7.0

Write all image names (including the tag, exactly as listed above) that don't contain
the vulnerabilities CVE-2020-10878 or CVE-2020-1967 into /opt/course/2/good-images on
cks8930.`,

  seed: () => {
    const env = newEnv();
    addHost(env, "cks8930", { isControlPlane: true });
    for (const [cmd, out] of Object.entries(IMAGES)) env.stubs.push(stubExact(cmd, out));
    for (const img of Object.keys(IMAGES).map((c) => c.split(" ")[2])) {
      env.stubs.push(
        stubExact(
          `trivy image ${img}`,
          `${img}\n\nTotal: 12 (UNKNOWN: 0, LOW: 2, MEDIUM: 6, HIGH: 3, CRITICAL: 1)`,
        ),
      );
    }
    return env;
  },

  validate: (env) => {
    const content = readFile(env, "cks8930", "/opt/course/2/good-images");
    if (!content) return { passed: false, message: "/opt/course/2/good-images does not exist" };
    const lines = content.split("\n").map((l) => l.trim()).filter(Boolean);
    const expected = "docker.io/weaveworks/weave-kube:2.7.0";
    const passed = lines.length === 1 && lines[0] === expected;
    return passed
      ? { passed: true, message: "Correct image identified as CVE-free." }
      : { passed: false, message: `Expected exactly one line: "${expected}". Got: ${lines.join(", ") || "(empty)"}` };
  },
};
