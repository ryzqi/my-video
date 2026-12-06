import { Composition } from 'remotion';
import { ToolIntro, type ToolIntroProps } from './ToolIntro.tsx';
import { CARD, VIDEO } from './theme.ts';
import type { AssetView, CaptionsView, DisclosureView, StoryboardView } from './types.ts';

const emptyStoryboard: StoryboardView = {
  canvas: {
    video: { width: VIDEO.width, height: VIDEO.height, fps: VIDEO.fps },
    card: { width: CARD.width, height: CARD.height },
    safe_area_top_px: VIDEO.safeTop,
    safe_area_bottom_px: VIDEO.safeBottom,
    safe_area_right_px: VIDEO.safeRight,
    min_body_font_px: 40,
    max_chars_per_line: 16,
    max_lines_per_screen: 3,
  },
  scenes: [],
};

const emptyCaptions: CaptionsView = {
  video: { width: VIDEO.width, height: VIDEO.height, fps: VIDEO.fps },
  font: { family: 'Noto Sans SC', file: 'fonts/NotoSansSC-VF.ttf' },
  scenes: [],
  total_duration_s: 1,
};

const emptyDisclosure: DisclosureView = {
  ai_badge: 'AI 合成',
  statement: '本视频使用 AI 配音，事实依据见官方来源。',
  range_disclaimer: '可用地区、账号、部署和费用以官方说明及本次核验为准。',
  verified_at: '—',
  sources: [],
};

const defaultIntroProps: ToolIntroProps = {
  captions: emptyCaptions,
  storyboard: emptyStoryboard,
  assets: [] as AssetView[],
  disclosure: emptyDisclosure,
};

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="ToolIntro"
        component={ToolIntro}
        fps={VIDEO.fps}
        width={VIDEO.width}
        height={VIDEO.height}
        durationInFrames={VIDEO.fps * 30}
        defaultProps={defaultIntroProps}
        calculateMetadata={({ props }) => {
          for (const video of [props.captions.video, props.storyboard.canvas.video]) {
            if (video.width !== VIDEO.width || video.height !== VIDEO.height || video.fps !== VIDEO.fps) {
              throw new Error('字幕、分镜与视频配置的尺寸或帧率不一致');
            }
          }
          const frames = Math.max(1, Math.round(props.captions.total_duration_s * VIDEO.fps));
          return { durationInFrames: frames, fps: VIDEO.fps, width: VIDEO.width, height: VIDEO.height };
        }}
      />
    </>
  );
};
