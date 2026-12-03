import { rm, rmdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { RunContext } from '../../src/lib/run.ts';
import { at } from '../../src/lib/fsx.ts';
import { scratchRoot } from '../../src/lib/scratch.ts';

const removeEmptyDirectory = async (dir: string): Promise<void> => {
  try {
    await rmdir(dir);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT' && code !== 'ENOTEMPTY') throw error;
  }
};

/** Remove only artifacts created for an in-process test run. */
export const cleanupTestRuns = async (contexts: readonly RunContext[]): Promise<void> => {
  const runParents = new Set<string>();
  const outputParents = new Set<string>();

  for (const ctx of contexts) {
    await rm(ctx.dir, { recursive: true, force: true });
    const scratch = scratchRoot(ctx.contentId, ctx.runId);
    await rm(scratch, { recursive: true, force: true });
    await removeEmptyDirectory(dirname(scratch));
    const workspace = at('workspaces', ctx.contentId, ctx.runId);
    await rm(workspace, { recursive: true, force: true });
    await removeEmptyDirectory(dirname(workspace));
    const videoPath = ctx.artifactAbs(ctx.deliverableVideo());
    await rm(videoPath, { force: true });
    await rm(videoPath.replace(/\.mp4$/u, '-titles'), { recursive: true, force: true });
    runParents.add(dirname(ctx.dir));
    outputParents.add(dirname(videoPath));
  }

  for (const dir of runParents) await removeEmptyDirectory(dir);
  for (const dir of outputParents) await removeEmptyDirectory(dir);
};
