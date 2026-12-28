import {
  ArrowLeft,
  ArrowUp,
  Clock3,
  FileText,
  LogOut,
  Pause,
  Play,
  RotateCcw,
  Square,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  interviewsApi,
  streamInterview,
  type Interview,
  type Message,
} from '../api';
import { useAuth } from '../auth';
import { CoachMascot } from '../components/CoachMascot';
import {
  Badge,
  Button,
  Loading,
  Modal,
  formatDate,
  modeName,
  plainText,
  statusName,
  useToast,
} from '../ui';

export function InterviewChat() {
  const { id } = useParams();
  const interviewId = Number(id);
  const navigate = useNavigate();
  const toast = useToast();
  const { config } = useAuth();
  const maxQuestions = config?.maxQuestions ?? 0;
  const [session, setSession] = useState<Interview | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState('');
  const [error, setError] = useState('');
  const [endOpen, setEndOpen] = useState(false);
  const [ending, setEnding] = useState(false);
  const [pauseBusy, setPauseBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [notFound, setNotFound] = useState('');
  const startedRef = useRef<string | null>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!Number.isFinite(interviewId)) {
      setNotFound('面试不存在');
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    interviewsApi
      .get(interviewId)
      .then((data) => {
        const loaded = data.item;
        if (cancelled) return;
        setSession(loaded);
        const loadedMessages = loaded.messages ?? [];
        setMessages(loadedMessages);
        if (
          loaded.status === 'ongoing' &&
          loadedMessages.length > 0 &&
          loadedMessages[loadedMessages.length - 1]?.role === 'user'
        ) {
          setError('上一条回答未完成，可重试');
        }
        if (
          loaded.status === 'ongoing' &&
          loadedMessages.length === 0 &&
          startedRef.current !== String(interviewId)
        ) {
          startedRef.current = String(interviewId);
          void runStream('opening', {});
        }
      })
      .catch((err) => {
        if (!cancelled) setNotFound(err instanceof Error ? err.message : '面试不存在');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      abortRef.current?.abort();
      if (startedRef.current === String(interviewId)) startedRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interviewId]);

  useEffect(() => {
    const base = Math.max(0, session?.elapsedMs ?? 0);
    if (
      !session ||
      session.status !== 'ongoing' ||
      ending ||
      !session.activeSince
    ) {
      setElapsed(Math.floor(base / 1000));
      return;
    }
    const activeStart = Date.parse(session.activeSince);
    if (!Number.isFinite(activeStart)) {
      setElapsed(Math.floor(base / 1000));
      return;
    }
    const tick = () => {
      setElapsed(Math.max(0, Math.floor((base + Date.now() - activeStart) / 1000)));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [session?.status, session?.elapsedMs, session?.activeSince, ending]);

  useEffect(() => {
    const container = messagesRef.current;
    if (!container) return;
    container.scrollTo({
      top: container.scrollHeight,
      behavior: streaming ? 'auto' : 'smooth',
    });
  }, [messages, streamText, streaming]);

  async function runStream(path: 'opening' | 'messages' | 'retry', body: Record<string, unknown>) {
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;
    setError('');
    setStreaming(true);
    setStreamText('');
    let received = '';
    let failed = false;
    try {
      await streamInterview(
        interviewId,
        path,
        body,
        {
          onDelta: (text) => {
            if (controller.signal.aborted) return;
            received += text;
            setStreamText((current) => current + text);
          },
          onDone: (message) => {
            if (controller.signal.aborted) return;
            setMessages((current) => [...current, message]);
            setStreamText('');
          },
          onError: (streamError) => {
            if (controller.signal.aborted) return;
            if (path === 'opening' && streamError.message === '面试已开始') {
              setError('');
              void interviewsApi
                .get(interviewId)
                .then((data) => {
                  if (controller.signal.aborted) return;
                  setSession(data.item);
                  setMessages(data.item.messages ?? []);
                })
                .catch(() => undefined);
              return;
            }
            failed = true;
            setError(streamError.message);
          },
        },
        controller.signal,
      );
    } catch (error) {
      if (!controller.signal.aborted) {
        setError(error instanceof Error ? error.message : 'AI 回复中断，请重试');
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setStreaming(false);
        inputRef.current?.focus();
      }
    }
    if (failed && !controller.signal.aborted) {
      setStreamText('');
      try {
        const data = await interviewsApi.get(interviewId);
        setSession(data.item);
        setMessages(data.item.messages ?? []);
      } catch {
        /* keep local state */
      }
      if (received) toast.error('AI 回复中断，可重试');
    }
  }

  function stopStream() {
    const controller = abortRef.current;
    if (!controller) return;
    controller.abort();
    abortRef.current = null;
    setStreaming(false);
    setStreamText('');
    setError('已停止生成，可重试');
    inputRef.current?.focus();
  }

  async function send() {
    const content = input.trim();
    if (!content || streaming || paused || !session || session.status !== 'ongoing') return;
    if (maxQuestions > 0 && userRounds >= maxQuestions) return;
    const temp: Message = {
      id: -Date.now(),
      sessionId: interviewId,
      role: 'user',
      content,
      createdAt: new Date().toISOString(),
    };
    setMessages((current) => [...current, temp]);
    setInput('');
    setError('');
    await runStream('messages', { content });
  }

  async function retry() {
    if (streaming) return;
    if (messages.length === 0) {
      await runStream('opening', {});
    } else {
      await runStream('retry', {});
    }
  }

  async function finish() {
    setEnding(true);
    try {
      const data = await interviewsApi.end(interviewId);
      setSession(data.session);
      setEndOpen(false);
      navigate(`/app/report/${interviewId}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '生成报告失败');
      try {
        const data = await interviewsApi.get(interviewId);
        setSession(data.item);
        setMessages(data.item.messages ?? []);
      } catch {
        /* keep current state */
      }
    } finally {
      setEnding(false);
    }
  }

  async function togglePause() {
    if (!session || session.status !== 'ongoing' || pauseBusy) return;
    setPauseBusy(true);
    const wasPaused = Boolean(session.paused);
    try {
      const data = wasPaused
        ? await interviewsApi.resume(interviewId)
        : await interviewsApi.pause(interviewId);
      setSession((current) => (current ? { ...current, ...data.item } : data.item));
      if (wasPaused && messages.length === 0 && startedRef.current !== String(interviewId)) {
        startedRef.current = String(interviewId);
        void runStream('opening', {});
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '操作失败');
    } finally {
      setPauseBusy(false);
    }
  }

  async function pauseAndExit() {
    try {
      await interviewsApi.pause(interviewId);
    } catch {
      /* still leave the page */
    }
    navigate('/app/history');
  }

  if (loading) return <Loading text="正在加载面试" />;
  if (notFound || !session) {
    return (
      <div className="center-state">
        <p>{notFound || '面试不存在'}</p>
        <Button variant="secondary" onClick={() => navigate('/app/history')}>返回历史记录</Button>
      </div>
    );
  }

  const finished = session.status === 'finished';
  const paused = !finished && Boolean(session.paused ?? !session.activeSince);
  const needsRetry =
    !streaming &&
    Boolean(error) &&
    (messages.length === 0 || messages[messages.length - 1]?.role === 'user');
  const canRetry = needsRetry;
  const userRounds = messages.filter((item) => item.role === 'user').length;
  const limitReached =
    !finished && !paused && !streaming && maxQuestions > 0 && userRounds >= maxQuestions;
  const lastAiIndex = messages.reduce((last, item, index) => (item.role === 'ai' ? index : last), -1);
  const currentQuestion = lastAiIndex >= 0 ? plainText(messages[lastAiIndex].content) : '';
  const waitingReply =
    !streaming &&
    !error &&
    messages.length > 0 &&
    messages[messages.length - 1]?.role === 'user' &&
    session.status === 'ongoing';
  const transcript = finished
    ? messages
    : messages.filter((_, index) => index !== lastAiIndex);
  const bubbleText = finished
    ? '面试结束啦，辛苦了！'
    : streaming
      ? plainText(streamText) || '让我想想…'
      : error
        ? '刚才没有听清，可以点重试再试一次。'
        : waitingReply
          ? '让我想想…'
          : currentQuestion || (messages.length ? '我在听，请继续。' : '准备好了吗？我们开始吧。');
  const mascotMode = finished
    ? 'finished'
    : paused
      ? 'paused'
      : streaming
        ? 'speaking'
        : waitingReply
          ? 'thinking'
          : 'idle';

  return (
    <div className="chat-page">
      <div className="chat-head">
        <div className="chat-head-left">
          <button className="icon-btn" onClick={() => void pauseAndExit()} aria-label="暂停并退出">
            <ArrowLeft size={18} />
          </button>
          <div>
            <div className="chat-title-line">
              <h1>{session.title}</h1>
              <Badge tone={finished ? 'green' : 'amber'}>{statusName(session.status)}</Badge>
            </div>
            <p>
              {modeName(session.mode)} · {session.resumeName ?? '未关联简历'} · {userRounds} 轮问答
            </p>
          </div>
        </div>
        <div className="chat-head-actions">
          <div className="chat-head-status">
            <span className="chat-timer"><Clock3 size={14} /> {String(Math.floor(elapsed / 60)).padStart(2, '0')}:{String(elapsed % 60).padStart(2, '0')}</span>
          </div>
          <div className="chat-head-buttons">
            {finished ? (
              <Button icon={<FileText size={16} />} onClick={() => navigate(`/app/report/${interviewId}`)}>
                查看报告
              </Button>
            ) : (
              <>
                {!streaming ? (
                  <Button
                    variant="secondary"
                    className="btn-stop-session"
                    icon={paused ? <Play size={14} /> : <Pause size={14} />}
                    onClick={() => void togglePause()}
                    loading={pauseBusy}
                    aria-label={paused ? '继续面试' : '暂停面试'}
                    title={paused ? '继续面试计时' : '暂停面试，计时停止'}
                  >
                    {paused ? '继续' : '停止'}
                  </Button>
                ) : null}
                <Button variant="ghost" className="btn-exit-session" icon={<LogOut size={14} />} onClick={() => void pauseAndExit()}>
                  退出
                </Button>
                <Button variant="danger" icon={<Square size={14} />} onClick={() => setEndOpen(true)} disabled={streaming || userRounds === 0}>
                  结束面试
                </Button>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="chat-layout">
        <div className="chat-main">
          <div className="messages" ref={messagesRef}>
            {transcript.map((message) => (
              <div
                key={message.id}
                className={`chat-text ${message.role === 'user' ? 'is-user' : 'is-ai'}`}
              >
                {plainText(message.content)}
              </div>
            ))}
            {error ? (
              <div className="chat-error">
                <span>{error}</span>
                {canRetry ? <Button size="sm" variant="secondary" icon={<RotateCcw size={14} />} onClick={retry}>重试</Button> : null}
              </div>
            ) : null}
          </div>

          <div className="coach-dock">
            <div className="coach-thought">
              <span className="coach-thought-label">面试官</span>
              <p>
                {bubbleText}
                {streaming && !streamText ? (
                  <span className="typing"><i /><i /><i /></span>
                ) : null}
              </p>
            </div>
            <div className="coach-row">
              <CoachMascot mode={mascotMode} />
              {finished ? (
                <div className="chat-finished">
                  <span>面试已结束，输入已锁定</span>
                  <Button size="sm" onClick={() => navigate(`/app/report/${interviewId}`)}>查看复盘报告</Button>
                </div>
              ) : paused ? (
                <div className="chat-finished">
                  <span>面试已暂停，计时已停止</span>
                </div>
              ) : limitReached ? (
                <div className="chat-finished">
                  <span>已达到本场面试问题上限（{maxQuestions} 轮）</span>
                  <Button size="sm" onClick={() => setEndOpen(true)}>结束并生成报告</Button>
                </div>
              ) : (
                <div className="composer">
                  <textarea
                    ref={inputRef}
                    className="composer-input"
                    value={input}
                    onChange={(event) => setInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.shiftKey) {
                        event.preventDefault();
                        void send();
                      }
                    }}
                    placeholder={needsRetry ? '请先重试上一条回答' : '输入回答，Enter 发送，Shift+Enter 换行'}
                    rows={3}
                    disabled={streaming}
                  />
                  {streaming ? (
                    <Button
                      className="send-btn"
                      variant="danger"
                      onClick={stopStream}
                      icon={<Square size={18} />}
                      aria-label="停止生成"
                      title="停止生成"
                    />
                  ) : (
                    <Button
                      className="send-btn"
                      onClick={send}
                      disabled={!input.trim() || needsRetry}
                      icon={<ArrowUp size={18} />}
                      aria-label="发送"
                    />
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        <aside className="chat-side">
          <div className="side-block">
            <span className="field-label">面试信息</span>
            <div className="side-kv"><span>模式</span><strong>{modeName(session.mode)}</strong></div>
            <div className="side-kv"><span>开始时间</span><strong>{formatDate(session.startedAt)}</strong></div>
            <div className="side-kv"><span>问答轮次</span><strong>{userRounds}</strong></div>
            <div className="side-kv"><span>简历</span><strong>{session.resumeName ?? '—'}</strong></div>
          </div>
          <div className="side-block">
            <span className="field-label">操作</span>
            <Button variant="secondary" className="full" onClick={() => navigate('/app/history')}>全部历史</Button>
            {!finished ? (
              <Button variant="ghost" className="full" onClick={() => setEndOpen(true)}>结束并生成报告</Button>
            ) : null}
          </div>
        </aside>
      </div>

      <Modal
        open={endOpen}
        onClose={() => !ending && setEndOpen(false)}
        title="结束本次面试"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEndOpen(false)} disabled={ending}>取消</Button>
            <Button loading={ending} onClick={finish}>结束并生成报告</Button>
          </>
        }
      >
        <p>结束后输入框将锁定，系统根据完整问答生成复盘报告。</p>
      </Modal>
    </div>
  );
}
