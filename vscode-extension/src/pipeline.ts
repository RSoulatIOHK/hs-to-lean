import * as cp from 'child_process';
import * as path from 'path';
import * as vscode from 'vscode';

export interface PipelineResult {
  output: string;       // combined stdout+stderr from lake build
  leanFilePath: string; // absolute path to the generated .lean file
  moduleName: string;
}

// Shared output channel — visible via View → Output → "hs-to-lean"
export const out = vscode.window.createOutputChannel('hs-to-lean');

/** Run hs-to-lean then lake build, returning all output for parsing. */
export async function runPipeline(
  hsFilePath: string,
  projectRoot: string
): Promise<PipelineResult> {
  const moduleName = path.basename(hsFilePath, '.hs');
  const leanOutputsDir = path.join(projectRoot, 'LeanOutputs');
  const leanFilePath = path.join(leanOutputsDir, `${moduleName}.lean`);

  out.clear();
  out.show(true); // reveal without stealing focus

  // Step 1: translate Haskell → Lean
  out.appendLine(`▶ cabal run -v0 hs-to-lean -- "${hsFilePath}"`);
  out.appendLine(`  cwd: ${projectRoot}`);
  const cabalOut = await exec(`cabal run -v0 hs-to-lean -- "${hsFilePath}"`, projectRoot);
  out.appendLine(cabalOut || '(no output)');

  // Step 2: prove with Blaster via lake
  out.appendLine(`▶ lake build ${moduleName}`);
  out.appendLine(`  cwd: ${leanOutputsDir}`);
  const lakeOut = await exec(`lake build ${moduleName}`, leanOutputsDir);
  out.appendLine(lakeOut || '(no output)');

  return { output: lakeOut, leanFilePath, moduleName };
}

/** Run a shell command, resolving with combined stdout+stderr.
 *  Explicitly extends PATH with Homebrew and common tool locations so that
 *  cabal, lake, elan, and z3 are all reachable from the extension host. */
function exec(cmd: string, cwd: string): Promise<string> {
  return new Promise(resolve => {
    const extraPaths = [
      '/opt/homebrew/bin',   // z3, Homebrew tools (Apple Silicon)
      '/usr/local/bin',      // z3, Homebrew tools (Intel Mac)
      `${process.env.HOME}/.elan/bin`,   // lake, lean
      `${process.env.HOME}/.cabal/bin`,  // cabal
      `${process.env.HOME}/.ghcup/bin`,  // ghc, cabal (ghcup)
    ].join(':');

    const env = {
      ...process.env,
      PATH: `${extraPaths}:${process.env.PATH || ''}`,
    };

    cp.exec(cmd, { cwd, env, maxBuffer: 10 * 1024 * 1024 }, (_err, stdout, stderr) => {
      resolve(stdout + stderr);
    });
  });
}
