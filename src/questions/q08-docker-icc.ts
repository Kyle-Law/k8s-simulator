import type { Question } from "./types";
import { newEnv, addHost, readFile, seedFile, stubExact, stubRegex } from "./envHelpers";

const DAEMON_JSON = "/etc/docker/daemon.json";
const CONTAINERS_KEY = "__docker_containers";

const DAEMON_BEFORE = `{
  "exec-opts": ["native.cgroupdriver=systemd"],
  "log-driver": "json-file",
  "storage-driver": "overlay2",
  "registry-mirrors": ["https://mirror.gcr.io","https://docker-mirror.killer.sh"],
  "mtu": 1454
}
`;

function iccDisabled(json: string): boolean {
  try {
    return JSON.parse(json).icc === false;
  } catch {
    return false;
  }
}

export const q08: Question = {
  id: "q08",
  title: "Docker Configuration and Usage",
  prompt: `Solve this question on: ssh cks4024

Docker containers on cks4024 should run more isolated from each other by disabling
inter-container communication.

Add "icc": false to the Docker config and ensure the Docker daemon is using the updated
settings

Create two Docker containers named container1 and container2 which should:
- have image nginx:1-alpine
- restart always
- keep running in the background

As result, the containers should not be able to ping each other on their IP addresses.

Run all Docker commands as root. Use sudo -i to become root.`,

  seed: () => {
    const env = newEnv();
    addHost(env, "cks4024", { isControlPlane: true });
    seedFile(env, "cks4024", DAEMON_JSON, DAEMON_BEFORE, "root");
    env.vars[CONTAINERS_KEY] = JSON.stringify([]);

    env.stubs.push(stubExact("service docker status", "● docker.service - Docker Application Container Engine\n   Active: active (running)"));
    env.stubs.push(
      stubExact(
        "ps aux | grep kubelet | grep runtime",
        "root  1000  0.5  1.2  kubelet --container-runtime-endpoint=unix:///var/run/containerd/containerd.sock",
      ),
    );
    env.stubs.push(stubExact("find /etc/ | grep docker", "/etc/docker\n/etc/docker/daemon.json\n/etc/systemd/system/docker.service.d"));

    env.stubs.push(
      stubRegex(/^docker run -d --name (container1|container2) --restart[= ]always nginx:1-alpine$/, (cmdline, e) => {
        const name = cmdline.match(/--name (\S+)/)?.[1] ?? "container";
        const list: string[] = JSON.parse(e.vars[CONTAINERS_KEY]);
        if (!list.includes(name)) list.push(name);
        e.vars[CONTAINERS_KEY] = JSON.stringify(list);
        return Array.from({ length: 64 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");
      }),
    );
    env.stubs.push(
      stubExact("docker ps", () => {
        const list: string[] = JSON.parse(env.vars[CONTAINERS_KEY]);
        const header = "CONTAINER ID   IMAGE              COMMAND                  STATUS         NAMES";
        return [header, ...list.map((n) => `${n.padEnd(12, "0").slice(0, 12)}   nginx:1-alpine     "nginx -g daemon off"    Up 2 minutes   ${n}`)].join("\n");
      }),
    );
    env.stubs.push(
      stubRegex(/^docker inspect (container1|container2) \| grep IPAddress$/, (cmdline) => {
        const name = cmdline.match(/docker inspect (\S+)/)?.[1];
        const ip = name === "container1" ? "172.17.0.2" : "172.17.0.3";
        return `            "IPAddress": "${ip}",`;
      }),
    );
    env.stubs.push(
      stubRegex(/^docker exec (container1|container2) ping (172\.17\.0\.2|172\.17\.0\.3|8\.8\.8\.8)/, (cmdline, e) => {
        const target = cmdline.match(/ping (\S+)/)?.[1] ?? "";
        const daemon = readFile(e, "cks4024", DAEMON_JSON) ?? "";
        if (target === "8.8.8.8") return "PING 8.8.8.8: 56 data bytes\n64 bytes from 8.8.8.8: icmp_seq=0 ttl=115 time=12 ms";
        if (iccDisabled(daemon)) return `PING ${target}: 56 data bytes\n^C\n--- ${target} ping statistics ---\n3 packets transmitted, 0 received, 100% packet loss`;
        return `PING ${target}: 56 data bytes\n64 bytes from ${target}: icmp_seq=0 ttl=64 time=0.1 ms`;
      }),
    );
    return env;
  },

  validate: (env) => {
    const daemon = readFile(env, "cks4024", DAEMON_JSON) ?? "";
    const containers: string[] = JSON.parse(env.vars[CONTAINERS_KEY] ?? "[]");
    const missing: string[] = [];
    if (!iccDisabled(daemon)) missing.push('/etc/docker/daemon.json must contain "icc": false');
    if (!containers.includes("container1")) missing.push("container1 was not created");
    if (!containers.includes("container2")) missing.push("container2 was not created");
    return missing.length === 0
      ? { passed: true, message: "ICC disabled and both containers running." }
      : { passed: false, message: missing.join("; ") };
  },
};
