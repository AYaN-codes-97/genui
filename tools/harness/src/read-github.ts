import { repository } from './ledger.ts';

export async function readGitHub(path: string): Promise<unknown> {
  const res = await fetch(`https://api.github.com/repos/${repository}/${path}`, {
    signal: AbortSignal.timeout(15_000), redirect: 'error',
  });
  if (!res.ok) throw new Error(`GitHub HTTP ${res.status} for ${path}`);
  return res.json();
}