export interface K8sMeta {
  name: string;
  namespace?: string;
  labels?: Record<string, string>;
  annotations?: Record<string, string>;
}

export interface K8sObject {
  apiVersion: string;
  kind: string;
  metadata: K8sMeta;
  spec?: any;
  data?: Record<string, string>;
  stringData?: Record<string, string>;
  type?: string;
  status?: any;
  [key: string]: any;
}

export interface ClusterState {
  objects: Record<string, K8sObject>; // key: kind/namespace(or _)/name
}

export function key(kind: string, namespace: string | undefined, name: string): string {
  return `${kind.toLowerCase()}/${namespace ?? "_"}/${name}`;
}

export function emptyCluster(): ClusterState {
  return { objects: {} };
}
