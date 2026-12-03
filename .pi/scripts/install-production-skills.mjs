// Fixed-commit, project-local documentation installer. Never checks out or executes upstream code.
import {createHash} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {resolve, relative} from 'node:path';
const root = resolve(import.meta.dirname, '../..');
const git = 'C:/Program Files/Git/cmd/git.exe';
const sources = [
  {bundle:'agent-browser',repo:'vercel-labs/agent-browser',commit:'3daa20ab124bfc84efacb3def88fa8c4df86ac84',prefixes:['skill-data/core/'],rename:'skill-data/core/'},
  {bundle:'video-agent-skills',repo:'Melvynx/video-agent-skills',commit:'a14ea2d00d86cf18e1e4727f4206d6454545a625',prefixes:['skills/studio-script/','skills/outliers/','skills/publish/']},
  {bundle:'humanizer',repo:'blader/humanizer',commit:'a32f24407364c74c812b43c15926d638bee1e072',prefixes:['SKILL.md']},
  {bundle:'vidmoat',repo:'vidmoat/skills',commit:'ec2c2a944a2d4524d4b3affc6af315511946d6b5',prefixes:['skills/core/audio-ducking/','skills/core/caption-styling/',...['shortform-strategist','pacing','titles','production-motion','screen-tutorial','music-bed','sound-designer','reframing','retention-editor'].map(s=>`skills/vidmoat/${s}/`)]},
  {bundle:'marketingskills',repo:'coreyhaines31/marketingskills',commit:'68882ca594fc09dccb6385118df4b06ded66a26e',prefixes:['skills/copywriting/','skills/copy-editing/','skills/content-strategy/','skills/social/','skills/video/']},
];
const digest=(algorithm,data)=>createHash(algorithm).update(data).digest('hex');
for(const source of sources){
  const objectDir=resolve(root,'.scratch/workflow-refactor/skill-download',source.bundle);
  await mkdir(objectDir,{recursive:true});
  const run=(args)=>execFileSync(git,args,{cwd:objectDir,stdio:['ignore','pipe','pipe'],timeout:120000,maxBuffer:16*1024*1024});
  run(['init','--quiet']);
  run(['-c','fetch.recurseSubmodules=false','fetch','--quiet','--depth=1',`https://github.com/${source.repo}`,source.commit]);
  if(run(['rev-parse','FETCH_HEAD^{commit}']).toString('utf8').trim()!==source.commit)throw new Error('Pinned commit mismatch');
  const entries=run(['ls-tree','-r','-z',source.commit]).toString('utf8').split('\0').filter(Boolean).map(line=>{const match=/^(\d+) blob ([0-9a-f]{40})\t(.+)$/.exec(line);return match?{mode:match[1],sha:match[2],path:match[3]}:null;}).filter(e=>e && e.mode==='100644' && ((source.prefixes.some(p=>e.path.startsWith(p)) && /\.(md|mdx|txt|json|yaml|yml)$/.test(e.path)) || /^LICENSE(?:-CONTENT)?$/.test(e.path)));
  const files=[];
  for(const entry of entries){
    const data=run(['show',`${source.commit}:${entry.path}`]);
    const blob=digest('sha1',Buffer.concat([Buffer.from(`blob ${data.length}\0`),data]));
    if(blob!==entry.sha)throw new Error(`Git blob mismatch: ${entry.path}`);
    const rel=source.rename && entry.path.startsWith(source.rename)?entry.path.slice(source.rename.length):entry.path;
    const target=resolve(root,'.pi/skills',source.bundle,rel);
    if(relative(resolve(root,'.pi/skills',source.bundle),target).startsWith('..'))throw new Error('Escaped installation root');
    await mkdir(resolve(target,'..'),{recursive:true});await writeFile(target,data);
    files.push({source_path:entry.path,local_path:relative(root,target).replaceAll('\\','/'),git_blob:blob,sha256:digest('sha256',data),bytes:data.length});
  }
  if(!files.some(f=>f.local_path.endsWith('/SKILL.md')))throw new Error(`No skill installed: ${source.repo}`);
  const manifest={repository:`https://github.com/${source.repo}`,commit:source.commit,installed_at:new Date().toISOString(),files:files.sort((a,b)=>a.local_path.localeCompare(b.local_path))};
  const manifestPath=`.pi/skills-manifests/${source.bundle}.json`;
  await writeFile(resolve(root,manifestPath),JSON.stringify(manifest,null,2)+'\n');
  const lockPath=resolve(root,'.pi/skills-lock.json');const lock=JSON.parse(await readFile(lockPath,'utf8'));
  lock.sources=lock.sources.filter(s=>s.bundle!==source.bundle);
  lock.sources.push({bundle:source.bundle,repository:manifest.repository,commit:source.commit,path:`.pi/skills/${source.bundle}`,installed_skills:files.filter(f=>f.local_path.endsWith('/SKILL.md')).map(f=>f.local_path.split('/').at(-2)),integrity_manifest:manifestPath,integrity_manifest_sha256:digest('sha256',await readFile(resolve(root,manifestPath))),local_constraints:'Read-only craft guidance. No upstream scripts, automatic publication, generated visuals, external TTS, runtime/global installation or dependency upgrade. Project contracts and factual evidence take priority.'});
  await writeFile(lockPath,JSON.stringify(lock,null,2)+'\n');
  console.log(`${source.bundle}: ${files.length} verified documentation files @ ${source.commit}`);
}
