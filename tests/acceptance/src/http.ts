import { type ChatStreamEvent, ChatStreamEventSchema } from '@genui/shared';

export type Frame = {
  readonly event: string | undefined;
  readonly data: ChatStreamEvent;
};

// Transport chunks can split a character or a blank line, or contain several frames.
export async function* readFrames(response: Response): AsyncGenerator<Frame, void> {
  if (!response.body) throw new Error('Missing SSE body');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let pending = '';
  for await (const chunk of response.body) {
    pending += decoder.decode(chunk, { stream: true });
    const blocks = pending.split(/\r?\n\r?\n/);
    pending = blocks.pop() ?? '';
    for (const block of blocks) {
      const frame = parseFrame(block);
      if (frame) yield frame;
    }
  }
  if (pending + decoder.decode()) throw new Error('incomplete SSE frame');
}

function parseFrame(block: string): Frame | undefined {
  let event: string | undefined;
  const data: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (line === '' || line.startsWith(':')) continue;
    if (line.startsWith('event:')) event = line.slice('event:'.length).trim();
    else if (line.startsWith('data:')) data.push(line.slice('data:'.length).trimStart());
  }
  if (data.length === 0) return undefined;
  return { event, data: ChatStreamEventSchema.parse(JSON.parse(data.join('\n'))) };
}

export function postJson(url: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}
