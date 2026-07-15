import type { Question } from "../questions/types";

export default function QuestionList({
  questions,
  activeId,
  results,
  onSelect,
}: {
  questions: Question[];
  activeId: string;
  results: Record<string, boolean>;
  onSelect: (id: string) => void;
}) {
  return (
    <nav className="question-list">
      <div className="question-list-title">CKS Simulator</div>
      <ul>
        {questions.map((q, i) => (
          <li key={q.id}>
            <button className={q.id === activeId ? "active" : ""} onClick={() => onSelect(q.id)}>
              <span className="q-num">{i + 1}</span>
              <span className="q-title">{q.title}</span>
              {q.id in results && <span className={results[q.id] ? "badge badge-pass" : "badge badge-fail"}>{results[q.id] ? "✔" : "✘"}</span>}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
