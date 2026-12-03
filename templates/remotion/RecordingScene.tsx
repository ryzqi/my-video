import { AbsoluteFill, Easing, interpolate, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { Video } from '@remotion/media';
import type { StoryboardSceneView } from './types.ts';
import { FONT_FALLBACK, VIDEO, scenePalette } from './theme.ts';
/** 数据驱动的实录镜头；只播放计划中的真实时间窗，不重建产品界面。 */
export const RecordingScene:React.FC<{scene:StoryboardSceneView;fontFamily:string;index:number}>=({scene,fontFamily,index})=>{
  const frame=useCurrentFrame(),{fps}=useVideoConfig(),clip=scene.clip;
  if(!clip)return null;
  const p=scenePalette(scene.template,scene.tone,index);
  const entrance=interpolate(frame,[0,Math.round(.28*fps)],[32,0],{extrapolateRight:'clamp',easing:Easing.out(Easing.cubic)});
  return <AbsoluteFill style={{background:p.bg,fontFamily:`${fontFamily}, ${FONT_FALLBACK}`}}>
    <div style={{position:'absolute',left:VIDEO.safeLeft,right:VIDEO.safeRight,top:VIDEO.safeTop+48}}>
      <div style={{fontSize:68,lineHeight:1.2,fontWeight:800,color:p.text,overflowWrap:'anywhere'}}>{scene.display.headline}</div>
      {scene.display.subtitle?<div style={{fontSize:42,lineHeight:1.35,marginTop:24,color:p.textDim}}>{scene.display.subtitle}</div>:null}
    </div>
    <div style={{position:'absolute',left:VIDEO.safeLeft,right:VIDEO.safeRight,top:VIDEO.safeTop+300,bottom:VIDEO.safeBottom+VIDEO.captionHeight+40,overflow:'hidden',borderRadius:24,border:`1px solid ${p.border}`,background:p.bg,translate:`0 ${entrance}px`}}>
      <div style={{position:'absolute',width:`${100/clip.focus.width}%`,height:`${100/clip.focus.height}%`,left:`${-100*clip.focus.x/clip.focus.width}%`,top:`${-100*clip.focus.y/clip.focus.height}%`}}>
        <Video src={staticFile(clip.path)} muted trimBefore={Math.round(clip.in_s*fps)} trimAfter={Math.round(clip.out_s*fps)} objectFit="contain" style={{width:'100%',height:'100%'}} />
      </div>
    </div>
  </AbsoluteFill>;
};
