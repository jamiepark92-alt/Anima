// Testing only (EXPO_PUBLIC_FX_REPORT=1): the Live FX screen posts its stats (JSON) and a copy of each recording (mp4)
// here, saved in fx-takes/ on the Mac (gitignored), so a test on the phone can be checked from the Mac.
// The project has no Node type definitions, so the two Node modules are typed by hand here.
type NodeFs = {
  appendFileSync(path: string, data: string): void;
  mkdirSync(path: string, options: { recursive: boolean }): void;
  writeFileSync(path: string, data: Uint8Array): void;
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { appendFileSync, mkdirSync, writeFileSync } = require('node:fs') as NodeFs;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { join } = require('node:path') as { join(...parts: string[]): string };

const DIR = join(process.cwd(), 'fx-takes');

export async function POST(request: Request) {
  if (process.env.EXPO_PUBLIC_FX_REPORT !== '1') return Response.json({ error: 'Not available.' }, { status: 404 });
  const url = new URL(request.url);
  const session = (url.searchParams.get('session') ?? 'unknown').replace(/[^a-z0-9-]/gi, '').slice(0, 40);
  mkdirSync(DIR, { recursive: true });
  if (url.searchParams.get('take')) {
    const bytes = await request.arrayBuffer();
    const name = `${new Date().toISOString().replace(/[:.]/g, '-')}-${session}.mp4`;
    writeFileSync(join(DIR, name), new Uint8Array(bytes));
    return Response.json({ saved: name });
  }
  const stats = await request.json().catch(() => null);
  appendFileSync(join(DIR, 'stats.jsonl'), JSON.stringify({ at: new Date().toISOString(), session, ...stats }) + '\n');
  return Response.json({ ok: true });
}
