import { LIFE_MOBILE } from './mobile-layout.ts';
import { checkFields, line, rows } from './records.ts';
import { layoutUnits } from './visual-contract.ts';

const {safe, caption} = LIFE_MOBILE;
export const CANVAS_WIDTH = safe.right - safe.left;
export const CANVAS_HEIGHT = caption.y - safe.top;

type Drawing =
  | ['box', number, number, number, number, number, string]
  | ['line', number, number, number, number, number, string]
  | ['disc', number, number, number, string]
  | ['text', number, number, number, string, string]
  | ['image', number, number, number, number, string];
export type CanvasLayer = {cue?: number; from?: [number, number]; draw: Drawing[]};
export type LifeCanvas = {background: string; layers: CanvasLayer[]};

function integer(value: unknown, min: number, max: number, name: string) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} 需要 ${min}–${max} 的整数`);
  }
  return value;
}
function color(value: unknown) {
  if (typeof value !== 'string' || !/^[0-9a-f]{6}$/iu.test(value)) throw new Error('canvas 颜色需要六位 RGB');
  return value;
}

/** 所有坐标基于字幕上方的安全区，线与圆按中心定位。校验运动两端后再交给合成器。 */
function drawing(raw: unknown, path: string, [dx,dy]: [number, number] = [0,0]): Drawing {
  const parts = rows(raw,path);
  const [kind,a,b,c,d,e,f] = parts;
  const x = integer(a,0,CANVAS_WIDTH,path), y = integer(b,0,CANVAS_HEIGHT,path);
  const bounds = (left: number, top: number, right: number, bottom: number) => {
    if (left + Math.min(0,dx) < 0 || top + Math.min(0,dy) < 0 || right + Math.max(0,dx) > CANVAS_WIDTH
        || bottom + Math.max(0,dy) > CANVAS_HEIGHT) throw new Error(`${path} 起点或终点超过 ${CANVAS_WIDTH}×${CANVAS_HEIGHT} 安全区`);
  };
  if (kind === 'text' && parts.length === 6) {
    const size = integer(c,30,240,path), text = line(e,path,64);
    if (/[\u202a-\u202e\u2066-\u2069]/u.test(text)) throw new Error(`${path} 文字含方向控制符`);
    bounds(x-1,y-size*.6,x+layoutUnits(text)*size+1,y+size*.6);
    return [kind,x,y,size,color(d),text];
  }
  if (kind === 'disc' && parts.length === 5) {
    const r = integer(c,1,CANVAS_WIDTH/2,path);
    bounds(x-r,y-r,x+r,y+r);
    return [kind,x,y,r,color(d)];
  }
  if (kind === 'line' && parts.length === 7) {
    const endX = integer(c,0,CANVAS_WIDTH,path), endY = integer(d,0,CANVAS_HEIGHT,path), width = integer(e,1,300,path);
    const r = width/2;
    bounds(Math.min(x,endX)-r,Math.min(y,endY)-r,Math.max(x,endX)+r,Math.max(y,endY)+r);
    return [kind,x,y,endX,endY,width,color(f)];
  }
  if ((kind === 'box' && parts.length === 7) || (kind === 'image' && parts.length === 6)) {
    const w = integer(c,1,CANVAS_WIDTH,path), h = integer(d,1,CANVAS_HEIGHT,path);
    bounds(x,y,x+w,y+h);
    if (kind === 'box') return [kind,x,y,w,h,integer(e,0,Math.floor(Math.min(w,h)/2),path),color(f)];
    if (typeof e !== 'string' || !/^[0-9a-f]{64}$/u.test(e)) throw new Error(`${path} 只接受已核验 PNG 的 SHA-256`);
    return [kind,x,y,w,h,e];
  }
  throw new Error(`${path} 绘图指令或参数数量错误`);
}

export function parseLifeCanvas(raw: unknown, path: string): LifeCanvas {
  const canvas = checkFields(raw,path,['background','layers']);
  const layers = rows(canvas.layers,`${path}.layers`);
  if (!layers.length || layers.length > 16) throw new Error(`${path} 需要 1–16 个图层`);
  let count = 0, texts = 0;
  const parsed = layers.map((item,i): CanvasLayer => {
    const key = `${path}.layers[${i}]`;
    const row = checkFields(item,key,['draw'],['cue','from']);
    const layer: CanvasLayer = {draw:[]};
    if (row.cue !== undefined) layer.cue = integer(row.cue,0,7,`${key}.cue`);
    if (row.from !== undefined) {
      const pair = rows(row.from,`${key}.from`);
      if (pair.length !== 2 || pair.every(n => n === 0)) throw new Error(`${key}.from 需要非零位移 [dx,dy]`);
      layer.from = [integer(pair[0],-CANVAS_WIDTH,CANVAS_WIDTH,key),integer(pair[1],-CANVAS_HEIGHT,CANVAS_HEIGHT,key)];
    }
    const commands = rows(row.draw,`${key}.draw`);
    count += commands.length;
    if (!commands.length || count > 512) throw new Error(`${key} 图层不能为空，每镜最多 512 条绘图指令`);
    layer.draw = commands.map((cmd,j) => drawing(cmd,`${key}.draw[${j}]`,layer.from));
    if (layer.draw.some(cmd => cmd[0] === 'image') && commands.length !== 1) throw new Error(`${key} 裁片独占一层`);
    texts += layer.draw.filter(cmd => cmd[0] === 'text').length;
    return layer;
  });
  if (texts > 24 || count === texts) throw new Error(`${path} 需要画出观察对象或放入裁片，文字最多 24 行`);
  return {background:color(canvas.background),layers:parsed};
}

export const canvasText = (canvas: LifeCanvas) => canvas.layers.flatMap(layer =>
  layer.draw.flatMap(cmd => cmd[0] === 'text' ? [cmd[5]] : []));
export const canvasImages = (canvas: LifeCanvas) => canvas.layers.flatMap(layer =>
  layer.draw.flatMap(cmd => cmd[0] === 'image' ? [{sha:cmd[5],w:cmd[3],h:cmd[4]}] : []));
