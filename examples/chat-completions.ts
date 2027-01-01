/** Example: a language model behind a chat-completions-style API, hosted or on your own hardware. Copy and adapt. */
import type { AgentMessage, AgentPart, AgentRequest, Provider } from '@mixframe/sdk';

export function chatCompletions(o: { url: string; model?: string }): Provider {
  const parts = (c: AgentPart[]): unknown[] =>
    c.map((p) =>
      p.type === 'text'
        ? p
        : { type: 'image_url', image_url: { url: `data:${p.mimeType};base64,${p.data}` } },
    );
  const convert = (m: AgentMessage): unknown[] => {
    if (m.role === 'user') {
      return [{ role: 'user', content: parts(m.content) }];
    }
    if (m.role === 'assistant') {
      return [
        {
          role: 'assistant',
          content: m.text || null,
          ...(m.toolCalls.length
            ? {
                tool_calls: m.toolCalls.map((c) => ({
                  id: c.id,
                  type: 'function',
                  function: { name: c.name, arguments: JSON.stringify(c.input) },
                })),
              }
            : {}),
        },
      ];
    }
    // Tool messages carry text only in this format, so pictures follow in a user message.
    const pictures = m.results.flatMap((x) => x.content.filter((p) => p.type === 'image'));
    return [
      ...m.results.map((x) => ({
        role: 'tool',
        tool_call_id: x.id,
        content: x.content.map((p) => (p.type === 'text' ? p.text : 'See the picture below.')).join('\n'),
      })),
      ...(pictures.length ? [{ role: 'user', content: parts(pictures) }] : []),
    ];
  };
  return {
    id: 'chat',
    label: 'Assistant',
    async run({ system, messages, tools }: AgentRequest, { signal }) {
      const r = await fetch(o.url, {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...(o.model ? { model: o.model } : {}),
          tools: tools.map((t) => ({
            type: 'function',
            function: { name: t.name, description: t.description, parameters: t.parameters },
          })),
          messages: [{ role: 'system', content: system }, ...messages.flatMap(convert)],
        }),
      });
      const data = await r.json();
      if (!r.ok) {
        throw new Error(data?.error?.message ?? `The model answered ${r.status}`);
      }
      const m = data.choices[0].message;
      return {
        text: m.content ?? '',
        toolCalls: (m.tool_calls ?? []).map((c: any) => ({
          id: c.id,
          name: c.function.name,
          input: JSON.parse(c.function.arguments || '{}'),
        })),
      };
    },
  };
}
