const url = process.argv[2] ?? `http://127.0.0.1:${process.env.PORT ?? '3000'}/api/health`;

async function check() {
  const response = await fetch(url, { signal: AbortSignal.timeout(4000) });
  const body = await response.json();
  if (response.status !== 200 || body.code !== 200 || body.data?.status !== 'ok') process.exitCode = 1;
}

void check().catch(() => { process.exitCode = 1; });
