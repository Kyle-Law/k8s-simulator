import type { Environment } from "../env/types";

export interface ValidationResult {
  passed: boolean;
  message: string;
}

export interface Question {
  id: string;
  title: string;
  prompt: string;
  seed: () => Environment;
  validate: (env: Environment) => ValidationResult;
}
