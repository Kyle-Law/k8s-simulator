export function tokenize(line: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  const n = line.length;
  while (i < n) {
    const c = line[i];
    if (c === " " || c === "\t") {
      i++;
      continue;
    }
    if (c === "|" || c === ">" ) {
      if (c === ">" && line[i + 1] === ">") {
        tokens.push(">>");
        i += 2;
      } else {
        tokens.push(c);
        i++;
      }
      continue;
    }
    let tok = "";
    if (/[0-9]/.test(c) && line[i + 1] === ">") {
      tok = c + ">";
      if (line[i + 2] === ">") tok += ">";
      tokens.push(tok);
      i += tok.length;
      continue;
    }
    while (i < n) {
      const ch = line[i];
      if (ch === " " || ch === "\t" || ch === "|" || ch === ">") break;
      if (ch === "'" || ch === '"') {
        const quote = ch;
        i++;
        while (i < n && line[i] !== quote) {
          tok += line[i];
          i++;
        }
        i++; // closing quote
        continue;
      }
      tok += ch;
      i++;
    }
    tokens.push(tok);
  }
  return tokens;
}

export interface Stage {
  argv: string[];
  redirect?: { append: boolean; target: string; stderr?: boolean };
}

export function splitPipeline(tokens: string[]): Stage[] {
  const stages: Stage[] = [];
  let current: string[] = [];
  let redirect: Stage["redirect"];

  const flush = () => {
    stages.push({ argv: current, redirect });
    current = [];
    redirect = undefined;
  };

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === "|") {
      flush();
    } else if (t === ">" || t === ">>") {
      redirect = { append: t === ">>", target: tokens[++i] };
    } else if (t === "2>" || t === "2>>") {
      redirect = { append: t === "2>>", target: tokens[++i], stderr: true };
    } else {
      current.push(t);
    }
  }
  flush();
  return stages;
}
