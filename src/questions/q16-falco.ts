import type { Question } from "./types";
import { newEnv, addHost, readFile, seedFile, stubRegex } from "./envHelpers";

const RULES_PATH = "/etc/falco/falco_rules.local.yaml";
const LOGS_PATH = "/opt/course/16/logs";

const RULES_BEFORE = "# Your custom rules!\n";

const RULE1_LINES = [
  "13:59:19.336607900: Warning custom_rule_1 file=/etc/kubernetes/pki/etcd/server.key container=aa555fe1efe7 container_id=aa555fe1efe7 container_name=etcd k8s_pod_name=etcd-controlplane k8s_ns_name=kube-system",
  "13:59:19.348196770: Warning custom_rule_1 file=/etc/kubernetes/pki/apiserver-etcd-client.key container=cac471e94bdc container_id=cac471e94bdc container_name=kube-apiserver k8s_pod_name=kube-apiserver-controlplane k8s_ns_name=kube-system",
];
const RULE2_LINES = [
  "15:08:17.504496935: Informational custom_rule_2 event_signal=SIGWINCH event_pid=-51616 container=host container_id=host container_name=host k8s_pod_name=<NA> k8s_ns_name=<NA>",
  "15:08:17.884108829: Informational custom_rule_2 event_signal=SIGTERM event_pid=666 container=29edc400ab0f container_id=29edc400ab0f container_name=c k8s_pod_name=malicious-548487f478-cvf5f k8s_ns_name=team-teal",
];

function rulesValid(rules: string): { rule1: boolean; rule2: boolean } {
  const rule1 = /rule:\s*Custom Rule 1/.test(rules) && /\/etc\/kubernetes/.test(rules) && /priority:\s*WARNING/i.test(rules);
  const rule2 = /rule:\s*Custom Rule 2/.test(rules) && /kill/.test(rules) && /priority:\s*INFO/i.test(rules);
  return { rule1, rule2 };
}

export const q16: Question = {
  id: "q16",
  title: "Runtime Security with Falco",
  prompt: `Solve this question on: ssh cks5608

Add two new Falco rules to /etc/falco/falco_rules.local.yaml:

Named Custom Rule 1 with priority WARNING. It should find all containers that access
files on the host with prefix /etc/kubernetes in the full path. It should output logs as:
custom_rule_1 file={{FILEPATH}} container={{CONTAINER_ID}}

Named Custom Rule 2 with priority INFO. It should find all processes that perform kill
syscalls. It should output logs as:
custom_rule_2 event_signal=%evt.arg.sig event_pid=%evt.arg.pid container={{CONTAINER_ID}}

Only create the new rules without additional macros or lists.

Run Falco with your implemented rules for at least 30 seconds and write the produced
logs into /opt/course/16/logs.`,

  seed: () => {
    const env = newEnv();
    addHost(env, "cks5608", { isControlPlane: true });
    seedFile(env, "cks5608", RULES_PATH, RULES_BEFORE, "root");

    env.stubs.push(
      stubRegex(/^falco(\s*>.*)?$/, (_c, e) => {
        const rules = readFile(e, "cks5608", RULES_PATH) ?? "";
        const { rule1, rule2 } = rulesValid(rules);
        const lines = [
          "Falco version: 0.41.3 (x86_64)",
          "Loading rules from: /etc/falco/falco_rules.yaml /etc/falco/falco_rules.local.yaml",
          "Starting health webserver...",
        ];
        if (rule1) lines.push(...RULE1_LINES);
        if (rule2) lines.push(...RULE2_LINES);
        return lines.join("\n");
      }),
    );
    return env;
  },

  validate: (env) => {
    const rules = readFile(env, "cks5608", RULES_PATH) ?? "";
    const { rule1, rule2 } = rulesValid(rules);
    const missing: string[] = [];
    if (!rule1) missing.push("Custom Rule 1 (priority WARNING, matches /etc/kubernetes file access) is missing or incorrect");
    if (!rule2) missing.push("Custom Rule 2 (priority INFO, matches kill syscalls) is missing or incorrect");
    const logs = readFile(env, "cks5608", LOGS_PATH);
    if (!logs || !logs.includes("custom_rule_1") || !logs.includes("custom_rule_2")) {
      missing.push(`${LOGS_PATH} must contain output from both rules (run: falco > ${LOGS_PATH})`);
    }
    return missing.length === 0
      ? { passed: true, message: "Falco rules implemented and logs captured correctly." }
      : { passed: false, message: missing.join("; ") };
  },
};
