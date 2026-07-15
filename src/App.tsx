import { useRef, useState } from "react";
import QuestionList from "./components/QuestionList";
import QuestionView from "./components/QuestionView";
import { questions } from "./questions";
import type { Environment } from "./env/types";

export default function App() {
  const [activeId, setActiveId] = useState(questions[0].id);
  const [results, setResults] = useState<Record<string, boolean>>({});
  const [resetTick, setResetTick] = useState<Record<string, number>>({});
  const envMap = useRef<Record<string, Environment>>({});

  const active = questions.find((q) => q.id === activeId)!;

  const getEnv = (id: string): Environment => {
    if (!envMap.current[id]) {
      envMap.current[id] = questions.find((q) => q.id === id)!.seed();
    }
    return envMap.current[id];
  };

  const handleReset = (id: string) => {
    delete envMap.current[id];
    setResults((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setResetTick((prev) => ({ ...prev, [id]: (prev[id] ?? 0) + 1 }));
  };

  return (
    <div className="app">
      <QuestionList questions={questions} activeId={activeId} results={results} onSelect={setActiveId} />
      <main className="main">
        <QuestionView
          key={`${activeId}-${resetTick[activeId] ?? 0}`}
          question={active}
          env={getEnv(activeId)}
          onResult={(id, passed) => setResults((prev) => ({ ...prev, [id]: passed }))}
          onReset={() => handleReset(activeId)}
        />
      </main>
    </div>
  );
}
