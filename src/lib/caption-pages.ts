/** 批准文本的字级 token 分页。只分组，不改写、不删除，不采用 ASR 转录文本。 */
export function captionPages<T extends {text:string;start_s:number;end_s:number}>(tokens:T[],limit=12):T[][]{
  const pages:T[][]=[];let page:T[]=[],size=0;
  for(const token of tokens){const chars=Array.from(token.text).length;if(page.length&&size+chars>limit){pages.push(page);page=[];size=0;}page.push(token);size+=chars;if(/[。！？!?；;]$/.test(token.text)){pages.push(page);page=[];size=0;}}
  if(page.length)pages.push(page);return pages;
}
