import { createContext, useContext, useState, type Dispatch, type SetStateAction } from 'react';
import type { ScriptInput, WorkRequest, WorkspaceSnapshot } from '../../../packages/schema/src/index';
export type EditorBodies = ReadonlyMap<string, Pick<ScriptInput, 'rawBody' | 'trimmedBody'> & { saving: boolean }>;
export interface Workspace {
  editorBodies: EditorBodies;
  setEditorBodies: Dispatch<SetStateAction<EditorBodies>>;
  snapshot: WorkspaceSnapshot;
  selectedId: string;
  select: (id: string) => void;
  navigate: (page: string) => void;
  act: (request: WorkRequest) => Promise<unknown>;
}
export const WorkspaceContext = createContext<Workspace | null>(null);
export function useWorkspace() {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error('工作台尚未加载');
  return value;
}
export function useTask() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  async function run(action: () => Promise<unknown>, success = '已保存到本地工作台。') {
    if (pending) return;
    setPending(true);
    setError('');
    setMessage('');
    try {
      await action();
      setMessage(success);
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败，请检查输入和设置后重试。');
    } finally {
      setPending(false);
    }
  }
  return {
    pending,
    error,
    message,
    run
  };
}
