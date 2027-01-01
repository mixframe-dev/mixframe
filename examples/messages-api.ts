/**
 * Example: a language model behind a Messages-style API. Copy it into your project and change what you
 * need. Point `url` at a route on your own server that adds the key; a key in a browser is public.
 */
import type { AgentMessage, AgentPart, AgentRequest, Provider } from '@mixframe/sdk';

export function messagesApi(o: { url: string; model?: string; maxTokens?: number }): Provider {
  const parts = (c: AgentPart[]): unknown[] =>
    c.map((p) =>
      p.type === 'text'
        ? p
        : { type: 'image', source: { type: 'base64', media_type: p.mimeType, data: p.data } },
    );
  const convert = (m: AgentMessage): unknown => {
    if (m.role === 'user') {
      return { role: 'user', content: parts(m.content) };
    }
    if (m.role === 'assistant') {
      return {
        role: 'assistant',
        content: [
          ...(m.text ? [{ type: 'text', text: m.text }] : []),
          ...m.toolCalls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.input })),
        ],
      };
    }
    return {
      role: 'user',
      content: m.results.map((x) => ({
        type: 'tool_result',
        tool_use_id: x.id,
        content: parts(x.content),
        is_error: !!x.isError,
      })),
    };
  };
  return {
    id: 'messages',
    label: 'Assistant',
    async run({ system, messages, tools }: AgentRequest, { signal }) {
      const r = await fetch(o.url, {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...(o.model ? { model: o.model } : {}),
          max_tokens: o.maxTokens ?? 8000,
          system,
          tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
          messages: messages.map(convert),
        }),
      });
      const data = await r.json();
      if (!r.ok) {
        throw new Error(data?.error?.message ?? `The model answered ${r.status}`);
      }
      const of = (type: string): any[] => data.content.filter((c: any) => c.type === type);
      return {
        text: of('text')
          .map((c) => c.text)
          .join(''),
        toolCalls: of('tool_use').map((c) => ({ id: c.id, name: c.name, input: c.input })),
      };
    },
  };
}
