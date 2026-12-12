import { type ChatStreamEvent, ChatStreamEventSchema } from '@genui/shared';

export type Frame = {
  readonly event: string | undefined;
  readonly data: ChatStreamEvent;
};

// Parses a complete SSE body into frames. Comment lines (": ping") are skipped, as the protocol requires.
export function parseFrames(body: string): Frame[] {
  const frames: Frame[] = [];
  for (const block of body.split(/\r?\n\r?\n/)) {
    let event: string | undefined;
    const data: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (line === '' || line.startsWith(':')) continue;
      if (line.startsWith('event:')) event = line.slice('event:'.length).trim();
      else if (line.startsWith('data:')) data.push(line.slice('data:'.length).trimStart());
    }
    if (data.length === 0) continue;
    frames.push({ event, data: ChatStreamEventSchema.parse(JSON.parse(data.join('\n'))) });
  }
  return frames;
}

export function postJson(url: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}
