import { useReducer, useRef, useState, type KeyboardEvent } from "react";
import type { Environment, TermLogEntry } from "../env/types";
import { runCommand, prompt as buildPrompt } from "../shell/exec";

interface EditorState {
  path: string;
  content: string;
  onSave: (content: string) => void;
}

export default function Terminal({ env }: { env: Environment }) {
  const [, forceUpdate] = useReducer((x) => x + 1, 0);
  const [lines, setLines] = useState<TermLogEntry[]>(() =>
    env.termLog.length > 0
      ? env.termLog
      : [{ kind: "output", text: "Welcome. Type kubectl/ssh/shell commands to solve the task." }],
  );
  const [input, setInput] = useState("");
  const [editor, setEditor] = useState<EditorState | null>(null);
  const historyRef = useRef<string[]>([]);
  const historyIdxRef = useRef<number>(-1);
  const scrollRef = useRef<HTMLDivElement>(null);

  const requestEditor = (path: string, initialContent: string, onSave: (content: string) => void) => {
    setEditor({ path, content: initialContent, onSave });
  };

  const run = (cmdline: string) => {
    const p = buildPrompt(env);
    const output = runCommand(cmdline, env, requestEditor);
    const newEntries: TermLogEntry[] = [
      { kind: "input", text: cmdline, promptText: p },
      ...(output ? [{ kind: "output" as const, text: output }] : []),
    ];
    env.termLog.push(...newEntries);
    setLines((prev) => [...prev, ...newEntries]);
    forceUpdate();
    requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      const cmd = input;
      setInput("");
      if (cmd.trim()) {
        historyRef.current.push(cmd);
        historyIdxRef.current = historyRef.current.length;
      }
      run(cmd);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (historyIdxRef.current > 0) {
        historyIdxRef.current--;
        setInput(historyRef.current[historyIdxRef.current] ?? "");
      }
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (historyIdxRef.current < historyRef.current.length - 1) {
        historyIdxRef.current++;
        setInput(historyRef.current[historyIdxRef.current] ?? "");
      } else {
        historyIdxRef.current = historyRef.current.length;
        setInput("");
      }
    }
  };

  return (
    <div className="terminal">
      <div className="terminal-scroll" ref={scrollRef}>
        {lines.map((l, i) =>
          l.kind === "input" ? (
            <div key={i} className="term-line">
              <span className="term-prompt">{l.promptText}</span> {l.text}
            </div>
          ) : (
            <pre key={i} className="term-output">
              {l.text}
            </pre>
          ),
        )}
        <div className="term-line term-active">
          <span className="term-prompt">{buildPrompt(env)}</span>
          <input
            autoFocus
            className="term-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            spellCheck={false}
          />
        </div>
      </div>

      {editor && (
        <div className="editor-overlay">
          <div className="editor-modal">
            <div className="editor-title">{editor.path}</div>
            <textarea
              className="editor-textarea"
              defaultValue={editor.content}
              autoFocus
              spellCheck={false}
              onKeyDown={(e) => {
                if (e.key === "Tab") {
                  e.preventDefault();
                  const t = e.target as HTMLTextAreaElement;
                  const start = t.selectionStart;
                  const end = t.selectionEnd;
                  t.value = t.value.slice(0, start) + "  " + t.value.slice(end);
                  t.selectionStart = t.selectionEnd = start + 2;
                }
              }}
              id="editor-textarea"
            />
            <div className="editor-actions">
              <button
                onClick={() => {
                  const ta = document.getElementById("editor-textarea") as HTMLTextAreaElement;
                  editor.onSave(ta.value);
                  setEditor(null);
                  forceUpdate();
                }}
              >
                Save &amp; Close (:wq)
              </button>
              <button className="secondary" onClick={() => setEditor(null)}>
                Discard (:q!)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
