import * as vscode from 'vscode';
import * as path from 'path';
import { findAnnotations } from './annotations';
import { runPipeline } from './pipeline';
import { parseTheoremLines, parseLakeOutput, TheoremStatus } from './parser';
import { applyPending, applyResults, clearAll } from './decorations';

export function activate(context: vscode.ExtensionContext): void {
  const cmd = vscode.commands.registerCommand(
    'hs-to-lean.proveTheorems',
    async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || !editor.document.uri.fsPath.endsWith('.hs')) {
        vscode.window.showWarningMessage('hs-to-lean: open a Haskell (.hs) file first.');
        return;
      }

      const document = editor.document;
      const annotations = findAnnotations(document);

      if (annotations.length === 0) {
        vscode.window.showInformationMessage(
          'hs-to-lean: no {- @theorem -} annotations found in this file.'
        );
        return;
      }

      // Resolve project root — the workspace folder that owns this file.
      const wsFolder = vscode.workspace.getWorkspaceFolder(document.uri);
      const projectRoot = wsFolder?.uri.fsPath ?? path.dirname(document.uri.fsPath);

      // --- pending state ---
      applyPending(editor, annotations.map(a => a.hsLine));

      const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 0);
      status.text = '$(sync~spin) hs-to-lean: running blaster…';
      status.show();

      try {
        const { output, leanFilePath, moduleName } = await runPipeline(
          document.uri.fsPath,
          projectRoot
        );

        // Map: theorem name → lean line of the `theorem` declaration
        const theoremLines = parseTheoremLines(leanFilePath);

        // Map: lean line of `blaster` call → result
        // The generated format is always:
        //   theorem name : stmt := by      ← line L
        //     blaster (timeout: 10)        ← line L+1  ← what lake reports
        const lakeResults = parseLakeOutput(output, moduleName);

        const finalResults = annotations.map(ann => {
          const thmLeanLine = theoremLines.get(ann.name);
          const blasterLine = thmLeanLine !== undefined ? thmLeanLine + 1 : undefined;
          const result = blasterLine !== undefined ? lakeResults.get(blasterLine) : undefined;

          return {
            hsLine: ann.hsLine,
            status: (result?.status ?? 'undetermined') as TheoremStatus,
            detail: result?.detail,
          };
        });

        applyResults(editor, finalResults);

        const counts = { valid: 0, falsified: 0, undetermined: 0 };
        finalResults.forEach(r => { counts[r.status as keyof typeof counts]++; });
        vscode.window.showInformationMessage(
          `hs-to-lean: ${counts.valid} ✅  ${counts.falsified} ❌  ${counts.undetermined} ⏰`
        );

      } catch (err) {
        clearAll(editor);
        vscode.window.showErrorMessage(`hs-to-lean: ${err}`);
      } finally {
        status.dispose();
      }
    }
  );

  context.subscriptions.push(cmd);
}

export function deactivate(): void {}
