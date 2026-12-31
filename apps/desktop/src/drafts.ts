import type { Playbook, PlaybookInput, Script, ScriptInput, Topic, TopicInput } from '../../../packages/schema/src/index.ts';

export function toPlaybookInput(rule: Playbook): PlaybookInput {
  return {
    id: rule.id,
    publishJobId: rule.publishJobId,
    platform: rule.platform,
    bottleneckStage: rule.bottleneckStage,
    rootCause: rule.rootCause,
    reusableRule: rule.reusableRule,
    sentiment: rule.sentiment,
    weight: rule.weight,
    active: rule.active
  };
}

export function toScriptInput(script: Script): ScriptInput {
  return {
    id: script.id,
    topicId: script.topicId,
    hookVariants: [...script.hookVariants],
    chosenHook: script.chosenHook,
    firstFrameSpec: script.firstFrameSpec,
    coverSpec: { ...script.coverSpec },
    dyTitle: script.dyTitle,
    xhsTitle: script.xhsTitle,
    rawBody: script.rawBody,
    trimmedBody: script.trimmedBody
  };
}

export function bodyOnly({ rawBody, trimmedBody }: Script): Pick<ScriptInput, 'rawBody' | 'trimmedBody'> {
  return { rawBody, trimmedBody };
}

export function previousBodies(scripts: Script[], current: Script) {
  return scripts.filter(s => s.topicId === current.topicId && s.version < current.version
    && (s.rawBody.trim() || s.trimmedBody.trim())
    && (s.rawBody !== current.rawBody || s.trimmedBody !== current.trimmedBody))
    .sort((a, b) => b.version - a.version);
}

export function toTopicInput(topic: Topic): TopicInput {
  return {
    id: topic.id,
    title: topic.title,
    singlePayoff: topic.singlePayoff,
    evidenceUrl: topic.evidenceUrl,
    sourceViralId: topic.sourceViralId,
    contentFormat: topic.contentFormat,
    status: topic.status,
    priority: topic.priority,
    scheduledDate: topic.scheduledDate,
    targetPlatforms: [...topic.targetPlatforms]
  };
}
