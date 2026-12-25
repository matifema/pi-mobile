// What fills the context window. pi reports only the total, so the split is worked out here: text is
// counted roughly, and pi's own instructions and tools are read off its first request in the chat.
const CHARS_PER_TOKEN = 4;
const IMAGE_TOKENS = 1200;
// Code and foreign words take more tokens per character than plain English, never this many more.
const MAX_STRETCH = 2;

const size = (value) => (typeof value === "string" ? value.length : 0) / CHARS_PER_TOKEN;
const sum = (parts) => Object.values(parts).reduce((total, tokens) => total + tokens, 0);

function contentTokens(content) {
  if (!Array.isArray(content)) return size(content);
  return content.reduce((total, block) => {
    if (block?.type === "image") return total + IMAGE_TOKENS;
    return total + (block?.type === "text" ? size(block.text) : 0);
  }, 0);
}

function addMessage(parts, message) {
  if (message.role === "user") parts.you += contentTokens(message.content);
  else if (message.role === "toolResult" || message.role === "custom") parts.tools += contentTokens(message.content);
  else if (message.role === "bashExecution") parts.tools += size(message.command) + size(message.output);
  else if (message.role === "assistant") {
    if (!Array.isArray(message.content)) parts.replies += size(message.content);
    else
      for (const block of message.content) {
        if (block?.type === "thinking") parts.thinking += size(block.thinking);
        else if (block?.type === "toolCall") parts.tools += size(JSON.stringify(block.arguments ?? {})) + 8;
        else if (block?.type === "text") parts.replies += size(block.text);
      }
  }
}

export function contextBreakdown(messages, usage) {
  const parts = { you: 0, thinking: 0, replies: 0, tools: 0 };
  let setup = null;
  // After pi shortens a chat, its first remaining answer was sent with the messages that are now gone.
  let shortened = false;
  for (const message of messages) {
    if (!message) continue;
    if (message.role === "compactionSummary") shortened = true;
    if (message.role === "assistant" && setup === null && !shortened) {
      const { input = 0, cacheRead = 0, cacheWrite = 0 } = message.usage || {};
      const sent = input + cacheRead + cacheWrite;
      if (sent > 0) setup = Math.max(0, sent - sum(parts));
    }
    addMessage(parts, message);
  }

  const counted = sum(parts);
  // null right after pi shortens a chat, until its next answer.
  const reported = usage?.tokens == null ? NaN : Number(usage.tokens);
  const used = Number.isFinite(reported) ? reported : Math.round(counted + (setup || 0));
  const conversation = setup === null ? Math.min(counted, used) : Math.max(0, used - setup);
  const stretch = counted > 0 ? Math.min(MAX_STRETCH, conversation / counted) : 0;
  for (const key of Object.keys(parts)) parts[key] = Math.round(parts[key] * stretch);
  const window = Number(usage?.contextWindow) || 0;
  return { used, window, free: Math.max(0, window - used), parts: { setup: Math.max(0, used - sum(parts)), ...parts } };
}
