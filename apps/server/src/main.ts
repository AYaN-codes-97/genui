import { createApp } from './app.ts';
import { createMemoryRepository } from './conversations/memory-repository.ts';
import { readEnv } from './env.ts';
import { createEchoProvider } from './llm/fake-provider.ts';

const { PORT } = readEnv();
createApp({ repository: createMemoryRepository(), provider: createEchoProvider() }).listen(PORT, () => {
  console.log('server listening');
});
