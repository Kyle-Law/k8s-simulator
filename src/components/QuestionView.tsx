import { useState } from "react";
import type { Question, ValidationResult } from "../questions/types";
import type { Environment } from "../env/types";
import Terminal from "./Terminal";

export default function QuestionView({
  question,
  env,
  onResult,
  onReset,
}: {
  question: Question;
  env: Environment;
  onResult: (id: string, passed: boolean) => void;
  onReset: () => void;
}) {
  const [result, setResult] = useState<ValidationResult | null>(null);

  const check = () => {
    const r = question.validate(env);
    setResult(r);
    onResult(question.id, r.passed);
  };

  return (
    <div className="question-view">
      <div className="question-header">
        <h2>{question.title}</h2>
        <div className="question-actions">
          <button onClick={check}>Check</button>
          <button
            className="secondary"
            onClick={() => {
              setResult(null);
              onReset();
            }}
          >
            Reset
          </button>
        </div>
      </div>
      <pre className="question-prompt">{question.prompt}</pre>
      {result && (
        <div className={result.passed ? "result result-pass" : "result result-fail"}>
          {result.passed ? "✔ " : "✘ "}
          {result.message}
        </div>
      )}
      <Terminal env={env} />
    </div>
  );
}
