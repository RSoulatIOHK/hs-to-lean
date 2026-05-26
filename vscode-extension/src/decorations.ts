import * as vscode from 'vscode';
import { TheoremStatus } from './parser';

// One persistent decoration type per outcome — created once, reused across runs.
const pending = vscode.window.createTextEditorDecorationType({
  textDecoration: 'underline rgba(150,150,150,0.7)',
});

const valid = vscode.window.createTextEditorDecorationType({
  textDecoration: 'underline #4ec994',  // green
});

const falsified = vscode.window.createTextEditorDecorationType({
  textDecoration: 'underline #f44747',  // red
});

const undetermined = vscode.window.createTextEditorDecorationType({
  textDecoration: 'underline #e5c07b',  // yellow/amber
});

const ALL = [pending, valid, falsified, undetermined];

/** Show a grey underline on every annotation line while the pipeline runs. */
export function applyPending(editor: vscode.TextEditor, hsLines: number[]): void {
  clearAll(editor);
  editor.setDecorations(
    pending,
    hsLines.map(line => lineRange(editor, line))
  );
}

/** Apply final results — one coloured underline per theorem. */
export function applyResults(
  editor: vscode.TextEditor,
  results: { hsLine: number; status: TheoremStatus; detail?: string }[]
): void {
  clearAll(editor);

  const buckets: Record<TheoremStatus, vscode.DecorationOptions[]> = {
    valid: [], falsified: [], undetermined: [], pending: [],
  };

  for (const r of results) {
    buckets[r.status].push({
      range: lineRange(editor, r.hsLine),
      hoverMessage: hoverFor(r.status, r.detail),
    });
  }

  editor.setDecorations(valid,       buckets.valid);
  editor.setDecorations(falsified,   buckets.falsified);
  editor.setDecorations(undetermined, buckets.undetermined);
}

export function clearAll(editor: vscode.TextEditor): void {
  ALL.forEach(d => editor.setDecorations(d, []));
}

// ── helpers ──────────────────────────────────────────────────────────────────

function lineRange(editor: vscode.TextEditor, line: number): vscode.Range {
  const text = editor.document.lineAt(line).text;
  return new vscode.Range(line, 0, line, text.length);
}

function hoverFor(status: TheoremStatus, detail?: string): vscode.MarkdownString {
  const md = new vscode.MarkdownString();
  switch (status) {
    case 'valid':
      md.appendText('✅ Proved (blaster)');
      break;
    case 'falsified':
      md.appendText('❌ Falsified');
      if (detail) {
        md.appendMarkdown('\n\n```\n' + detail + '\n```');
      }
      break;
    case 'undetermined':
      md.appendText('⏰ Undetermined (timeout or Z3 failure)');
      break;
  }
  return md;
}
