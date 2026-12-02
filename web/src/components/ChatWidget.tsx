import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  ChevronDown,
  ChevronRight,
  Loader2,
  RotateCcw,
  Send,
  Square,
  X,
} from 'lucide-react';
import { streamChat } from '../api/client';
import type { AtivoInfo, ChatContextPayload } from '../api/types';
import { FulliaStarIcon } from './FulliaStarIcon';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  isError?: boolean;
  focusedPlantName?: string | null;
}

export interface ChatWidgetProps {
  isOpen: boolean;
  onToggleOpen: () => void;
  onClose?: () => void;
  focusedPlant: AtivoInfo | null;
  onClearFocusedPlant: () => void;
  context: Omit<ChatContextPayload, 'focused_plant_id'>;
  messages?: ChatMessage[];
  onMessagesChange?: (updater: ChatMessage[] | ((prev: ChatMessage[]) => ChatMessage[])) => void;
  interactionId?: string | null;
  onInteractionIdChange?: (nextId: string | null) => void;
  isMobile?: boolean;
  className?: string;
}

const TOOL_LABELS: Record<string, string> = {
  buscar_conjuntos: 'Buscando conjuntos no portfólio...',
  obter_previsao_conjunto: 'Lendo previsão e fatores SHAP...',
  listar_top_riscos: 'Consultando ranking de risco...',
};

function sanitizeLatex(raw: string): string {
  // Converte blocos inline $...$ (exceto valores monetários como R$ 100) em Unicode limpo
  return raw.replace(/\$([^$\n]+?)\$/g, (full, inner: string) => {
    // Se parecer valor monetário sem comandos LaTeX, preserva
    if (!/[\\^_{}]|^[<>≤≥]/.test(inner) && /^\s*\d/.test(inner)) {
      return full;
    }
    return inner
      .replace(/\\text\{([^}]*)\}/g, '$1')
      .replace(/\\mathrm\{([^}]*)\}/g, '$1')
      .replace(/\\ge(?:q)?\b/g, '≥')
      .replace(/\\le(?:q)?\b/g, '≤')
      .replace(/\\times\b/g, '×')
      .replace(/\\cdot\b/g, '·')
      .replace(/\\mid\b/g, '|')
      .replace(/\\approx\b/g, '≈')
      .replace(/\\neq\b/g, '≠')
      .replace(/\\%/g, '%')
      .replace(/\\_/g, '_')
      .replace(/\s+/g, ' ')
      .trim();
  });
}

function renderInlineMarkdown(rawText: string): ReactNode[] {
  const text = sanitizeLatex(rawText);
  const parts = text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`|\*[^*\n]+\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-950 dark:text-white">
          {renderInlineMarkdown(part.slice(2, -2))}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-slate-900/8 px-1 py-0.5 font-mono text-[11px] text-sky-800 dark:bg-white/10 dark:text-cyan-200"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={idx} className="italic">
          {part.slice(1, -1)}
        </em>
      );
    }
    return part;
  });
}

function FormattedMessage({ content }: { content: string }) {
  const lines = content.split('\n');
  return (
    <div className="space-y-1.5 break-words">
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return <div key={idx} className="h-1" />;
        }
        if (/^[-*•]\s+/.test(trimmed)) {
          return (
            <div key={idx} className="flex items-start gap-1.5 pl-0.5">
              <span
                aria-hidden="true"
                className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-sky-500 dark:bg-cyan-400"
              />
              <span className="flex-1">
                {renderInlineMarkdown(trimmed.replace(/^[-*•]\s+/, ''))}
              </span>
            </div>
          );
        }
        const orderedMatch = /^(\d+\.)\s+(.*)$/.exec(trimmed);
        if (orderedMatch) {
          return (
            <div key={idx} className="flex items-start gap-1.5 pt-0.5">
              <span className="shrink-0 font-semibold text-sky-700 dark:text-cyan-300 tabular-nums">
                {orderedMatch[1]}
              </span>
              <span className="flex-1">{renderInlineMarkdown(orderedMatch[2])}</span>
            </div>
          );
        }
        if (/^#{1,3}\s+/.test(trimmed)) {
          return (
            <p key={idx} className="font-semibold text-slate-950 dark:text-white pt-0.5">
              {renderInlineMarkdown(trimmed.replace(/^#{1,3}\s+/, ''))}
            </p>
          );
        }
        return <p key={idx}>{renderInlineMarkdown(line)}</p>;
      })}
    </div>
  );
}

export function ChatWidget({
  isOpen,
  onToggleOpen,
  onClose,
  focusedPlant,
  onClearFocusedPlant,
  context,
  messages: controlledMessages,
  onMessagesChange,
  interactionId: controlledInteractionId,
  onInteractionIdChange,
  isMobile = false,
  className = '',
}: ChatWidgetProps) {
  const [internalMessages, setInternalMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [activeToolLabel, setActiveToolLabel] = useState<string | null>(null);
  const [internalInteractionId, setInternalInteractionId] = useState<string | null>(null);

  const messages = controlledMessages ?? internalMessages;
  const setMessages = onMessagesChange ?? setInternalMessages;
  const interactionId =
    controlledInteractionId !== undefined ? controlledInteractionId : internalInteractionId;
  const setInteractionId = onInteractionIdChange ?? setInternalInteractionId;

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, activeToolLabel, isOpen]);

  useEffect(() => {
    if (isOpen && !isStreaming) {
      const timer = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 80);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [isOpen, focusedPlant?.id_ons, isStreaming]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const suggestions = useMemo(() => {
    if (focusedPlant) {
      return [
        `Por que o risco de ${focusedPlant.nome} está nesse nível?`,
        'Explique os fatores SHAP deste conjunto',
        'Qual o dia mais crítico na semana?',
      ];
    }
    return [
      'Quais conjuntos têm alerta neste dia?',
      'O que significam as causas ENE, CNF e REL?',
      'Como funciona o modelo de previsão V4?',
    ];
  }, [focusedPlant]);

  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsStreaming(false);
    setActiveToolLabel(null);
  };

  const handleReset = () => {
    handleStop();
    setMessages([]);
    setInteractionId(null);
  };

  const sendMessage = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || isStreaming) {
      return;
    }

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: trimmed,
      focusedPlantName: focusedPlant?.nome ?? null,
    };
    const assistantId = `assistant-${Date.now() + 1}`;
    const assistantPlaceholder: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
    };

    setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);
    setInputText('');
    setIsStreaming(true);
    setActiveToolLabel(null);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamChat(
        {
          message: trimmed,
          interaction_id: interactionId,
          context: {
            ...context,
            focused_plant_id: focusedPlant?.id_ons ?? null,
          },
        },
        {
          onMeta: (meta) => {
            if (meta.interaction_id) {
              setInteractionId(meta.interaction_id);
            }
          },
          onTool: (tool) => {
            setActiveToolLabel(
              TOOL_LABELS[tool.name] ?? 'Consultando dados do FullIA...',
            );
          },
          onDelta: (chunk) => {
            setActiveToolLabel(null);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: m.content + chunk } : m,
              ),
            );
          },
          onDone: (done) => {
            if (done.interaction_id) {
              setInteractionId(done.interaction_id);
            }
          },
          onError: (errMsg) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      content: m.content
                        ? `${m.content}\n\n${errMsg}`
                        : errMsg,
                      isError: true,
                    }
                  : m,
              ),
            );
          },
        },
        controller.signal,
      );
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId && !m.content
              ? { ...m, content: 'Geração interrompida.' }
              : m,
          ),
        );
      } else {
        const message =
          err instanceof Error
            ? err.message
            : 'Erro ao conectar com o assistente Fellix AI.';
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, content: message, isError: true }
              : m,
          ),
        );
      }
    } finally {
      abortRef.current = null;
      setIsStreaming(false);
      setActiveToolLabel(null);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void sendMessage(inputText);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void sendMessage(inputText);
    }
  };

  // Minimized trigger: compact circular FAB on mobile, full pill on desktop
  if (!isOpen) {
    if (isMobile) {
      return (
        <button
          type="button"
          onClick={onToggleOpen}
          aria-label="Abrir assistente Fellix AI"
          title="Fellix AI"
          aria-expanded={false}
          data-testid="chat-minimized-pill"
          className={`relative inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-slate-300/85 bg-slate-100/95 text-sky-600 shadow-lg backdrop-blur-md transition hover:border-sky-500/60 hover:scale-[1.04] dark:border-cyan-400/35 dark:bg-[#091326]/95 dark:text-[#00DCFF] dark:hover:border-cyan-400/70 focus-visible:outline-2 focus-visible:outline-sky-500 focus-visible:outline-offset-2 ${className}`}
        >
          <FulliaStarIcon className="h-5 w-5" />
          <span
            aria-hidden="true"
            className="absolute right-0.5 top-0.5 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-slate-100 dark:bg-emerald-400 dark:ring-[#091326]"
          />
        </button>
      );
    }

    return (
      <button
        type="button"
        onClick={onToggleOpen}
        aria-label="Abrir assistente Fellix AI"
        aria-expanded={false}
        data-testid="chat-minimized-pill"
        className={`glass-card group inline-flex items-center gap-2.5 rounded-full py-2 pl-2.5 pr-4 text-left shadow-lg transition hover:border-sky-500/45 hover:shadow-xl dark:hover:border-cyan-400/45 focus-visible:outline-2 focus-visible:outline-sky-500 focus-visible:outline-offset-2 ${className}`}
      >
        <span
          aria-hidden="true"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100/90 text-slate-600 transition group-hover:bg-sky-50 group-hover:text-sky-700 dark:bg-slate-800/80 dark:text-slate-300 dark:group-hover:bg-cyan-400/15 dark:group-hover:text-cyan-200"
        >
          <ChevronRight className="h-4 w-4" />
        </span>

        <span
          aria-hidden="true"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-200/90 text-sky-600 shadow-xs ring-1 ring-slate-300/80 dark:bg-[#091326] dark:text-[#00DCFF] dark:ring-cyan-400/25"
        >
          <FulliaStarIcon className="h-5 w-5" />
        </span>

        <span className="flex flex-col leading-tight">
          <span className="text-xs font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Fellix AI
          </span>
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 rounded-full bg-emerald-500"
            />
            Online
          </span>
        </span>
      </button>
    );
  }

  return (
    <section
      aria-label="Chat do assistente Fellix AI"
      data-testid="chat-panel"
      className={`glass-card flex flex-col overflow-hidden rounded-2xl shadow-2xl ${
        isMobile ? 'h-[min(78dvh,560px)] w-full' : 'w-full'
      } ${className}`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-900/8 px-3 py-2.5 dark:border-slate-400/15">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            aria-hidden="true"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-200/90 text-sky-600 shadow-xs ring-1 ring-slate-300/80 dark:bg-[#091326] dark:text-[#00DCFF] dark:ring-cyan-400/25"
          >
            <FulliaStarIcon className="h-4 w-4" />
          </span>
          <div className="min-w-0 leading-tight">
            <h2 className="truncate text-xs font-bold tracking-tight text-slate-900 dark:text-slate-50">
              Fellix AI
            </h2>
            <p className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full bg-emerald-500"
              />
              Online
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleReset}
              aria-label="Limpar conversa"
              title="Nova conversa"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-900/5 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-slate-100"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            onClick={onClose ?? onToggleOpen}
            aria-label="Minimizar assistente Fellix AI"
            title="Minimizar"
            data-testid="chat-minimize-button"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100/90 text-slate-600 transition hover:bg-sky-50 hover:text-sky-700 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:bg-cyan-400/15 dark:hover:text-cyan-200"
          >
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Messages Area */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-3 py-3 space-y-2.5 text-xs leading-relaxed"
      >
        {messages.length === 0 ? (
          <div className="space-y-3 py-1">
            <div className="rounded-xl border border-slate-900/8 bg-slate-50/90 p-2.5 text-slate-700 dark:border-slate-400/15 dark:bg-slate-900/60 dark:text-slate-200">
              {focusedPlant ? (
                <p>
                  Estou focado em <strong className="font-semibold text-slate-900 dark:text-white">{focusedPlant.nome}</strong>. Pergunte sobre risco, causas <strong className="font-semibold">ENE/CNF/REL</strong>, volume previsto ou fatores SHAP!
                </p>
              ) : (
                <p>
                  Olá! Sou o <strong className="font-semibold text-slate-900 dark:text-white">Fellix AI</strong>. Tire dúvidas sobre o sistema, previsões de curtailment, causas ou qualquer conjunto do mapa.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                Sugestões rápidas
              </p>
              <div className="flex flex-col gap-1.5">
                {suggestions.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void sendMessage(prompt)}
                    className="rounded-xl border border-slate-900/10 bg-white/85 px-2.5 py-2 text-left text-[11px] font-medium text-slate-700 transition hover:border-sky-500/50 hover:bg-sky-50/70 hover:text-sky-800 dark:border-slate-400/20 dark:bg-slate-900/65 dark:text-slate-200 dark:hover:border-cyan-400/50 dark:hover:bg-cyan-400/10 dark:hover:text-cyan-100"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${
                msg.role === 'user' ? 'items-end' : 'items-start'
              }`}
            >
              <div
                className={`max-w-[90%] rounded-2xl px-3 py-2 ${
                  msg.role === 'user'
                    ? 'rounded-br-md bg-[#0F1C34] text-white dark:bg-cyan-500/25 dark:text-cyan-50 dark:border dark:border-cyan-400/30'
                    : msg.isError
                      ? 'rounded-bl-md border border-red-400/40 bg-red-50/90 text-red-800 dark:border-red-400/35 dark:bg-red-950/50 dark:text-red-200'
                      : 'rounded-bl-md border border-slate-900/8 bg-slate-50/95 text-slate-800 dark:border-slate-400/15 dark:bg-slate-900/75 dark:text-slate-100'
                }`}
              >
                {msg.role === 'user' ? (
                  <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                ) : msg.content ? (
                  <FormattedMessage content={msg.content} />
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-slate-400 dark:text-slate-400">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    <span>{activeToolLabel ?? 'Pensando...'}</span>
                  </span>
                )}
              </div>
            </div>
          ))
        )}

        {isStreaming && activeToolLabel && messages[messages.length - 1]?.content && (
          <div className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/20 bg-sky-50/80 px-2.5 py-1 text-[11px] text-sky-700 dark:border-cyan-400/25 dark:bg-cyan-400/10 dark:text-cyan-200">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            <span>{activeToolLabel}</span>
          </div>
        )}
      </div>

      {/* Input Form */}
      <form
        onSubmit={handleSubmit}
        className="border-t border-slate-900/8 bg-white/60 p-2 space-y-1.5 dark:border-slate-400/15 dark:bg-slate-950/40"
      >
        {focusedPlant && (
          <div
            data-testid="chat-focused-plant-chip"
            className="flex items-center"
          >
            <div className="inline-flex max-w-full items-center gap-2 rounded-xl border border-sky-500/25 bg-sky-500/10 py-1 pl-1.5 pr-1.5 text-[11px] text-sky-950 shadow-2xs dark:border-cyan-400/30 dark:bg-cyan-400/12 dark:text-cyan-100">
              <span
                aria-hidden="true"
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#0F1C34] text-[#00DCFF] dark:bg-[#091326]"
              >
                <FulliaStarIcon className="h-3.5 w-3.5" />
              </span>
              <div className="flex flex-col leading-tight min-w-0 pr-0.5">
                <span className="truncate font-semibold text-slate-900 dark:text-white">
                  {focusedPlant.nome}
                </span>
                <span className="truncate text-[10px] text-sky-800/80 dark:text-cyan-200/80">
                  {focusedPlant.fonte} · {focusedPlant.estado}
                </span>
              </div>
              <button
                type="button"
                onClick={onClearFocusedPlant}
                aria-label="Remover foco do conjunto e voltar ao modo geral"
                title="Remover foco"
                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-900/10 hover:text-slate-900 dark:text-cyan-200/80 dark:hover:bg-white/15 dark:hover:text-white"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        <div className="flex items-end gap-1.5 rounded-xl border border-slate-900/12 bg-white px-2.5 py-1.5 focus-within:border-sky-500/60 dark:border-slate-400/20 dark:bg-slate-900/80 dark:focus-within:border-cyan-400/60">
          <textarea
            ref={inputRef}
            rows={1}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              focusedPlant
                ? `Pergunte sobre ${focusedPlant.nome}...`
                : 'Pergunte sobre o sistema ou usinas...'
            }
            aria-label="Mensagem para o Fellix AI"
            disabled={isStreaming}
            className="max-h-24 min-h-[28px] flex-1 resize-none bg-transparent py-1 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none disabled:opacity-60 dark:text-slate-100"
          />

          {isStreaming ? (
            <button
              type="button"
              onClick={handleStop}
              aria-label="Interromper resposta"
              title="Interromper"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-red-500/15 text-red-600 transition hover:bg-red-500/25 dark:text-red-300"
            >
              <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!inputText.trim()}
              aria-label="Enviar mensagem"
              title="Enviar"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#0F1C34] text-[#00DCFF] transition hover:bg-[#172b4f] disabled:cursor-not-allowed disabled:opacity-40 dark:bg-cyan-400/20 dark:text-cyan-200 dark:hover:bg-cyan-400/30"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
