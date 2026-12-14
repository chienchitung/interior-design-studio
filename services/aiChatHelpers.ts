import type { ChatMessage } from './geminiService';

export const INITIAL_ADVISOR_MESSAGE: ChatMessage = {
  role: 'assistant',
  content: '你好，我是你的 AI 室內設計師。可以直接告訴我你的設計想法，也可以上傳平面圖、報價單或補充資料，我會陪你一起梳理生活需求、預算與風格方向。',
};

/**
 * Identifies legacy/redundant auto-injected floor plan or photo recognition banners
 * that should not clutter the advisor chat thread (room chips & status bar already show them).
 */
export function isLegacyRecognitionMessage(msg: ChatMessage): boolean {
  if (msg.role !== 'assistant') return false;
  const text = msg.content.trim();
  return (
    text.startsWith('我已識別到：') ||
    text.startsWith('我已讀取平面圖，但沒有穩定識別到房間名稱') ||
    /^已加入\s+\d+\s+張實景照片作為參考/.test(text)
  );
}

/**
 * Sanitizes persisted chat history on load: strips legacy recognition banners,
 * deduplicates consecutive identical assistant messages, and ensures the advisor's
 * opening greeting anchors index 0.
 */
export function sanitizeChatMessages(saved?: ChatMessage[]): ChatMessage[] {
  if (!saved?.length) return [INITIAL_ADVISOR_MESSAGE];

  const cleaned = saved
    .filter((msg) => Boolean(msg && typeof msg.content === 'string') && !isLegacyRecognitionMessage(msg))
    .filter((msg, idx, arr) =>
      idx === 0 || !(msg.role === 'assistant' && arr[idx - 1].role === 'assistant' && msg.content === arr[idx - 1].content),
    );

  if (cleaned.length === 0) return [INITIAL_ADVISOR_MESSAGE];
  if (cleaned[0].role !== 'assistant') {
    return [INITIAL_ADVISOR_MESSAGE, ...cleaned];
  }
  return cleaned;
}

/**
 * Deletes a single message by index while preserving the opening advisor greeting at index 0.
 */
export function deleteChatMessageAt(messages: ChatMessage[], index: number): ChatMessage[] {
  if (index < 0 || index >= messages.length) return messages;
  if (index === 0 && messages[0]?.role === 'assistant') return messages;
  const next = messages.filter((_, i) => i !== index);
  return next.length > 0 ? next : [INITIAL_ADVISOR_MESSAGE];
}
