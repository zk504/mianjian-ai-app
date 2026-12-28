import { getConfig, getConfigNumber } from './db.js';

export type InterviewMode = 'tech' | 'hr';

export interface ChatHistoryItem {
  role: 'user' | 'ai';
  content: string;
}

export interface ResumeDiagnosis {
  score: number;
  summary: string;
  strengths: string[];
  flaws: string[];
  suggestions: string[];
  keywords: string[];
}

export interface InterviewReportData {
  score: number;
  summary: string;
  dimensions: Array<{ name: string; score: number }>;
  highlights: string[];
  weaknesses: string[];
  suggestions: Array<{ question: string; advice: string }>;
}

export class AIError extends Error {
  code: string;
  retryable: boolean;

  constructor(message: string, code = 'ai_error', retryable = true) {
    super(message);
    this.name = 'AIError';
    this.code = code;
    this.retryable = retryable;
  }
}

const KEYWORDS = [
  'Python',
  'Java',
  'JavaScript',
  'TypeScript',
  'React',
  'Vue',
  'Node.js',
  'SQL',
  '数据分析',
  '机器学习',
  '深度学习',
  '算法',
  '前端',
  '后端',
  '产品',
  '运营',
  '测试',
  '项目管理',
  '沟通',
  '用户研究',
];

const TECH_QUESTIONS = [
  '请用两分钟介绍简历中最核心的项目，并说明你的具体职责。',
  '这个项目最难的技术问题是什么？你如何定位并解决？',
  '为什么选择当前的技术方案？有没有比较过其他方案？',
  '项目上线后出现过什么故障或性能问题？你如何处理？',
  '如果重做这个项目，你会优先改动哪一部分？',
  '讲一次你和团队成员意见不一致的经历，最后如何达成一致？',
  '你认为这个岗位最重要的三项能力是什么？你目前最匹配哪一项？',
  '你还有哪些想补充的项目经历或技术积累？',
];

const HR_QUESTIONS = [
  '请先做一个一分钟自我介绍，重点说明你和目标岗位的匹配点。',
  '你为什么选择这个岗位和这个方向？',
  '你最大的优势和最需要改进的地方分别是什么？',
  '讲一次你在时间紧、任务重的情况下完成工作的经历。',
  '讲一次你和团队成员产生分歧的经历，你如何处理？',
  '你未来三年的职业规划是什么？',
  '讲一次失败或受挫的经历，你从中学到了什么？',
  '你还有什么想了解或补充的内容？',
];

// One main question + at most two follow-ups, then move on.
const MAX_FOLLOW_UPS = 2;

function interviewState(mode: InterviewMode, history: ChatHistoryItem[]) {
  const questions = mode === 'tech' ? TECH_QUESTIONS : HR_QUESTIONS;
  const userTurns = history.filter((item) => item.role === 'user').length;
  const round = userTurns % (MAX_FOLLOW_UPS + 1);
  const isFollowUp = userTurns > 0 && round !== 0;
  const topicIndex = Math.floor(userTurns / (MAX_FOLLOW_UPS + 1));
  return {
    questions,
    userTurns,
    round,
    isFollowUp,
    topicIndex,
    topic: questions[topicIndex % questions.length],
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function keywordsIn(text: string): string[] {
  const source = text.toLowerCase();
  return KEYWORDS.filter((word) => source.includes(word.toLowerCase()));
}

function keywordExistsInText(keyword: string, text: string): boolean {
  const normalize = (value: string) => value.toLowerCase().replace(/\s+/g, '');
  const target = normalize(keyword);
  return Boolean(target) && normalize(text).includes(target);
}

function normalizeWhitespace(text: string): string {
  return text.replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

function firstProjectLine(resume: string): string {
  const lines = resume
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length >= 8 && /项目|实习|实践|负责|开发|研究/.test(line));
  return lines[0]?.slice(0, 80) ?? '你简历中的项目经历';
}

function lastAnswer(history: ChatHistoryItem[]): string {
  return [...history].reverse().find((item) => item.role === 'user')?.content ?? '';
}

export function stripMarkdown(text: string): string {
  return String(text ?? '')
    .replace(/```[^\n]*\n?([\s\S]*?)```/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/~~([^~\n]+)~~/g, '$1')
    .replace(/(^|\s)\*([^*\n]+)\*(?=\s|$)/g, '$1$2')
    .replace(/(^|\s)_([^_\n]+)_(?=\s|$)/g, '$1$2')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^\s*[-+*]\s+/gm, '')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function normalizeQuestion(text: string): string {
  return stripMarkdown(text)
    .replace(/^(问题|题目|原问题)[:：]\s*/, '')
    .replace(/\s+/g, '')
    .replace(/[？?！!。.,，、；;：:“”"'（）()]/g, '');
}

function questionBigrams(text: string): Set<string> {
  const grams = new Set<string>();
  for (let index = 0; index < text.length - 1; index += 1) {
    grams.add(text.slice(index, index + 2));
  }
  return grams;
}

function questionSimilarity(left: string, right: string): number {
  const leftText = normalizeQuestion(left);
  const rightText = normalizeQuestion(right);
  if (!leftText || !rightText) return 0;
  if (leftText === rightText) return 1;
  if (leftText.includes(rightText) || rightText.includes(leftText)) return 0.9;
  const leftGrams = questionBigrams(leftText);
  const rightGrams = questionBigrams(rightText);
  if (!leftGrams.size || !rightGrams.size) return 0;
  let shared = 0;
  for (const gram of leftGrams) {
    if (rightGrams.has(gram)) shared += 1;
  }
  return (2 * shared) / (leftGrams.size + rightGrams.size);
}

export function matchActualQuestion(
  rawQuestion: string,
  actualQuestions: string[],
  fallbackIndex: number,
): string {
  const modelQuestion = stripMarkdown(String(rawQuestion ?? '')).trim();
  if (!modelQuestion) return actualQuestions[fallbackIndex] ?? '';
  let best = '';
  let bestScore = 0;
  for (const actual of actualQuestions) {
    const score = questionSimilarity(modelQuestion, actual);
    if (score > bestScore) {
      best = actual;
      bestScore = score;
    }
  }
  if (bestScore >= 0.35) return best;
  return modelQuestion;
}

function nextUnaskedQuestion(
  questions: string[],
  history: ChatHistoryItem[],
  startIndex: number,
): string {
  const asked = history
    .filter((item) => item.role === 'ai')
    .map((item) => normalizeQuestion(item.content));
  for (let offset = 0; offset < questions.length; offset += 1) {
    const question = questions[(startIndex + offset) % questions.length];
    const normalized = normalizeQuestion(question);
    if (!asked.some((text) => text.includes(normalized))) return question;
  }
  return questions[startIndex % questions.length];
}

function answerFollowUp(answer: string): string | null {
  const hooks: Array<[RegExp, string]> = [
    [/沟通|协调|分歧|说服|合作/, '你提到沟通协作。能举一个你说服别人或处理分歧的具体例子吗？'],
    [/管理|带团队|带队|分工|领导/, '你提到团队管理。团队多大？你怎么分工、跟进和验收？'],
    [/学习|自学|新技术|新工具/, '你提到学习能力。最近学的一个新技术是什么？它怎么用到项目里的？'],
    [/性能|并发|故障|排查|优化|重构/, '你提到性能或故障。当时的指标是多少？你怎么定位，最后改善了多少？'],
    [/算法|模型|数据|推荐|训练/, '你提到算法或数据。为什么选这个方法？和替代方案比效果如何？'],
    [/产品|用户|需求|体验/, '你提到产品或用户。这个需求怎么验证？你做过什么取舍？'],
    [/抗压|时间紧|加班|赶进度/, '你提到时间紧。当时怎么排优先级？最后结果如何？'],
    [/能力|擅长|优势|强项/, '你提到自己的能力优势。能用一个具体项目说明这项能力怎么发挥作用吗？'],
    [/提升|降低|增长|从.+到|%/, '你提到一个结果指标。这个数字怎么来的？你个人贡献了多少？'],
  ];
  for (const [pattern, prompt] of hooks) {
    if (pattern.test(answer)) return prompt;
  }
  return null;
}

function isSufficientAnswer(answer: string): boolean {
  const compact = answer.replace(/\s+/g, '');
  if (compact.length < 20) return false;
  const hasAction = /负责|主导|设计|开发|实现|优化|排查|解决|推动|协调|落地|搭建|重构/.test(answer);
  const hasResult = /结果|上线|提升|降低|减少|节省|完成|交付|达到|支撑|增长/.test(answer);
  const hasNumbers = /\d|%|从.+到/.test(answer);
  if (hasAction && hasResult) return true;
  if (hasResult && hasNumbers) return true;
  return compact.length >= 90;
}

function mockFailureChance(): number {
  const rate = getConfigNumber('ai.mock_fail_rate', 0);
  return Math.max(0, Math.min(1, rate));
}

function maybeFailMock(): void {
  if (Math.random() < mockFailureChance()) {
    throw new AIError('AI 服务暂时不可用，请稍后重试', 'mock_timeout');
  }
}

export function isRealAI(): boolean {
  return (
    getConfig('ai.provider', 'mock') === 'openai' &&
    Boolean(getConfig('ai.api_key', '').trim()) &&
    Boolean(getConfig('ai.base_url', '').trim())
  );
}

function aiEndpoint(): string {
  const base = getConfig('ai.base_url', 'https://api.openai.com/v1').replace(/\/+$/, '');
  return base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
}

async function fetchAI(
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Response> {
  const timeout = getConfigNumber('ai.timeout_ms', 30000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const combined = signal
    ? AbortSignal.any([signal, controller.signal])
    : controller.signal;
  try {
    const response = await fetch(aiEndpoint(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${getConfig('ai.api_key', '')}`,
      },
      body: JSON.stringify(body),
      signal: combined,
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new AIError(
        `AI 接口返回 ${response.status}${text ? `：${text.slice(0, 120)}` : ''}`,
        'upstream_error',
      );
    }
    return response;
  } catch (error) {
    if (error instanceof AIError) throw error;
    if (error instanceof Error && error.name === 'AbortError') {
      throw new AIError('AI 响应超时，请重试', 'timeout');
    }
    throw new AIError(
      error instanceof Error ? error.message : 'AI 接口调用失败',
      'network_error',
    );
  } finally {
    clearTimeout(timer);
  }
}

async function requestJSON<T>(messages: Array<{ role: string; content: string }>): Promise<T> {
  const response = await fetchAI({
    model: getConfig('ai.model', 'gpt-4o-mini'),
    messages,
    temperature: 0.4,
    response_format: { type: 'json_object' },
  });
  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = payload.choices?.[0]?.message?.content ?? '';
  try {
    return JSON.parse(content) as T;
  } catch {
    throw new AIError('AI 返回内容格式异常，请重试', 'invalid_json');
  }
}

async function readWithIdleTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  idleMs: number,
): Promise<{ done: boolean; value?: Uint8Array }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      void reader.cancel().catch(() => undefined);
      reject(new AIError('AI 流式响应超时，请重试', 'stream_timeout'));
    }, Math.max(1000, idleMs));
    reader.read().then(
      (result) => {
        clearTimeout(timer);
        resolve(result);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function streamReal(
  messages: Array<{ role: string; content: string }>,
  onDelta: (text: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  const response = await fetchAI(
    {
      model: getConfig('ai.model', 'gpt-4o-mini'),
      messages,
      temperature: 0.7,
      stream: true,
    },
    signal,
  );
  if (!response.body) throw new AIError('AI 未返回流式内容', 'empty_stream');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const idleMs = getConfigNumber('ai.stream_idle_timeout_ms', 5000);
  let buffer = '';
  let full = '';
  let completed = false;

  const consumeData = (data: string): void => {
    if (!data) return;
    if (data === '[DONE]') {
      completed = true;
      return;
    }
    try {
      const parsed = JSON.parse(data) as {
        choices?: Array<{
          delta?: { content?: string };
          finish_reason?: string | null;
        }>;
      };
      const choice = parsed.choices?.[0];
      const delta = choice?.delta?.content ?? '';
      if (delta) {
        full += delta;
        onDelta(delta);
      }
      const finishReason = choice?.finish_reason;
      if (finishReason === 'length') {
        throw new AIError('AI 回答被截断，请重试', 'stream_truncated');
      }
      if (finishReason === 'content_filter') {
        throw new AIError('AI 内容被上游过滤，请重试', 'content_filter');
      }
      if (finishReason) completed = true;
    } catch (error) {
      if (error instanceof AIError) throw error;
      /* ignore malformed keepalive */
    }
  };

  const consumeBuffer = (): void => {
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      consumeData(trimmed.slice(5).trim());
      if (completed) return;
    }
  };

  try {
    while (!completed) {
      const { done, value } = await readWithIdleTimeout(reader, idleMs);
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      consumeBuffer();
    }
    if (!completed) {
      buffer += decoder.decode();
      if (buffer.trim()) {
        for (const line of buffer.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          consumeData(trimmed.slice(5).trim());
          if (completed) break;
        }
      }
    }
  } catch (error) {
    if (error instanceof AIError) throw error;
    if (error instanceof Error && error.name === 'AbortError') throw error;
    throw new AIError(
      error instanceof Error ? error.message : 'AI 流式连接中断，请重试',
      'stream_error',
    );
  } finally {
    void reader.cancel().catch(() => undefined);
  }

  if (!completed) {
    throw new AIError('AI 回答未完成，请重试', 'stream_incomplete');
  }
  if (!full.trim()) {
    throw new AIError('AI 未返回内容，请重试', 'empty_stream');
  }
  return full;
}

async function streamMock(
  text: string,
  onDelta: (text: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  maybeFailMock();
  let sent = '';
  let index = 0;
  while (index < text.length) {
    if (signal?.aborted) {
      const error = new Error('aborted');
      error.name = 'AbortError';
      throw error;
    }
    const step = 2 + (index % 3);
    const chunk = text.slice(index, index + step);
    index += step;
    sent += chunk;
    onDelta(chunk);
    await sleep(18);
  }
  return sent;
}

function promptForDiagnosis(resume: string, jd: string, targetRole: string): string {
  return `你是简历诊断顾问。只能输出 JSON。
请根据简历和岗位 JD 输出：
{"score":0-100,"summary":"","strengths":[""],"flaws":[""],"suggestions":[""],"keywords":[""]}
规则：
1. keywords 只能填写“简历原文中明确出现”的技术、工具或能力关键词，不能填写只在 JD 中出现、简历没有的关键词。
2. JD 有但简历没有的关键词，必须写到 flaws 中，表述为“缺少……”，不要放进 keywords。
3. 不要编造简历里没有的项目、经历或数据；不确定时写“未体现”。
4. 所有文本只输出纯文本，禁止使用 Markdown 标记（如星号、井号、反引号和代码块）。
简历：
${resume.slice(0, 12000)}
岗位JD：
${jd.slice(0, 6000)}
目标岗位：${targetRole || '未填写'}`;
}

export async function diagnoseResume(input: {
  resumeText: string;
  jdText: string;
  targetRole: string;
}): Promise<ResumeDiagnosis> {
  const resume = normalizeWhitespace(input.resumeText);
  if (isRealAI()) {
    const raw = await requestJSON<ResumeDiagnosis>([
      { role: 'user', content: promptForDiagnosis(resume, input.jdText, input.targetRole) },
    ]);
    return {
      score: Math.max(0, Math.min(100, Number(raw.score) || 0)),
      summary: stripMarkdown(String(raw.summary ?? '')),
      strengths: Array.isArray(raw.strengths)
        ? raw.strengths.map((item) => stripMarkdown(String(item))).slice(0, 6)
        : [],
      flaws: Array.isArray(raw.flaws)
        ? raw.flaws.map((item) => stripMarkdown(String(item))).slice(0, 6)
        : [],
      suggestions: Array.isArray(raw.suggestions)
        ? raw.suggestions.map((item) => stripMarkdown(String(item))).slice(0, 8)
        : [],
      keywords: Array.isArray(raw.keywords)
        ? raw.keywords
            .map((item) => stripMarkdown(String(item)))
            .filter((item) => keywordExistsInText(item, resume))
            .slice(0, 10)
        : [],
    };
  }

  maybeFailMock();
  const jdKeywords = keywordsIn(input.jdText);
  const resumeKeywords = keywordsIn(resume);
  const matched = jdKeywords.filter((word) => resumeKeywords.includes(word));
  const missing = jdKeywords.filter((word) => !resumeKeywords.includes(word));
  const metrics = (resume.match(/\d+(\.\d+)?\s*(%|万|人|次|个|天|月)/g) ?? []).length;
  const score = Math.max(
    42,
    Math.min(
      93,
      Math.round(
        48 +
          matched.length * 6 +
          Math.min(10, metrics * 2) +
          Math.min(12, resume.length / 260),
      ),
    ),
  );
  const strengths: string[] = [];
  if (matched.length) strengths.push(`命中岗位关键词：${matched.slice(0, 6).join('、')}`);
  if (metrics) strengths.push(`简历包含 ${metrics} 处量化数据`);
  if (/项目|实习|实践/.test(resume)) strengths.push('包含项目或实习经历');
  if (/负责|主导|设计|开发|优化/.test(resume)) strengths.push('使用了明确的行动动词');
  if (!strengths.length) strengths.push('已提供基础简历文本，可继续完善');

  const flaws: string[] = [];
  if (!metrics) flaws.push('缺少量化结果，成果不易判断');
  if (missing.length) flaws.push(`缺少 JD 关键词：${missing.slice(0, 6).join('、')}`);
  if (resume.length < 500) flaws.push('简历内容偏短，项目细节不足');
  if (!/项目|实习|实践/.test(resume)) flaws.push('项目经历不明确');
  if (!flaws.length) flaws.push('部分经历仍偏职责描述，结果和影响不够突出');

  const suggestions: string[] = [
    '按“背景 - 任务 - 行动 - 结果”重写核心项目，每段至少补充一个指标。',
    '把“负责某功能”改成“使用什么方法，解决了什么问题，结果提升多少”。',
    missing.length
      ? `在技能和项目描述中自然补充：${missing.slice(0, 5).join('、')}。`
      : '保留与 JD 最相关的关键词，删除弱相关技能。',
    '控制单段长度，项目经历优先于课程列表。',
  ];
  if (metrics < 2) suggestions.push('至少补充两项可验证数据，例如耗时、并发量、准确率或人数。');

  return {
    score,
    summary: `岗位匹配度 ${score} 分。已命中 ${matched.length} 个 JD 关键词，发现 ${flaws.length} 个主要问题。`,
    strengths: strengths.slice(0, 5),
    flaws: flaws.slice(0, 5),
    suggestions: suggestions.slice(0, 6),
    keywords: Array.from(new Set([...matched, ...resumeKeywords])).slice(0, 10),
  };
}

function mockQuestion(
  mode: InterviewMode,
  resume: string,
  jd: string,
  history: ChatHistoryItem[],
): string {
  const state = interviewState(mode, history);
  if (state.userTurns === 0) return state.questions[0];
  const answer = lastAnswer(history).trim();

  if (state.isFollowUp) {
    const cannotAnswer = /不知道|不清楚|不会|没做过|没有经验|不了解|不确定/.test(answer);
    if (cannotAnswer || answer.length < 8) {
      const next = nextUnaskedQuestion(state.questions, history, state.topicIndex + 1);
      return `没关系，我们换个问题。${next}`;
    }

    const hook = answerFollowUp(answer);
    if (isSufficientAnswer(answer)) {
      const next = nextUnaskedQuestion(state.questions, history, state.topicIndex);
      return `好，这个问题先到这里。${next}`;
    }
    if (hook) {
      if (state.round === 1) return hook;
      return `再具体一点：${hook}`;
    }

    // Don't turn every answer into a follow-up. A vague short answer gets one
    // rephrase; a substantive answer without a hook moves to the next topic.
    if (state.round === 1 && answer.length < 24) {
      return `你的回答还比较概括。换个问法：在这件事里你具体做了什么，最后结果是什么？`;
    }
    const next = nextUnaskedQuestion(state.questions, history, state.topicIndex);
    return `好，这个问题先到这里。${next}`;
  }

  const next = nextUnaskedQuestion(state.questions, history, state.topicIndex);
  return `好，这个问题先到这里。${next}`;
}

function interviewMessages(
  mode: InterviewMode,
  resume: string,
  jd: string,
  history: ChatHistoryItem[],
): Array<{ role: string; content: string }> {
  const roleText =
    mode === 'tech'
      ? '你是一名技术面试官，重点考察项目深度、技术原理、问题定位和工程取舍。'
      : '你是一名 HR 面试官，重点考察动机、沟通表达、抗压、团队协作和职业规划。';
  const state = interviewState(mode, history);
  const answer = lastAnswer(history).trim();
  const cannotAnswer =
    state.isFollowUp &&
    (/不知道|不清楚|不会|没做过|没有经验|不了解|不确定/.test(answer) || answer.length < 8);
  const nextTopic = nextUnaskedQuestion(
    state.questions,
    history,
    state.topicIndex + (cannotAnswer ? 1 : 0),
  );
  const turnRule = cannotAnswer
    ? `候选人表示不会或回答过短，立即结束当前主题，换下一个未问过的主问题，主题：${nextTopic}。不要复述原问题。`
    : state.isFollowUp
      ? `当前是同一主问题下的第 ${state.round} 轮追问，最多允许 ${MAX_FOLLOW_UPS} 轮。先判断回答是否已经完整：如果已经覆盖背景、行动和结果/数据，直接换下一个未问过的主问题，即使出现能力、性能、沟通等关键词也不要再追问；只有回答模糊、缺少细节时，才围绕一个点换一种说法追问，不要复制上一轮问题。`
      : `当前进入下一个主问题，主题：${nextTopic}。请只问这个主题下的一个问题，不要继续追问上一题。`;

  return [
    {
      role: 'system',
      content: `${roleText} 每次只问一个问题，不输出评分，不做长篇总结。${turnRule} 硬性规则：同一主题最多追问 ${MAX_FOLLOW_UPS} 轮，超过后必须换下一个主问题；不要原样重复历史中已经问过的问题；如果候选人明确表示“不会、不清楚、没做过”，立即结束当前主题并换一个未问过的主问题；回答已经差不多就换题，不要为了关键词硬追问；只有回答模糊时才追问，且不要每轮都追问；如果候选人回答明显偏离当前问题，先用一句提醒把话题拉回当前问题，不要顺着新话题开启新的主问题。只输出纯文本，禁止使用 Markdown 标记（如星号、井号、反引号和代码块）。使用中文。`,
    },
    {
      role: 'user',
      content: `简历：\n${resume.slice(0, 8000)}\n\n岗位JD：\n${jd.slice(0, 4000)}`,
    },
    ...history.map((item) => ({
      role: item.role === 'ai' ? 'assistant' : 'user',
      content: item.content,
    })),
  ];
}

export async function streamInterviewReply(input: {
  mode: InterviewMode;
  resumeText: string;
  jdText: string;
  history: ChatHistoryItem[];
  onDelta: (text: string) => void;
  signal?: AbortSignal;
}): Promise<string> {
  const resume = normalizeWhitespace(input.resumeText);
  if (isRealAI()) {
    return streamReal(
      interviewMessages(input.mode, resume, input.jdText, input.history),
      input.onDelta,
      input.signal,
    );
  }
  const question = mockQuestion(input.mode, resume, input.jdText, input.history);
  return streamMock(question, input.onDelta, input.signal);
}

function reportPrompt(
  mode: InterviewMode,
  resume: string,
  jd: string,
  history: ChatHistoryItem[],
): string {
  return `你是面试复盘教练。只能输出 JSON。
根据面试模式、简历、JD 和完整问答输出：
{"score":0-100,"summary":"","dimensions":[{"name":"专业能力","score":0-100},{"name":"逻辑表达","score":0-100},{"name":"项目深度","score":0-100}],"highlights":[""],"weaknesses":[""],"suggestions":[{"question":"原问题","advice":"改进建议"}]}
事实约束：
1. 只能依据下面给出的简历、JD 和问答记录；没有出现的信息不要编造。不能确定时写“未体现”。
2. 严格区分岗位要求和候选人证据：JD 要求某技术但简历或回答没有证据，只能写“缺少证据/未体现”，不能写成“候选人具备”。
3. 面试官行为只按实际问答描述。候选人答偏或跑题时，应描述为“候选人回答偏离”，不能写成“面试官连续两次换方向”。
4. 不要使用“沿用预设话术”“套话”“模板回答”等没有明确原文依据的内部评价措辞。
5. suggestions.question 必须是问答记录中出现过的原问题，不要改写。
6. 亮点、短板、总结和建议都要尽量对应到具体的简历证据或问答内容。
7. dimensions 必须输出 3-5 个互不重复的能力维度，至少包含“专业能力”，每个维度分数为 0-100；禁止只输出 1 个维度。
8. 所有文本只输出纯文本，禁止使用 Markdown 标记（如星号、井号、反引号和代码块）；suggestions.question 请直接复制原问题纯文本。
面试模式：${mode === 'tech' ? '技术面' : 'HR面'}
简历：${resume.slice(0, 8000)}
JD：${jd.slice(0, 4000)}
问答：${history
    .map((item) => `${item.role === 'ai' ? '面试官' : '候选人'}：${item.content}`)
    .join('\n')
    .slice(0, 12000)}`;
}

function normalizeReportDimensions(
  raw: unknown,
  overallScore: number,
): Array<{ name: string; score: number }> {
  const input = Array.isArray(raw) ? raw : [];
  const dimensions: Array<{ name: string; score: number }> = [];
  const seen = new Set<string>();
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const name = stripMarkdown(String((item as { name?: unknown }).name ?? '')).trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    dimensions.push({
      name,
      score: Math.max(0, Math.min(100, Number((item as { score?: unknown }).score) || 0)),
    });
    if (dimensions.length >= 5) break;
  }
  const fallbackNames = ['专业能力', '逻辑表达', '项目深度', '沟通协作', '岗位匹配'];
  for (const name of fallbackNames) {
    if (dimensions.length >= 3) break;
    if (seen.has(name)) continue;
    seen.add(name);
    dimensions.push({ name, score: overallScore });
  }
  return dimensions;
}

export async function generateInterviewReport(input: {
  mode: InterviewMode;
  resumeText: string;
  jdText: string;
  history: ChatHistoryItem[];
}): Promise<InterviewReportData> {
  if (isRealAI()) {
    const raw = await requestJSON<InterviewReportData>([
      {
        role: 'user',
        content: reportPrompt(
          input.mode,
          normalizeWhitespace(input.resumeText),
          input.jdText,
          input.history,
        ),
      },
    ]);
    const actualQuestions = input.history
      .filter((item) => item.role === 'ai')
      .map((item) => stripMarkdown(item.content));
    const overallScore = Math.max(0, Math.min(100, Number(raw.score) || 0));
    return {
      score: overallScore,
      summary: stripMarkdown(String(raw.summary ?? '')),
      dimensions: normalizeReportDimensions(raw.dimensions, overallScore),
      highlights: Array.isArray(raw.highlights)
        ? raw.highlights.map((item) => stripMarkdown(String(item))).slice(0, 6)
        : [],
      weaknesses: Array.isArray(raw.weaknesses)
        ? raw.weaknesses.map((item) => stripMarkdown(String(item))).slice(0, 6)
        : [],
      suggestions: Array.isArray(raw.suggestions)
        ? raw.suggestions.slice(0, 6).map((item, index) => ({
            question: matchActualQuestion(String(item.question ?? ''), actualQuestions, index),
            advice: stripMarkdown(String(item.advice ?? '')),
          }))
        : [],
    };
  }

  maybeFailMock();
  const users = input.history.filter((item) => item.role === 'user');
  const aiMessages = input.history.filter((item) => item.role === 'ai');
  const totalLength = users.reduce((sum, item) => sum + item.content.length, 0);
  const avg = users.length ? totalLength / users.length : 0;
  const hasMetrics = users.some((item) => /\d|%|万|提升|降低/.test(item.content));
  const score = Math.max(
    48,
    Math.min(92, Math.round(55 + users.length * 2 + Math.min(14, avg / 25) + (hasMetrics ? 6 : 0))),
  );
  const dimensionBase = Math.max(48, score - 8);
  const dimensions = [
    { name: '专业能力', score: Math.min(96, dimensionBase + (input.mode === 'tech' ? 6 : 0)) },
    { name: '逻辑表达', score: Math.min(96, dimensionBase + (avg > 80 ? 8 : 0)) },
    { name: '项目深度', score: Math.min(96, dimensionBase + (hasMetrics ? 5 : -4)) },
    { name: '沟通协作', score: Math.min(96, dimensionBase + 3) },
    { name: '岗位匹配', score: Math.min(96, dimensionBase + 1) },
  ];
  const highlights: string[] = [];
  if (users.length >= 3) highlights.push(`完成 ${users.length} 轮有效问答`);
  if (hasMetrics) highlights.push('回答中包含可验证的数据或结果');
  if (avg >= 80) highlights.push('回答信息量较充足');
  if (input.mode === 'tech') highlights.push('能够围绕项目展开技术说明');
  if (!highlights.length) highlights.push('已完成首轮面试并生成基础复盘');

  const weaknesses: string[] = [];
  if (avg < 60) weaknesses.push('回答偏短，缺少具体背景和行动细节');
  if (!hasMetrics) weaknesses.push('成果缺少量化指标');
  if (users.length < 3) weaknesses.push('问答轮次较少，部分能力未覆盖');
  if (!/项目|负责|设计|开发/.test(users.map((item) => item.content).join(''))) {
    weaknesses.push('项目职责和个人贡献需要进一步区分');
  }
  if (!weaknesses.length) weaknesses.push('部分回答可以进一步压缩背景，突出结果');

  const suggestions = aiMessages.slice(0, Math.max(1, users.length)).map((question, index) => {
    const answer = users[index]?.content ?? '';
    if (answer.length < 60) {
      return {
        question: question.content,
        advice: '用 STAR 结构补充情境、任务、行动和结果，回答不少于 3 句话。',
      };
    }
    if (!/\d|%|提升|降低|结果/.test(answer)) {
      return {
        question: question.content,
        advice: '在结果部分加入数字或对比，例如耗时、准确率、人数、增长比例。',
      };
    }
    return {
      question: question.content,
      advice: '保留当前结构，进一步说明你的个人决策和复盘结论。',
    };
  });

  return {
    score,
    summary: `综合得分 ${score} 分。完成 ${users.length} 轮问答，平均回答 ${Math.round(
      avg,
    )} 字。`,
    dimensions,
    highlights: highlights.slice(0, 5),
    weaknesses: weaknesses.slice(0, 5),
    suggestions,
  };
}
