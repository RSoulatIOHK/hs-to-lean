import * as vscode from 'vscode';

export interface Annotation {
  name: string;
  hsLine: number; // 0-indexed line in the .hs file
}

// Matches {- @theorem <name> : ... -} possibly spanning multiple lines.
// Captures just the name — the statement stays in Lean.
const ANNOTATION_RE = /\{-\s*@theorem\s+(\w+)\s*:/g;

export function findAnnotations(document: vscode.TextDocument): Annotation[] {
  const text = document.getText();
  const annotations: Annotation[] = [];

  let match: RegExpExecArray | null;
  while ((match = ANNOTATION_RE.exec(text)) !== null) {
    const pos = document.positionAt(match.index);
    annotations.push({ name: match[1], hsLine: pos.line });
  }

  ANNOTATION_RE.lastIndex = 0; // reset stateful global regex
  return annotations;
}
