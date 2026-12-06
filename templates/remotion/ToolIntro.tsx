import { AbsoluteFill, Sequence, useCurrentFrame, useVideoConfig } from 'remotion';
import { RecordingScene } from './RecordingScene.tsx';
import type { AssetView, CaptionsView, DisclosureView, StoryboardSceneView, StoryboardView } from './types.ts';
import { Caption, DisclosureBadge } from './Caption.tsx';
import { FontLoader } from './FontLoader.tsx';
import { SceneFrame } from './SceneFrame.tsx';
import { COLORS, SCENE_ACCENTS, scenePalette, VIDEO } from './theme.ts';

export type ToolIntroProps = {
  captions: CaptionsView;
  storyboard: StoryboardView;
  assets: AssetView[];
  disclosure: DisclosureView;
}

const SceneLayer: React.FC<{
  scene: StoryboardSceneView;
  sceneIndex: number;
  totalDuration: number;
  assets: AssetView[];
  fontFamily: string;
  audioPath: string;
  durationInFrames: number;
  captionScene: ToolIntroProps['captions']['scenes'][number];
  disclosure: DisclosureView;
}> = ({ scene, assets, fontFamily, captionScene, disclosure, sceneIndex, totalDuration }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const localSeconds = frame / fps;
  const sceneProgress = Math.min(1, (captionScene.start_s + localSeconds) / totalDuration);
  const sceneAccent = SCENE_ACCENTS[scene.template] ?? COLORS.accent;
  const palette = scenePalette(scene.template, scene.tone, sceneIndex);
  const progressTrack = palette.isLight || scene.tone === 'accent' ? 'rgba(9,16,28,0.18)' : 'rgba(154,164,178,0.22)';
  const progressFill = palette.isLight || scene.tone === 'accent' ? palette.accent : sceneAccent;

  return (
    <AbsoluteFill>
      {scene.clip ? <RecordingScene scene={scene} fontFamily={fontFamily} index={sceneIndex} /> : <SceneFrame scene={scene} assets={assets} fontFamily={fontFamily} variant="video" sceneIndex={sceneIndex} />}
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          top: VIDEO.safeTop + 12,
          left: VIDEO.safeLeft,
          right: VIDEO.safeRight,
          height: 8,
          borderRadius: 999,
          overflow: 'hidden',
          background: progressTrack,
          zIndex: 5,
        }}
      >
        <div
          style={{
            width: `${sceneProgress * 100}%`,
            height: '100%',
            borderRadius: 999,
            background: `linear-gradient(90deg, ${progressFill}99, ${progressFill})`,
            boxShadow: `0 0 18px ${progressFill}66`,
          }}
        />
      </div>
      <Caption scene={captionScene} localSeconds={localSeconds} fontFamily={fontFamily} accent={sceneAccent} />
      {sceneIndex === 0 ? <DisclosureBadge text={disclosure.ai_badge} fontFamily={fontFamily} /> : null}
    </AbsoluteFill>
  );
};

/** 竖屏信息卡视频：场景顺序、时长、素材全部来自 storyboard.json 与 captions.json。 */
export const ToolIntro: React.FC<ToolIntroProps> = ({ captions, storyboard, assets, disclosure }) => {
  const { fps } = useVideoConfig();
  const fontFamily = captions.font.family;

  return (
    <AbsoluteFill style={{ background: COLORS.bg }}>
      <FontLoader family={fontFamily} file={captions.font.file} />
      {captions.scenes.map((captionScene, sceneIndex) => {
        const scene = storyboard.scenes.find((item) => item.scene_id === captionScene.scene_id);
        if (!scene) return null;
        const from = Math.round(captionScene.start_s * fps);
        const durationInFrames = Math.max(1, Math.round((captionScene.end_s - captionScene.start_s) * fps));
        return (
          <Sequence key={captionScene.scene_id} from={from} durationInFrames={durationInFrames}>
            <SceneLayer
              scene={scene}
              sceneIndex={sceneIndex}
              totalDuration={captions.total_duration_s}
              assets={assets}
              fontFamily={fontFamily}
              audioPath={captionScene.audio_path}
              durationInFrames={durationInFrames}
              captionScene={captionScene}
              disclosure={disclosure}
            />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
