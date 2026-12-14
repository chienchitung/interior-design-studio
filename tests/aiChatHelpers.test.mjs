import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deleteChatMessageAt,
  INITIAL_ADVISOR_MESSAGE,
  isLegacyRecognitionMessage,
  sanitizeChatMessages,
} from '../services/aiChatHelpers.ts';

test('isLegacyRecognitionMessage detects redundant floor-plan and real-scene recognition banners', () => {
  assert.equal(
    isLegacyRecognitionMessage({
      role: 'assistant',
      content: '我已識別到：左側臥室、右側臥室、衛浴、餐廳、客廳。請選擇想先渲染的空間。',
    }),
    true,
  );
  assert.equal(
    isLegacyRecognitionMessage({
      role: 'assistant',
      content: '我已讀取平面圖，但沒有穩定識別到房間名稱。你可以直接輸入想渲染的空間。',
    }),
    true,
  );
  assert.equal(
    isLegacyRecognitionMessage({
      role: 'assistant',
      content: '已加入 2 張實景照片作為參考。下一步請選擇空間或描述你的設計偏好。',
    }),
    true,
  );
  assert.equal(isLegacyRecognitionMessage(INITIAL_ADVISOR_MESSAGE), false);
  assert.equal(
    isLegacyRecognitionMessage({ role: 'user', content: '我已識別到：這是使用者輸入的文字' }),
    false,
  );
});

test('sanitizeChatMessages strips recognition banners and preserves opening greeting + real dialog', () => {
  const cleaned = sanitizeChatMessages([
    INITIAL_ADVISOR_MESSAGE,
    { role: 'assistant', content: '我已識別到：客廳、臥室。請選擇想先渲染的空間。' },
    { role: 'user', content: '我們是兩人一貓，請從生活習慣開始問我' },
    { role: 'assistant', content: '歡迎你們和可愛的貓咪！' },
  ]);

  assert.equal(cleaned.length, 3);
  assert.equal(cleaned[0].content, INITIAL_ADVISOR_MESSAGE.content);
  assert.equal(cleaned[1].content, '我們是兩人一貓，請從生活習慣開始問我');
  assert.equal(cleaned[2].content, '歡迎你們和可愛的貓咪！');

  // When only recognition banners were saved, falls back to just the opening greeting
  const onlyGreeting = sanitizeChatMessages([
    { role: 'assistant', content: '我已識別到：客廳、餐廳。' },
  ]);
  assert.deepEqual(onlyGreeting, [INITIAL_ADVISOR_MESSAGE]);
});

test('deleteChatMessageAt removes any non-opening message while protecting the opening greeting', () => {
  const thread = [
    INITIAL_ADVISOR_MESSAGE,
    { role: 'user', content: '第一句問題' },
    { role: 'assistant', content: '第一句回覆' },
  ];

  // Index 0 greeting stays protected
  assert.equal(deleteChatMessageAt(thread, 0).length, 3);

  // Removing index 1 removes only the user message
  const afterDelete1 = deleteChatMessageAt(thread, 1);
  assert.equal(afterDelete1.length, 2);
  assert.equal(afterDelete1[0].content, INITIAL_ADVISOR_MESSAGE.content);
  assert.equal(afterDelete1[1].content, '第一句回覆');

  // Removing the last remaining reply leaves only the greeting
  const afterDelete2 = deleteChatMessageAt(afterDelete1, 1);
  assert.deepEqual(afterDelete2, [INITIAL_ADVISOR_MESSAGE]);
});
