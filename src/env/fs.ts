export interface FileNode {
  type: "file";
  content: string;
  mode: number;
  owner: string;
}

export interface DirNode {
  type: "dir";
  children: Record<string, FSNode>;
  mode: number;
  owner: string;
}

export type FSNode = FileNode | DirNode;

export function dir(mode = 0o755, owner = "root"): DirNode {
  return { type: "dir", children: {}, mode, owner };
}

export function file(content: string, mode = 0o644, owner = "root"): FileNode {
  return { type: "file", content, mode, owner };
}

function normalize(path: string, cwd: string): string {
  const abs = path.startsWith("/") ? path : cwd.replace(/\/$/, "") + "/" + path;
  const parts = abs.split("/").filter((p) => p.length > 0 && p !== ".");
  const stack: string[] = [];
  for (const p of parts) {
    if (p === "..") stack.pop();
    else stack.push(p);
  }
  return "/" + stack.join("/");
}

export function resolvePath(path: string, cwd: string): string {
  return normalize(path, cwd);
}

function splitPath(absPath: string): string[] {
  return absPath.split("/").filter((p) => p.length > 0);
}

export function lookup(root: DirNode, absPath: string): FSNode | undefined {
  const parts = splitPath(absPath);
  let node: FSNode = root;
  for (const part of parts) {
    if (node.type !== "dir") return undefined;
    const next: FSNode | undefined = node.children[part];
    if (!next) return undefined;
    node = next;
  }
  return node;
}

export function lookupDir(root: DirNode, absPath: string): DirNode | undefined {
  const n = lookup(root, absPath);
  return n && n.type === "dir" ? n : undefined;
}

export function mkdirp(root: DirNode, absPath: string, owner = "root"): DirNode {
  const parts = splitPath(absPath);
  let node = root;
  for (const part of parts) {
    let next: FSNode = node.children[part];
    if (!next) {
      next = dir(0o755, owner);
      node.children[part] = next;
    }
    if (next.type !== "dir") throw new Error(`${absPath}: Not a directory`);
    node = next;
  }
  return node;
}

export function writeFile(
  root: DirNode,
  absPath: string,
  content: string,
  owner = "root",
): void {
  const parts = splitPath(absPath);
  const name = parts.pop();
  if (!name) throw new Error("Invalid path");
  const parent = mkdirp(root, "/" + parts.join("/"), owner);
  const existing = parent.children[name];
  if (existing && existing.type === "file") {
    existing.content = content;
  } else {
    parent.children[name] = file(content, 0o644, owner);
  }
}

export function readFile(root: DirNode, absPath: string): string | undefined {
  const n = lookup(root, absPath);
  return n && n.type === "file" ? n.content : undefined;
}

export function removeNode(root: DirNode, absPath: string): boolean {
  const parts = splitPath(absPath);
  const name = parts.pop();
  if (!name) return false;
  const parent = lookupDir(root, "/" + parts.join("/"));
  if (!parent || !(name in parent.children)) return false;
  delete parent.children[name];
  return true;
}

export function copyNode(node: FSNode): FSNode {
  if (node.type === "file") return { ...node };
  const copy: DirNode = { type: "dir", children: {}, mode: node.mode, owner: node.owner };
  for (const [k, v] of Object.entries(node.children)) copy.children[k] = copyNode(v);
  return copy;
}

export function listDir(root: DirNode, absPath: string): string[] | undefined {
  const n = lookupDir(root, absPath);
  if (!n) return undefined;
  return Object.keys(n.children).sort();
}
