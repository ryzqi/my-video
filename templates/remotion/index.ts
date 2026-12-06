import { registerRoot } from 'remotion';
import { RemotionRoot } from './Root.tsx';

/** Remotion 入口。生产渲染只提交已校验的 storyboard.json / captions.json，模板不自由发挥。 */
registerRoot(RemotionRoot);
