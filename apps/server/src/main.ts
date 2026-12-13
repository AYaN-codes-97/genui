import { createApp } from './app.ts';
import { createMemoryRepository } from './conversations/memory-repository.ts';
import { readEnv } from './env.ts';

const { PORT } = readEnv();
createApp({ repository: createMemoryRepository() }).listen(PORT, () => {
  console.log('server listening');
});
