import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Send, Trash2, CheckCircle2, Loader2, LayoutDashboard, AlertCircle, ImageIcon, Paperclip, FileText, X, Maximize2, Minimize2, Sparkles, ChevronDown, Archive, Mic, MicOff } from 'lucide-react';
import { BrandLogo } from './BrandMark';
import {
  chatWithDesigner,
  summarizeHistory,
  analyzeFloorPlanRooms,
  ChatMessage,
  DesignContext,
  GeminiRetryEvent,
  RoomInfo,
} from '../services/geminiService';
import {
  deleteChatMessageAt,
  INITIAL_ADVISOR_MESSAGE,
  sanitizeChatMessages,
} from '../services/aiChatHelpers';
import {
  extractSceneActionsFromAIText,
  parseLocalSceneActions,
  stripSceneActionTag,
  type SceneEditAction,
} from '../services/studioSceneActions';
import { ProjectBrief } from '../types';

interface Props {
  isActive: boolean;
  floorPlan: File | null;
  realScenes: File[];
  context: DesignContext;
  onGenerate: (
    renderPrompt: string,
    projectBrief?: ProjectBrief | null,
    aiSummary?: string,
    selection?: { roomKey?: string },
  ) => void;
  onProjectBriefChange?: (brief: ProjectBrief | null) => void;
  isGenerating: boolean;
  has3DScene?: boolean;
  onApplySceneActions?: (actions: SceneEditAction[]) => { appliedSummaries: string[] };
  onUndo3D?: () => void;
  canUndo3D?: boolean;
}

// Extract [渲染指令: ...] tag from AI response
const extractRenderPrompt = (text: string): string | null => {
  const match = text.match(/\[渲染指令:([\s\S]+?)\][\s]*$/);
  return match ? match[1].trim() : null;
};

const extractProjectBrief = (text: string): ProjectBrief | null => {
  const match = text.match(/\[專案資料:\s*({[\s\S]*?})\s*\]/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[1]);
    return {
      household: String(parsed.household || ''),
      area: String(parsed.area || ''),
      budget: String(parsed.budget || ''),
      painPoints: String(parsed.painPoints || ''),
      stylePreference: String(parsed.stylePreference || ''),
      rejectedElements: String(parsed.rejectedElements || ''),
      targetRoom: String(parsed.targetRoom || ''),
      constructionLimits: String(parsed.constructionLimits || ''),
      storageNeeds: String(parsed.storageNeeds || ''),
      lifestyleNotes: String(parsed.lifestyleNotes || ''),
      summary: String(parsed.summary || ''),
    };
  } catch {
    return null;
  }
};

const stripRenderTag = (text: string) =>
  text
    .replace(/\n?\[專案資料:\s*{[\s\S]*?}\s*\]/g, '')
    .replace(/\n?\[渲染指令:[\s\S]+?\][\s]*$/, '')
    .trim();

const INITIAL_MESSAGE = INITIAL_ADVISOR_MESSAGE;

const QUICK_START_PROMPTS = [
  '幫我整理目前還缺哪些需求',
  '我們是兩人一貓，請從生活習慣開始問我',
  '我想控制預算，先幫我分必要與可選項目',
  '請檢查平面圖，告訴我哪個空間適合先規劃',
];

const QUICK_3D_PROMPTS = [
  '在客廳加一盞落地燈和一盆琴葉榕',
  '把客廳沙發換成焦糖真皮，地板改田字拼橡木',
  '把主臥衣櫃改成霧面奶油白',
  '幫我整理生活需求與預算方向',
];

const AI_SESSION_STORAGE_KEY = 'roomwise.ai-designer-session.v1';
type PersistedAISession = {
  messages?: ChatMessage[];
  roomList?: RoomInfo[];
  selectedRoom?: RoomInfo | null;
  renderPrompt?: string;
  projectBrief?: ProjectBrief | null;
  conversationSummary?: string;
  floorPlanIdentity?: string;
};

const loadAISession = (): PersistedAISession => {
  if (typeof localStorage === 'undefined') return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(AI_SESSION_STORAGE_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

const MAX_REFERENCE_FILES = 6;
const MAX_REFERENCE_FILE_SIZE = 12 * 1024 * 1024;
const REFERENCE_FILE_ACCEPT = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
  'text/plain',
  'text/markdown',
  'text/rtf',
  'image/png',
  'image/jpeg',
  'image/webp',
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.csv',
  '.txt',
  '.md',
  '.rtf',
].join(',');

const formatFileSize = (bytes: number) => {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const summarizeReferenceFiles = (files: File[]) =>
  files.map(file => `${file.name}（${formatFileSize(file.size)}）`).join('、');

type TypingPhase = 'dots' | 'typing' | 'done';
type ChatSurface = 'sidebar' | 'expanded';

const compactText = (value: string, maxLength = 34) => {
  const cleaned = value.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, maxLength - 1)}…`;
};

const getDesignDirectionSummary = (
  brief: ProjectBrief | null,
  renderPrompt: string,
  selectedRoom: RoomInfo | null
) => {
  const briefSummary = brief?.summary?.trim();
  if (briefSummary) return briefSummary;

  const readableBrief = [
    brief?.targetRoom,
    brief?.stylePreference,
    brief?.storageNeeds,
    brief?.lifestyleNotes,
  ].filter(Boolean).join('，');
  if (readableBrief) return readableBrief;

  const promptSummary = renderPrompt
    .replace(/^生成一張/, '')
    .replace(/照片級室內設計渲染圖。?/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (promptSummary) return promptSummary;

  return selectedRoom
    ? `已依 ${selectedRoom.zhName} 的討論內容整理設計方向。`
    : '已依 AI 對話整理設計方向。';
};

const getDesignDirectionTags = (
  brief: ProjectBrief | null,
  selectedRoom: RoomInfo | null
) => {
  const tags = [
    brief?.targetRoom || selectedRoom?.zhName,
    brief?.stylePreference,
    brief?.budget,
    brief?.storageNeeds,
    brief?.constructionLimits,
  ]
    .filter((tag): tag is string => Boolean(tag?.trim()))
    .map(tag => compactText(tag, 12));

  return Array.from(new Set(tags)).slice(0, 4);
};

// AI designer avatar
const DesignerAvatar = () => (
  <div className="w-6 h-6 bg-neutral-700 border border-neutral-600 rounded-lg flex items-center justify-center flex-shrink-0 mt-0.5">
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="text-neutral-300">
      <rect x="3" y="6" width="18" height="14" rx="3"/>
      <circle cx="8.5" cy="13" r="1.5" fill="currentColor" stroke="none"/>
      <circle cx="15.5" cy="13" r="1.5" fill="currentColor" stroke="none"/>
      <path d="M9 17h6"/>
      <path d="M12 6V4"/>
      <path d="M10 2.5l2 1.5 2-1.5" strokeWidth="1.8"/>
    </svg>
  </div>
);

const TypingDots = ({ surface }: { surface: ChatSurface }) => (
  <div className={`${surface === 'expanded' ? 'px-4 py-3 rounded-2xl' : 'px-3 py-2.5 rounded-xl'} bg-neutral-800 rounded-bl-sm flex items-center gap-1`}>
    {[0, 1, 2].map(d => (
      <span
        key={d}
        className="w-1.5 h-1.5 bg-neutral-500 rounded-full animate-bounce"
        style={{ animationDelay: `${d * 0.15}s` }}
      />
    ))}
  </div>
);

const BrandLockup = ({ surface }: { surface: ChatSurface }) => (
  <div className="flex min-w-0 items-center gap-3">
    <BrandLogo className={`brand-logo--chat ${surface === 'expanded' ? 'brand-logo--chat-expanded' : ''}`} />
  </div>
);

const prepareReadableText = (text: string, role: ChatMessage['role']) => {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (role !== 'assistant') return normalized.trim();

  return normalized
    .replace(/#{1,6}\s*/g, '')
    .replace(/\*\*(.+?)\*\*/g, '**$1**')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s+((?:\d+|[一二三四五六七八九十]+)[.)、]\s+)/g, '\n$1')
    .replace(/\s+[•●]\s+/g, '\n• ')
    .replace(/([：:])\s+[*-]\s+/g, '$1\n• ')
    .replace(/(^|\n)\s*[*+-]\s+/g, '$1• ')
    .replace(/\s+[*+-]\s+(?=(?:\*\*)?\S)/g, '\n• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

const renderInlineText = (text: string) => {
  const nodes: React.ReactNode[] = [];
  const boldPattern = /\*\*(.+?)\*\*/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const pushPlainText = (value: string) => {
    const cleaned = value.replace(/\*/g, '');
    if (cleaned) nodes.push(cleaned);
  };

  while ((match = boldPattern.exec(text)) !== null) {
    pushPlainText(text.slice(lastIndex, match.index));
    const boldText = match[1].replace(/\*/g, '').trim();
    if (boldText) {
      nodes.push(
        <strong key={`bold-${match.index}`} className="font-semibold text-white">
          {boldText}
        </strong>
      );
    }
    lastIndex = match.index + match[0].length;
  }

  pushPlainText(text.slice(lastIndex));
  return nodes.length > 0 ? nodes : text.replace(/\*/g, '');
};

const renderTextWithLabel = (text: string) => {
  const cleaned = text.replace(/\*/g, '');
  const labelMatch = cleaned.match(/^([^：:]{2,14}[：:])(.+)$/);
  if (!labelMatch) return renderInlineText(text);

  return (
    <>
      <strong className="font-semibold text-white">{labelMatch[1]}</strong>
      {labelMatch[2].trimStart()}
    </>
  );
};

const ReadableMessageText = ({
  content,
  role,
  surface,
}: {
  content: string;
  role: ChatMessage['role'];
  surface: ChatSurface;
}) => {
  const prepared = prepareReadableText(content, role);
  const lines = prepared.split('\n');
  const blocks: React.ReactNode[] = [];
  let listItems: React.ReactNode[] = [];

  const flushList = () => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul
        key={`list-${blocks.length}`}
        className={`${surface === 'expanded' ? 'ml-5 space-y-1.5 leading-7' : 'ml-4 space-y-1 leading-relaxed'} list-disc marker:text-neutral-500`}
      >
        {listItems}
      </ul>
    );
    listItems = [];
  };

  lines.forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      return;
    }

    const listMatch = role === 'assistant'
      ? line.match(/^(?:[•●*+-]|\d+[.)、]|[一二三四五六七八九十]+[.)、])\s*(.+)$/)
      : null;

    if (listMatch) {
      listItems.push(
        <li key={`li-${index}`} className="pl-1">
          {renderTextWithLabel(listMatch[1])}
        </li>
      );
      return;
    }

    flushList();
    blocks.push(
      <p key={`p-${index}`} className={surface === 'expanded' ? 'leading-7' : 'leading-relaxed'}>
        {role === 'assistant' ? renderTextWithLabel(line) : renderInlineText(line)}
      </p>
    );
  });

  flushList();

  return (
    <div className={surface === 'expanded' ? 'space-y-3' : 'space-y-2'}>
      {blocks.length > 0 ? blocks : renderInlineText(prepared)}
    </div>
  );
};

const CompactionBanner = ({ summary, surface }: { summary: string; surface: ChatSurface }) => {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className={`flex flex-col items-center gap-2 ${surface === 'expanded' ? 'py-4' : 'py-2 mr-1'}`}>
      <div className="flex items-center gap-2 w-full">
        <div className="flex-1 h-px bg-neutral-700/50" />
        <button
          onClick={() => setExpanded(e => !e)}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-neutral-800/80 border border-neutral-700/60 text-neutral-400 hover:text-neutral-200 hover:border-neutral-600 transition-colors text-xs whitespace-nowrap select-none"
        >
          <Archive size={11} />
          <span>較早的對話摘要</span>
          <ChevronDown size={11} className={`transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`} />
        </button>
        <div className="flex-1 h-px bg-neutral-700/50" />
      </div>
      {expanded && summary && (
        <div className={`w-full text-neutral-300 bg-neutral-800/50 border border-neutral-700/40 rounded-lg leading-relaxed text-xs ${surface === 'expanded' ? 'px-4 py-3' : 'px-3 py-2'}`}>
          <p className="text-neutral-400 font-semibold mb-1">對話摘要</p>
          {summary}
        </div>
      )}
    </div>
  );
};

const ChatBubble = ({
  message,
  content,
  surface,
  showCursor = false,
  onDelete,
  deleteDisabled = false,
}: {
  message: ChatMessage;
  content: string;
  surface: ChatSurface;
  showCursor?: boolean;
  onDelete?: () => void;
  deleteDisabled?: boolean;
}) => {
  const isUser = message.role === 'user';
  const attachmentMarker = '\n\n已附加參考資料：';
  const attachmentIndex = isUser ? content.indexOf(attachmentMarker) : -1;
  const visibleContent = attachmentIndex >= 0 ? content.slice(0, attachmentIndex).trim() : content;
  const attachmentSummary = attachmentIndex >= 0 ? content.slice(attachmentIndex + attachmentMarker.length).trim() : '';
  const bubbleWidth = surface === 'expanded'
    ? isUser
      ? 'max-w-[min(720px,82%)]'
      : 'max-w-[min(820px,88%)]'
    : isUser
      ? 'max-w-[80%]'
      : 'max-w-[82%]';

  const deleteBtn = onDelete ? (
    <button
      type="button"
      onClick={onDelete}
      disabled={deleteDisabled}
      title="刪除此訊息"
      aria-label="刪除此訊息"
      className={`${surface === 'expanded' ? 'h-7 w-7 rounded-lg' : 'h-6 w-6 rounded-md'} mt-1 flex flex-shrink-0 items-center justify-center text-neutral-500 opacity-60 transition-all hover:bg-red-950/50 hover:text-red-300 focus:opacity-100 disabled:pointer-events-none disabled:opacity-20 sm:opacity-0 sm:group-hover:opacity-100`}
    >
      <Trash2 size={surface === 'expanded' ? 14 : 12} />
    </button>
  ) : null;

  return (
    <div className={`group flex items-start ${isUser ? 'justify-end' : 'justify-start'} ${surface === 'expanded' ? 'gap-2.5' : 'gap-1.5'} w-full`}>
      {!isUser && <DesignerAvatar />}
      {isUser && deleteBtn}
      <div className={`${bubbleWidth} ${surface === 'expanded' ? 'px-5 py-4 rounded-2xl text-[15px] sm:text-base' : 'px-3.5 py-2.5 rounded-2xl text-xs'} break-words ${
        isUser
          ? 'bg-white/[0.11] text-[#f4f1ea] rounded-br-sm'
          : 'bg-white/[0.045] text-neutral-200 rounded-bl-sm'
      }`}>
        {visibleContent && (
          <ReadableMessageText content={visibleContent} role={message.role} surface={surface} />
        )}
        {attachmentSummary && (
          <div className={`${visibleContent ? 'mt-2' : ''} flex items-start gap-2 rounded-xl bg-black/25 px-2.5 py-2 text-neutral-300`}>
            <FileText size={surface === 'expanded' ? 15 : 12} className="mt-0.5 flex-shrink-0 text-[#96a585]" />
            <span className={`${surface === 'expanded' ? 'text-sm' : 'text-xs'} leading-relaxed`}>
              {attachmentSummary}
            </span>
          </div>
        )}
        {showCursor && (
          <span className="inline-block w-0.5 h-[1em] bg-neutral-400 ml-0.5 align-middle animate-pulse" />
        )}
      </div>
      {!isUser && deleteBtn}
    </div>
  );
};

const AIDesignerSidebar: React.FC<Props> = ({
  isActive,
  floorPlan,
  realScenes,
  context,
  onGenerate,
  onProjectBriefChange,
  isGenerating,
  has3DScene = false,
  onApplySceneActions,
  onUndo3D,
  canUndo3D = false,
}) => {
  const initialSessionRef = useRef<PersistedAISession>(loadAISession());
  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    sanitizeChatMessages(initialSessionRef.current.messages)
  );
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryNotice, setRetryNotice] = useState<string | null>(null);
  const [isComposing, setIsComposing] = useState(false); // track IME composition
  const [referenceFiles, setReferenceFiles] = useState<File[]>([]);
  const [isChatExpanded, setIsChatExpanded] = useState(false);
  const [showRenderPromptDetails, setShowRenderPromptDetails] = useState(false);
  const [isEditingBrief, setIsEditingBrief] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const recognitionRef = useRef<any>(null);
  const voiceSupported = typeof window !== 'undefined' && Boolean(
    (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition,
  );

  const toggleVoiceInput = useCallback(() => {
    if (!voiceSupported) return;
    if (isListening && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore stop errors
      }
      setIsListening(false);
      return;
    }
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) return;
    try {
      const rec = new SpeechRec();
      rec.lang = 'zh-TW';
      rec.interimResults = true;
      rec.continuous = false;
      const baseInput = input.trim() ? `${input.trim()} ` : '';
      rec.onresult = (event: any) => {
        let transcript = '';
        for (let i = 0; i < event.results.length; i++) {
          transcript += event.results[i][0]?.transcript ?? '';
        }
        if (transcript.trim()) {
          setInput(baseInput + transcript.trim());
        }
      };
      rec.onerror = () => {
        setIsListening(false);
      };
      rec.onend = () => {
        setIsListening(false);
        recognitionRef.current = null;
      };
      recognitionRef.current = rec;
      setIsListening(true);
      rec.start();
    } catch {
      setIsListening(false);
    }
  }, [voiceSupported, isListening, input]);

  useEffect(() => () => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore cleanup errors
    }
  }, []);

  // Floor plan analysis
  const [analyzingRooms, setAnalyzingRooms] = useState(false);
  const analyzingRoomsRef = useRef(false);
  const [roomList, setRoomList] = useState<RoomInfo[]>(() => initialSessionRef.current.roomList || []);
  const [selectedRoom, setSelectedRoom] = useState<RoomInfo | null>(() => initialSessionRef.current.selectedRoom || null);

  // Final render prompt (extracted from AI [渲染指令: ...] tag)
  const [renderPrompt, setRenderPrompt] = useState(() => initialSessionRef.current.renderPrompt || '');
  const [projectBrief, setProjectBrief] = useState<ProjectBrief | null>(() => initialSessionRef.current.projectBrief || null);

  // AI mode context: strip style/roomType so AI discovers them through conversation, while keeping live 3D summary
  const aiContext: DesignContext = {
    style: '',
    roomType: '',
    hasFloorPlan: context.hasFloorPlan,
    hasRealScene: context.hasRealScene,
    sceneSummary: context.sceneSummary,
  };

  // ConversationSummaryBufferMemory: compress history after 6 rounds (12 messages)
  const SUMMARY_THRESHOLD = 12;
  const KEEP_RECENT = 6; // keep last 3 rounds verbatim
  const [conversationSummary, setConversationSummary] = useState(() => initialSessionRef.current.conversationSummary || '');
  const isSummarizingRef = useRef(false);
  const [compactionBanner, setCompactionBanner] = useState<{ summary: string } | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(AI_SESSION_STORAGE_KEY, JSON.stringify({
        messages,
        roomList,
        selectedRoom,
        renderPrompt,
        projectBrief,
        conversationSummary,
        floorPlanIdentity: floorPlan ? `${floorPlan.name}:${floorPlan.size}:${floorPlan.lastModified}` : '',
      } satisfies PersistedAISession));
    } catch (storageError) {
      console.error('AI session save failed:', storageError);
    }
  }, [messages, roomList, selectedRoom, renderPrompt, projectBrief, conversationSummary, floorPlan]);

  const updateBriefField = (field: keyof ProjectBrief, value: string) => {
    setProjectBrief(prev => {
      if (!prev) return prev;
      const next = { ...prev, [field]: value };
      onProjectBriefChange?.(next);
      return next;
    });
  };

  // Typewriter animation for the initial assistant message.
  // Triggered when the AI tab becomes active for the first time — the component is
  // always mounted (CSS hidden), so mount-time effects fire before the user sees the tab.
  const [typingPhase, setTypingPhase] = useState<TypingPhase>('done');
  const [typedText, setTypedText] = useState(INITIAL_MESSAGE.content);
  const hasPlayedRef = useRef(false);
  const [animatedAssistantIndex, setAnimatedAssistantIndex] = useState<number | null>(null);
  const [animatedAssistantText, setAnimatedAssistantText] = useState('');
  const assistantTypingIntervalRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isActive || hasPlayedRef.current) return;
    hasPlayedRef.current = true;

    setTypingPhase('dots');
    setTypedText('');

    const dotTimer = setTimeout(() => {
      setTypingPhase('typing');
      const fullText = INITIAL_MESSAGE.content;
      let i = 0;
      const interval = setInterval(() => {
        i++;
        setTypedText(fullText.slice(0, i));
        if (i >= fullText.length) {
          clearInterval(interval);
          setTypingPhase('done');
        }
      }, 18);
      return () => clearInterval(interval);
    }, 650);

    return () => clearTimeout(dotTimer);
  }, [isActive]);

  const animateAssistantMessage = useCallback((messageIndex: number, text: string) => {
    if (assistantTypingIntervalRef.current) {
      window.clearInterval(assistantTypingIntervalRef.current);
      assistantTypingIntervalRef.current = null;
    }

    setAnimatedAssistantIndex(messageIndex);
    setAnimatedAssistantText('');

    let i = 0;
    assistantTypingIntervalRef.current = window.setInterval(() => {
      i += 1;
      setAnimatedAssistantText(text.slice(0, i));
      if (i >= text.length) {
        if (assistantTypingIntervalRef.current) {
          window.clearInterval(assistantTypingIntervalRef.current);
          assistantTypingIntervalRef.current = null;
        }
        setAnimatedAssistantIndex(null);
        setAnimatedAssistantText('');
      }
    }, 12);
  }, []);

  useEffect(() => {
    return () => {
      if (assistantTypingIntervalRef.current) {
        window.clearInterval(assistantTypingIntervalRef.current);
      }
    };
  }, []);

  const bottomRef = useRef<HTMLDivElement>(null);
  const expandedBottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const expandedInputRef = useRef<HTMLTextAreaElement>(null);
  const referenceFileInputRef = useRef<HTMLInputElement>(null);
  const expandedReferenceFileInputRef = useRef<HTMLInputElement>(null);
  const prevFloorPlanName = useRef(initialSessionRef.current.floorPlanIdentity || '');
  const prevRealScenesCount = useRef(0);
  const chatInFlightRef = useRef(false);

  const handleGeminiRetry = useCallback((event: GeminiRetryEvent) => {
    setRetryNotice(`模型暫時繁忙，正在重新嘗試（${event.attempt}/${event.maxRetries}）...`);
  }, []);

  // Auto-resize textarea to content (max 5 lines)
  const adjustTextareaHeight = (ref: React.RefObject<HTMLTextAreaElement | null> = inputRef) => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 110)}px`;
  };

  const addReferenceFiles = (fileList: FileList | null) => {
    if (!fileList) return;
    setError(null);

    const currentKeySet = new Set(referenceFiles.map(file => `${file.name}-${file.size}-${file.lastModified}`));
    const nextFiles = [...referenceFiles];
    const rejected: string[] = [];

    Array.from(fileList).forEach(file => {
      const fileKey = `${file.name}-${file.size}-${file.lastModified}`;
      if (currentKeySet.has(fileKey)) return;
      if (nextFiles.length >= MAX_REFERENCE_FILES) {
        rejected.push(`${file.name}（已達 ${MAX_REFERENCE_FILES} 個上限）`);
        return;
      }
      if (file.size > MAX_REFERENCE_FILE_SIZE) {
        rejected.push(`${file.name}（超過 12MB）`);
        return;
      }

      currentKeySet.add(fileKey);
      nextFiles.push(file);
    });

    setReferenceFiles(nextFiles);
    if (rejected.length > 0) {
      setError(`部分檔案未加入：${rejected.join('、')}`);
    }
  };

  const handleReferenceFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    addReferenceFiles(e.target.files);
    if (referenceFileInputRef.current) referenceFileInputRef.current.value = '';
  };

  const removeReferenceFile = (index: number) => {
    setReferenceFiles(prev => prev.filter((_, i) => i !== index));
  };

  // Background compression: fold messages older than KEEP_RECENT into a running summary.
  // Runs silently after each AI response — user never sees a loading state.
  const compressHistory = useCallback(async (snapshot: ChatMessage[], currentSummary: string) => {
    if (snapshot.length <= SUMMARY_THRESHOLD || isSummarizingRef.current) return;
    isSummarizingRef.current = true;
    const recentBuffer = snapshot.slice(-KEEP_RECENT);
    const toCompress  = snapshot.slice(0, -KEEP_RECENT);
    try {
      const newSummary = await summarizeHistory(currentSummary, toCompress);
      setConversationSummary(newSummary);
      setCompactionBanner({ summary: newSummary });
      // Preserve recentBuffer + any messages that arrived during compression
      setMessages(prev => {
        const addedDuring = prev.slice(snapshot.length);
        return [...recentBuffer, ...addedDuring];
      });
    } catch {
      // Silent failure — full history remains, no disruption to UX
    } finally {
      isSummarizingRef.current = false;
    }
  }, []);
  const scrollChatToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    const options: ScrollIntoViewOptions = { behavior, block: 'end' };
    bottomRef.current?.scrollIntoView(options);
    expandedBottomRef.current?.scrollIntoView(options);
  }, []);

  // Auto-scroll when the thread structure changes.
  useEffect(() => {
    scrollChatToBottom('smooth');
  }, [messages, isLoading, analyzingRooms, error, retryNotice, compactionBanner, scrollChatToBottom]);

  // Keep following the bottom while assistant responses grow during the typewriter animation.
  useEffect(() => {
    if (typingPhase !== 'typing' && animatedAssistantIndex === null) return;

    const frame = window.requestAnimationFrame(() => {
      scrollChatToBottom('auto');
    });

    return () => window.cancelAnimationFrame(frame);
  }, [typedText, typingPhase, animatedAssistantText, animatedAssistantIndex, scrollChatToBottom]);

  useEffect(() => {
    if (!isChatExpanded) return;

    const timer = window.setTimeout(() => {
      expandedBottomRef.current?.scrollIntoView({ behavior: 'auto' });
      expandedInputRef.current?.focus();
      adjustTextareaHeight(expandedInputRef);
    }, 0);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsChatExpanded(false);
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isChatExpanded]);

  // Upload and local 3D work must never send photos to AI automatically.
  useEffect(() => {
    const floorPlanIdentity = floorPlan ? `${floorPlan.name}:${floorPlan.size}:${floorPlan.lastModified}` : '';
    if (floorPlanIdentity === prevFloorPlanName.current) return;
    prevFloorPlanName.current = floorPlanIdentity;

    setRoomList([]);
    setSelectedRoom(null);
    setRenderPrompt('');
    setAnalyzingRooms(false);
  }, [floorPlan]);

  const analyzeRooms = async () => {
      if (!floorPlan || analyzingRooms || analyzingRoomsRef.current) return;
      const identity = prevFloorPlanName.current;
      analyzingRoomsRef.current = true;
      setAnalyzingRooms(true);
      setRoomList([]);
      setSelectedRoom(null);
      setRenderPrompt('');
      setShowRenderPromptDetails(false);
      setError(null);

      try {
        const files = [floorPlan, ...realScenes];
        const rooms = await analyzeFloorPlanRooms(files);
        if (identity !== prevFloorPlanName.current) return;
        setRoomList(rooms);
        if (rooms.length === 0) {
          setError('已讀取平面圖，但未穩定辨識出房間名稱，你可以直接在下方輸入想討論的空間。');
        }
      } catch (e: any) {
        const message = String(e?.message || '');
        if (identity !== prevFloorPlanName.current) return;
        const friendlyMessage = message.includes('503') || message.includes('UNAVAILABLE') || message.includes('high demand')
          ? 'AI 平面圖分析暫時繁忙，稍後可再試。你仍可先用 3D 空間配置中的「平面圖空屋」建立空屋模型。'
          : message || '請再試一次';
        setError('平面圖分析失敗：' + friendlyMessage);
      } finally {
        analyzingRoomsRef.current = false;
        if (identity === prevFloorPlanName.current) setAnalyzingRooms(false);
      }
  };

  // Track real scenes count without cluttering the chat thread with system banners
  useEffect(() => {
    prevRealScenesCount.current = realScenes.length;
  }, [realScenes.length]);

  // Handle room selection from quick buttons
  const handleSelectRoom = useCallback(async (room: RoomInfo) => {
    if (chatInFlightRef.current || isLoading) return;

    setSelectedRoom(room);
    const attachedFiles = referenceFiles.length > 0 ? [...referenceFiles] : [];
    const attachmentNote = attachedFiles.length > 0 ? `\n\n已附加參考資料：${summarizeReferenceFiles(attachedFiles)}` : '';
    const userMsg = `我想渲染${room.zhName}。`;
    const userChatMsg: ChatMessage = { role: 'user', content: `${userMsg}${attachmentNote}` };
    const newHistory = [...messages, userChatMsg];
    setMessages(newHistory);
    chatInFlightRef.current = true;
    setIsLoading(true);
    setError(null);
    setRetryNotice(null);
    try {
      const reply = await chatWithDesigner(
        messages,
        userMsg,
        attachedFiles.length > 0 ? attachedFiles : undefined,
        aiContext,
        roomList,
        conversationSummary || undefined,
        handleGeminiRetry
      );
      const extracted = extractRenderPrompt(reply);
      const brief = extractProjectBrief(reply);
      const displayed = stripRenderTag(reply);
      const nextMessages = [...newHistory, { role: 'assistant' as const, content: displayed }];
      setMessages(nextMessages);
      animateAssistantMessage(nextMessages.length - 1, displayed);
      if (attachedFiles.length > 0) setReferenceFiles([]);
      if (extracted) {
        setRenderPrompt(extracted);
        setShowRenderPromptDetails(false);
      }
      if (brief) {
        setProjectBrief(brief);
        onProjectBriefChange?.(brief);
      }
      compressHistory(nextMessages, conversationSummary);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setRetryNotice(null);
      chatInFlightRef.current = false;
      setIsLoading(false);
    }
  }, [messages, aiContext, roomList, isLoading, referenceFiles, conversationSummary, compressHistory, animateAssistantMessage, handleGeminiRetry]);

  // Send user message
  const send = useCallback(async (text: string) => {
    const cleanText = text.trim();
    const hasReferences = referenceFiles.length > 0;
    if ((!cleanText && !hasReferences) || isLoading || chatInFlightRef.current) return;
    setInput('');
    // Reset textarea height after clearing
    if (inputRef.current) {
      inputRef.current.style.height = 'auto';
    }
    if (expandedInputRef.current) {
      expandedInputRef.current.style.height = 'auto';
    }
    setError(null);
    setRetryNotice(null);

    const messageText = cleanText || '請先閱讀我上傳的報價單或參考資料，整理重點並告訴我還缺哪些資訊。';
    const attachedFiles = hasReferences ? [...referenceFiles] : [];
    const attachmentNote = attachedFiles.length > 0 ? `\n\n已附加參考資料：${summarizeReferenceFiles(attachedFiles)}` : '';
    const userMsg: ChatMessage = { role: 'user', content: `${messageText}${attachmentNote}` };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);

    // Fast path: direct natural-language 3D scene editing (works immediately for both typing & voice, zero AI token cost)
    if (has3DScene && onApplySceneActions && attachedFiles.length === 0) {
      const local = parseLocalSceneActions(messageText);
      if (local.isDirectCommand && local.actions.length > 0) {
        const applied = onApplySceneActions(local.actions);
        if (applied.appliedSummaries.length > 0) {
          const confirmation = `已為你直接更新 3D 空間：\n${applied.appliedSummaries.join('、')}。\n你可以直接在畫面微調位置與角度，或繼續打字／語音告訴我下一步，隨時可按 Ctrl+Z 復原。`;
          const nextMessages = [...nextHistory, { role: 'assistant' as const, content: confirmation }];
          setMessages(nextMessages);
          animateAssistantMessage(nextMessages.length - 1, confirmation);
          (isChatExpanded ? expandedInputRef.current : inputRef.current)?.focus();
          return;
        }
      }
    }

    chatInFlightRef.current = true;
    setIsLoading(true);

    try {
      const reply = await chatWithDesigner(
        messages,
        messageText,
        attachedFiles.length > 0 ? attachedFiles : undefined,
        aiContext,
        roomList.length > 0 ? roomList : undefined,
        conversationSummary || undefined,
        handleGeminiRetry
      );
      const extracted = extractRenderPrompt(reply);
      const brief = extractProjectBrief(reply);
      const aiSceneActions = extractSceneActionsFromAIText(reply);
      let displayed = stripSceneActionTag(stripRenderTag(reply));
      if (aiSceneActions.length > 0 && onApplySceneActions) {
        const applied = onApplySceneActions(aiSceneActions);
        if (applied.appliedSummaries.length > 0) {
          displayed = `${displayed}\n\n已同步套用至 3D：${applied.appliedSummaries.join('、')}（可按 Ctrl+Z 復原）。`;
        }
      }
      const nextMessages = [...nextHistory, { role: 'assistant' as const, content: displayed }];
      setMessages(nextMessages);
      animateAssistantMessage(nextMessages.length - 1, displayed);
      if (attachedFiles.length > 0) setReferenceFiles([]);
      if (extracted) {
        setRenderPrompt(extracted);
        setShowRenderPromptDetails(false);
      }
      if (brief) {
        setProjectBrief(brief);
        onProjectBriefChange?.(brief);
      }
      compressHistory(nextMessages, conversationSummary);
    } catch (e: any) {
      setError(e.message || '回應失敗，請再試一次。');
    } finally {
      setRetryNotice(null);
      chatInFlightRef.current = false;
      setIsLoading(false);
      (isChatExpanded ? expandedInputRef.current : inputRef.current)?.focus();
    }
  }, [messages, isLoading, referenceFiles, aiContext, roomList, conversationSummary, compressHistory, animateAssistantMessage, isChatExpanded, handleGeminiRetry, has3DScene, onApplySceneActions, onProjectBriefChange]);

  const canClearConversation =
    messages.length > 1 || Boolean(conversationSummary) || Boolean(compactionBanner) || Boolean(renderPrompt);

  const handleDeleteMessage = useCallback((index: number) => {
    if (isLoading || chatInFlightRef.current) return;
    if (animatedAssistantIndex !== null) {
      if (animatedAssistantIndex === index) {
        if (assistantTypingIntervalRef.current) {
          window.clearInterval(assistantTypingIntervalRef.current);
          assistantTypingIntervalRef.current = null;
        }
        setAnimatedAssistantIndex(null);
        setAnimatedAssistantText('');
      } else if (index < animatedAssistantIndex) {
        setAnimatedAssistantIndex(animatedAssistantIndex - 1);
      }
    }
    setMessages(prev => deleteChatMessageAt(prev, index));
  }, [isLoading, animatedAssistantIndex]);

  const clearAll = () => {
    if (assistantTypingIntervalRef.current) {
      window.clearInterval(assistantTypingIntervalRef.current);
      assistantTypingIntervalRef.current = null;
    }
    setMessages([INITIAL_MESSAGE]);
    setTypingPhase('done');
    setTypedText(INITIAL_MESSAGE.content);
    setSelectedRoom(null);
    setRenderPrompt('');
    setProjectBrief(null);
    setReferenceFiles([]);
    onProjectBriefChange?.(null);
    setAnimatedAssistantIndex(null);
    setAnimatedAssistantText('');
    setConversationSummary('');
    setCompactionBanner(null);
    setError(null);
    setRetryNotice(null);
    setShowRenderPromptDetails(false);
    isSummarizingRef.current = false;
  };

  const renderChatThread = (
    surface: ChatSurface,
    anchorRef: React.RefObject<HTMLDivElement | null>
  ) => (
    <div className={`${surface === 'expanded' ? 'gap-4 py-6 sm:py-8 px-1 sm:px-2' : 'gap-2.5 py-3 pr-2 pl-0.5'} flex flex-col min-h-full`}>
      {messages.length === 0 && !isLoading && !analyzingRooms && (
        <div className="flex flex-col items-center justify-center flex-1 gap-3 py-8">
          <div className={`${surface === 'expanded' ? 'w-14 h-14 rounded-2xl' : 'w-11 h-11 rounded-2xl'} bg-neutral-800 border border-neutral-700 flex items-center justify-center`}>
            <svg width={surface === 'expanded' ? 26 : 22} height={surface === 'expanded' ? 26 : 22} viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="text-neutral-400">
              <rect x="3" y="6" width="18" height="14" rx="3"/>
              <circle cx="8.5" cy="13" r="1.5" fill="currentColor" stroke="none"/>
              <circle cx="15.5" cy="13" r="1.5" fill="currentColor" stroke="none"/>
              <path d="M9 17h6"/>
              <path d="M12 6V4"/>
              <path d="M10 2.5l2 1.5 2-1.5" strokeWidth="1.5"/>
            </svg>
          </div>
          <p className={`${surface === 'expanded' ? 'text-sm' : 'text-xs'} text-neutral-500 text-center leading-relaxed`}>
            上傳平面圖後 AI 協助辨識空間<br />選擇房間 → 討論設計 → 風格渲染
          </p>
        </div>
      )}

      {compactionBanner && (
        <CompactionBanner summary={compactionBanner.summary} surface={surface} />
      )}

      {messages.map((msg, i) => {
        if (i === 0 && msg.role === 'assistant') {
          if (typingPhase === 'dots') {
            return (
              <div key={i} className={`flex justify-start ${surface === 'expanded' ? 'gap-3' : 'gap-1.5'} w-full`}>
                <DesignerAvatar />
                <TypingDots surface={surface} />
              </div>
            );
          }
          return (
            <ChatBubble
              key={i}
              message={msg}
              content={typedText}
              surface={surface}
              showCursor={typingPhase === 'typing'}
            />
          );
        }

        const content = msg.role === 'assistant' && animatedAssistantIndex === i
          ? animatedAssistantText
          : msg.content;

        return (
          <ChatBubble
            key={i}
            message={msg}
            content={content}
            surface={surface}
            showCursor={msg.role === 'assistant' && animatedAssistantIndex === i}
            onDelete={() => handleDeleteMessage(i)}
            deleteDisabled={isLoading}
          />
        );
      })}

      {(isLoading || analyzingRooms) && (
        <div className={`flex justify-start ${surface === 'expanded' ? 'gap-3' : 'gap-1.5'}`}>
          <DesignerAvatar />
          <TypingDots surface={surface} />
        </div>
      )}

      {retryNotice && (
        <div className={`${surface === 'expanded' ? 'ml-11 text-xs px-3 py-2 max-w-3xl' : 'ml-8 mr-1 text-xs px-2.5 py-1.5'} inline-flex w-fit items-center gap-2 rounded-lg border border-amber-700/40 bg-amber-950/20 text-amber-200`}>
          <Loader2 size={surface === 'expanded' ? 13 : 11} className="flex-shrink-0 animate-spin" />
          <span>{retryNotice}</span>
        </div>
      )}

      {error && (
        <div className={`${surface === 'expanded' ? 'text-sm px-3 py-2 max-w-3xl' : 'text-xs px-2.5 py-1.5 mr-1'} text-red-400 bg-red-950/30 border border-red-900/40 rounded-lg`}>
          {error}
        </div>
      )}

      <div ref={anchorRef} className="h-1" />
    </div>
  );

  const renderChatComposer = (
    surface: ChatSurface,
    textareaRef: React.RefObject<HTMLTextAreaElement | null>,
    fileInputRef: React.RefObject<HTMLInputElement | null>
  ) => (
    <div className={`${surface === 'expanded' ? 'bg-white/[0.06] rounded-2xl px-4 py-3 gap-2 shadow-xl shadow-black/25' : 'bg-white/[0.055] rounded-2xl px-3.5 py-2.5 gap-1.5'} focus-within:bg-white/[0.08] focus-within:ring-1 focus-within:ring-white/[0.14] transition-all flex flex-col`}>
      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        accept={REFERENCE_FILE_ACCEPT}
        multiple
        onChange={handleReferenceFileSelect}
      />

      {referenceFiles.length > 0 && (
        <div className={`${surface === 'expanded' ? 'grid gap-2 sm:grid-cols-2' : 'flex flex-col gap-1'} pb-1`}>
          {referenceFiles.map((file, index) => (
            <div
              key={`${surface}-${file.name}-${file.size}-${file.lastModified}`}
              className={`${surface === 'expanded' ? 'px-3 py-2 rounded-xl' : 'px-2.5 py-1.5 rounded-xl'} flex items-center gap-2 bg-black/30`}
            >
              <FileText size={surface === 'expanded' ? 15 : 12} className="text-[#96a585] flex-shrink-0" />
              <div className="min-w-0 flex-1">
                <p className={`${surface === 'expanded' ? 'text-sm' : 'text-xs'} font-medium text-neutral-200 truncate`}>{file.name}</p>
                <p className="text-xs text-neutral-400">{formatFileSize(file.size)}</p>
              </div>
              <button
                type="button"
                onClick={() => removeReferenceFile(index)}
                className={`${surface === 'expanded' ? 'w-7 h-7 rounded-lg' : 'w-5 h-5 rounded-md'} flex items-center justify-center text-neutral-500 hover:text-red-300 hover:bg-red-950/40 transition-all`}
                title="移除此附件"
              >
                <X size={surface === 'expanded' ? 15 : 11} />
              </button>
            </div>
          ))}
        </div>
      )}

      <textarea
        ref={textareaRef}
        rows={1}
        value={input}
        onChange={e => {
          setInput(e.target.value);
          adjustTextareaHeight(textareaRef);
        }}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.shiftKey && !isComposing) {
            e.preventDefault();
            send(input);
          }
        }}
        onCompositionStart={() => setIsComposing(true)}
        onCompositionEnd={(e) => {
          setIsComposing(false);
          setInput((e.target as HTMLTextAreaElement).value);
        }}
        placeholder={
          has3DScene
            ? '打字或按麥克風口述，例：客廳加落地燈、沙發改焦糖真皮...'
            : roomList.length > 0 && !selectedRoom
              ? '輸入想看的空間，例如客廳...'
              : '打字或按麥克風口述需求，或上傳報價單/資料...'
        }
        disabled={isLoading || analyzingRooms}
        className={`${surface === 'expanded' ? 'text-sm sm:text-base min-h-[28px]' : 'text-xs min-h-[20px]'} w-full bg-transparent text-white placeholder:text-neutral-600 outline-none resize-none leading-relaxed overflow-y-auto`}
        style={{ maxHeight: surface === 'expanded' ? '160px' : '110px' }}
      />

      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isLoading || analyzingRooms || referenceFiles.length >= MAX_REFERENCE_FILES}
            className={`${surface === 'expanded' ? 'w-8 h-8 rounded-xl' : 'w-6 h-6 rounded-lg'} text-neutral-500 hover:text-neutral-200 hover:bg-neutral-700 disabled:text-neutral-700 disabled:hover:bg-transparent flex items-center justify-center transition-all`}
            title="上傳報價單或參考資料"
          >
            <Paperclip size={surface === 'expanded' ? 15 : 12} />
          </button>
          {voiceSupported && (
            <button
              type="button"
              onClick={toggleVoiceInput}
              disabled={isLoading || analyzingRooms}
              aria-pressed={isListening}
              aria-label={isListening ? '停止語音口述' : '開始語音口述'}
              className={`${surface === 'expanded' ? 'w-8 h-8 rounded-xl' : 'w-6 h-6 rounded-lg'} flex items-center justify-center transition-all ${
                isListening
                  ? 'bg-red-500/20 text-red-300 ring-1 ring-red-400/45 animate-pulse'
                  : 'text-neutral-500 hover:text-[#d5e0c8] hover:bg-white/[0.08]'
              } disabled:opacity-40`}
              title={isListening ? '聆聽中，點擊停止語音口述' : '語音口述設計需求或 3D 指令'}
            >
              {isListening ? <MicOff size={surface === 'expanded' ? 15 : 12} /> : <Mic size={surface === 'expanded' ? 15 : 12} />}
            </button>
          )}
          <span className="text-xs text-neutral-500 select-none truncate">
            {isListening
              ? '正在聆聽語音口述...'
              : referenceFiles.length > 0
                ? `${referenceFiles.length} 個附件本輪會送給 AI`
                : 'Enter 送出　Shift+Enter 換行'}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => send(input)}
            disabled={(!input.trim() && referenceFiles.length === 0) || isLoading || analyzingRooms || isComposing}
            className={`${surface === 'expanded' ? 'w-9 h-9 rounded-full' : 'w-7 h-7 rounded-full'} bg-[#f4f1ea] hover:bg-white disabled:bg-white/[0.06] disabled:text-neutral-600 text-[#141413] flex items-center justify-center transition-all`}
            title="送出"
          >
            <Send size={surface === 'expanded' ? 15 : 11} />
          </button>
        </div>
      </div>
    </div>
  );

  const renderQuickPrompts = (surface: ChatSurface) => {
    if (renderPrompt || isLoading || analyzingRooms) return null;
    const prompts = has3DScene ? QUICK_3D_PROMPTS : QUICK_START_PROMPTS;

    return (
      <div className="space-y-1.5">
        <p className="text-[11px] font-medium text-neutral-500">
          {has3DScene ? '點選快速下達 3D 空間指令或討論需求' : '不知道怎麼開始？點選引導問題'}
        </p>
        <div className={`flex flex-wrap ${surface === 'expanded' ? 'gap-2' : 'gap-1.5'}`}>
          {prompts.map(prompt => (
            <button
              key={prompt}
              type="button"
              onClick={() => void send(prompt)}
              className={`${
                surface === 'expanded'
                  ? 'px-3.5 py-1.5 text-xs'
                  : 'px-2.5 py-1 text-[11px] leading-snug text-left'
              } rounded-full bg-white/[0.05] font-medium text-neutral-300 transition-colors hover:bg-white/[0.11] hover:text-[#f4f1ea]`}
            >
              {prompt}
            </button>
          ))}
        </div>
      </div>
    );
  };

  const renderGenerateButton = (surface: ChatSurface) => {
    if (!renderPrompt) return null;

    return (
      <button
        onClick={() => onGenerate(
          `[AI_BRIEF]\n${renderPrompt}`,
          projectBrief,
          projectBrief?.summary,
          { roomKey: selectedRoom?.key },
        )}
        disabled={isGenerating}
        className={`group relative w-full overflow-hidden ${
          surface === 'expanded' ? 'py-3.5 rounded-full text-[15px]' : 'py-3 rounded-full text-sm'
        } bg-[#f4f1ea] hover:bg-white disabled:bg-white/[0.08] disabled:text-neutral-500 text-[#141413] font-semibold flex items-center justify-center gap-2 shadow-sm active:scale-[0.99] transition-all duration-200 select-none`}
      >
        {isGenerating ? (
          <>
            <span className="w-4 h-4 border-2 border-black/20 border-t-black rounded-full animate-spin flex-shrink-0" />
            生成渲染中...
          </>
        ) : (
          <>
            <Sparkles size={surface === 'expanded' ? 16 : 14} className="flex-shrink-0" />
            {surface === 'expanded' ? '依 AI 討論產生設計方案' : '產生設計方案'}
          </>
        )}
      </button>
    );
  };

  const renderDesignDirectionCard = () => {
    if (!renderPrompt) return null;

    const directionSummary = getDesignDirectionSummary(projectBrief, renderPrompt, selectedRoom);
    const directionTags = getDesignDirectionTags(projectBrief, selectedRoom);

    return (
      <div className="mb-2 flex-shrink-0 rounded-2xl bg-[#96a585]/[0.12] p-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <CheckCircle2 size={14} className="flex-shrink-0 text-[#96a585]" />
              <span className="text-xs font-semibold text-[#d5e0c8]">AI 已整理好設計方向</span>
            </div>
            {directionTags.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {directionTags.map(tag => (
                  <span
                    key={tag}
                    className="rounded-full bg-white/[0.07] px-2.5 py-0.5 text-[11px] font-medium text-[#f4f1ea]"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              setRenderPrompt('');
              setProjectBrief(null);
              onProjectBriefChange?.(null);
              setShowRenderPromptDetails(false);
            }}
            className="flex-shrink-0 rounded-full px-2 py-1 text-xs font-medium text-neutral-400 transition-colors hover:bg-white/[0.08] hover:text-neutral-200"
            title="清除 AI 整理結果"
          >
            清除整理
          </button>
        </div>

        <p className="mt-2.5 text-xs leading-relaxed text-neutral-300">
          {compactText(directionSummary, 76)}
        </p>

        <div className="mt-3 flex flex-wrap gap-2">
          {projectBrief && (
            <button
              type="button"
              onClick={() => setIsEditingBrief(prev => !prev)}
              className="inline-flex items-center rounded-full bg-white/[0.08] px-3 py-1 text-xs font-medium text-[#f4f1ea] transition-colors hover:bg-white/[0.14]"
            >
              {isEditingBrief ? '完成需求編輯' : '編輯需求'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowRenderPromptDetails(prev => !prev)}
            className="inline-flex items-center rounded-full bg-white/[0.04] px-3 py-1 text-xs font-medium text-neutral-300 transition-colors hover:bg-white/[0.09] hover:text-white"
          >
            {showRenderPromptDetails ? '收合渲染指令' : '查看渲染指令'}
          </button>
        </div>

        {projectBrief && isEditingBrief && (
          <div className="mt-3 grid gap-2 rounded-xl bg-[#0e0e10]/60 p-3 sm:grid-cols-2">
            {([
              ['household', '居住成員'], ['area', '空間坪數'], ['budget', '預算'],
              ['targetRoom', '目標空間'], ['stylePreference', '風格偏好'], ['rejectedElements', '不喜歡的元素'],
              ['painPoints', '目前痛點'], ['storageNeeds', '收納需求'], ['constructionLimits', '施工限制'],
              ['lifestyleNotes', '生活習慣'], ['summary', '需求摘要'],
            ] as [keyof ProjectBrief, string][]).map(([field, label]) => (
              <label key={field} className={field === 'summary' ? 'sm:col-span-2' : ''}>
                <span className="mb-1 block text-[11px] font-medium text-neutral-400">{label}</span>
                <textarea
                  value={projectBrief[field]}
                  onChange={event => updateBriefField(field, event.target.value)}
                  rows={field === 'summary' ? 2 : 1}
                  className="w-full resize-y rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-xs leading-relaxed text-neutral-200 outline-none focus:ring-1 focus:ring-[#96a585]"
                />
              </label>
            ))}
          </div>
        )}

        {showRenderPromptDetails && (
          <div className="mt-2 max-h-28 overflow-y-auto rounded-xl bg-[#0e0e10]/60 p-2.5">
            <p className="whitespace-pre-wrap text-xs leading-relaxed text-neutral-400">
              {renderPrompt}
            </p>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full min-h-0 gap-0">

      {/* Image status bar — calm borderless tonal strip */}
      <div className="pb-3 border-b border-white/[0.06] flex-shrink-0">
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="text-[11px] font-semibold tracking-[0.12em] text-neutral-400">AI 室內設計師</span>
          <div className="flex items-center gap-1">
            {canClearConversation && (
              <button
                type="button"
                onClick={clearAll}
                disabled={isLoading || analyzingRooms}
                className="h-7 px-2.5 rounded-full text-xs font-medium text-neutral-400 hover:text-red-300 hover:bg-red-500/15 disabled:opacity-40 flex items-center gap-1 transition-all"
                title="清空所有對話紀錄，只保留設計師開場白"
              >
                <Trash2 size={12} />
                清空對話
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsChatExpanded(true)}
              className="h-7 px-2.5 rounded-full bg-white/[0.05] text-xs font-medium text-neutral-300 hover:text-white hover:bg-white/[0.1] flex items-center gap-1.5 transition-all"
              title="展開全幅對話"
            >
              <Maximize2 size={12} />
              展開
            </button>
          </div>
        </div>
        {floorPlan ? (
          <div className="flex items-center gap-2.5 px-3 py-2 bg-white/[0.04] rounded-xl">
            <ImageIcon size={13} className="text-[#96a585] flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-[#f4f1ea] truncate">{floorPlan.name}</p>
              <p className="text-[11px] text-neutral-400">
                平面配置圖已載入
                {realScenes.length > 0 && ` · ${realScenes.length} 張實景`}
                {analyzingRooms && (
                  <span className="ml-1 text-[#96a585] inline-flex items-center gap-0.5">
                    <Loader2 size={10} className="animate-spin" /> 識別中...
                  </span>
                )}
              </p>
            </div>
            <button type="button" disabled={analyzingRooms || isLoading} onClick={analyzeRooms}
              title="將平面圖與現場照片傳給 Google，可能計費" className="rounded-full bg-[#f4f1ea] px-3 py-1.5 text-[11px] font-semibold text-[#141413] hover:bg-white transition-colors disabled:opacity-40">
              辨識房間
            </button>
          </div>
        ) : !has3DScene ? (
          <div className="flex items-center gap-2 px-3 py-2 bg-white/[0.03] rounded-xl">
            <AlertCircle size={12} className="text-neutral-500 flex-shrink-0" />
            <p className="text-xs text-neutral-500">請先在「空間設定」上傳平面圖或開啟示範戶型</p>
          </div>
        ) : null}
        {has3DScene && (
          <div className={`flex items-center justify-between gap-2 px-3 py-2 bg-[#96a585]/[0.09] rounded-xl ${floorPlan ? 'mt-2' : ''}`}>
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles size={12} className="text-[#96a585] flex-shrink-0" />
              <p className="text-xs text-[#d5e0c8] truncate">已連線 3D 空間 · 可打字或語音新增家具與配色</p>
            </div>
            {canUndo3D && onUndo3D && (
              <button
                type="button"
                onClick={onUndo3D}
                className="shrink-0 rounded-full bg-white/[0.08] px-2.5 py-0.5 text-[11px] font-medium text-[#f4f1ea] hover:bg-white/[0.15] transition-colors"
                title="復原上一步 3D 變更 (Ctrl+Z)"
              >
                復原
              </button>
            )}
          </div>
        )}
      </div>

      {/* Room selection chips (shown after floor plan analysis) */}
      {roomList.length > 0 && !selectedRoom && (
        <div className="py-2.5 border-b border-white/[0.06] flex-shrink-0">
          <p className="text-[11px] font-medium text-neutral-400 mb-2 flex items-center gap-1">
            <LayoutDashboard size={12} />
            已識別 {roomList.length} 個空間，選擇要渲染的房間：
          </p>
          <div className="flex flex-wrap gap-1.5">
            {roomList.map(room => (
              <button
                key={room.key}
                onClick={() => handleSelectRoom(room)}
                disabled={isLoading}
                className="text-xs font-medium px-3 py-1 bg-white/[0.06] hover:bg-white/[0.12] text-[#f4f1ea] rounded-full transition-all disabled:opacity-50"
              >
                {room.zhName}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Selected room badge */}
      {selectedRoom && !renderPrompt && (
        <div className="py-2 border-b border-white/[0.06] flex-shrink-0 flex items-center gap-2">
          <span className="text-xs text-neutral-400">渲染目標：</span>
          <span className="text-xs font-semibold text-[#d5e0c8] bg-[#96a585]/20 px-2.5 py-0.5 rounded-full">
            {selectedRoom.zhName}
          </span>
          <button
            onClick={() => setSelectedRoom(null)}
            className="text-xs text-neutral-400 hover:text-neutral-200 ml-auto"
          >
            更換
          </button>
        </div>
      )}

      {/* Chat messages — scrollable region with proper padding so scrollbar never overlaps content */}
      <div className="flex-1 overflow-y-auto min-h-0">
        {renderChatThread('sidebar', bottomRef)}
      </div>

      {renderDesignDirectionCard()}

      {/* Guided quick prompts + Input bar */}
      <div className="pt-2.5 space-y-2.5 flex-shrink-0 border-t border-white/[0.06]">
        {renderQuickPrompts('sidebar')}
        {renderChatComposer('sidebar', inputRef, referenceFileInputRef)}
        {renderGenerateButton('sidebar')}
      </div>

      {isChatExpanded && createPortal(
        <div className="fixed inset-0 z-[220] flex flex-col bg-[#121214]">
          <div className="flex-shrink-0 border-b border-white/[0.06] bg-[#121214]">
            <div className="mx-auto flex min-h-[82px] w-full max-w-6xl items-center justify-between gap-4 px-5 py-4 sm:px-8">
              <BrandLockup surface="expanded" />
              <div className="flex items-center gap-2">
                {canClearConversation && (
                  <button
                    type="button"
                    onClick={clearAll}
                    disabled={isLoading || analyzingRooms}
                    className="flex h-10 flex-shrink-0 items-center gap-2 rounded-full px-4 text-sm font-medium text-neutral-400 transition-all hover:bg-red-500/15 hover:text-red-300 disabled:opacity-40"
                    title="清空所有對話紀錄，只保留設計師開場白"
                  >
                    <Trash2 size={14} />
                    清空對話
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsChatExpanded(false)}
                  className="flex h-10 flex-shrink-0 items-center gap-2 rounded-full bg-white/[0.06] px-4 text-sm font-medium text-neutral-200 transition-all hover:bg-white/[0.12] hover:text-white"
                  title="收合對話"
                >
                  <Minimize2 size={14} />
                  收合
                </button>
              </div>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto min-h-full w-full max-w-4xl px-5 sm:px-8">
              {renderChatThread('expanded', expandedBottomRef)}
            </div>
          </div>

          <div className="flex-shrink-0 border-t border-white/[0.06] bg-[#151517]">
            <div className="mx-auto w-full max-w-4xl px-5 py-4 sm:px-8 space-y-3">
              {renderQuickPrompts('expanded')}
              {renderChatComposer('expanded', expandedInputRef, expandedReferenceFileInputRef)}
              {renderGenerateButton('expanded')}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

export default AIDesignerSidebar;
