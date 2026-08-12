// Diagnóstico "Como está a sua casa?" — Circuito E-Minas / Janaúba — API v2
// O gateway do Supabase bloqueia HTML em *.supabase.co (CSP sandbox + text/plain),
// então as páginas moram no GitHub Pages e esta função é só API + redirecionamento.
// A tabela af_diagnostico tem RLS ligada sem policies: só o service role acessa.

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SRK = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const REST = `${SUPABASE_URL}/rest/v1/af_diagnostico`;

const EVENTO = 'janauba';
const CHAVE_ADMIN = 'COLOQUE_A_CHAVE_AQUI';
const SITE = 'https://bmgrossi.github.io/janauba';

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS } });
}
function redirect(to: string): Response {
  return new Response(null, { status: 302, headers: { Location: to, 'Cache-Control': 'no-store' } });
}

const dbHeaders = {
  apikey: SRK,
  Authorization: `Bearer ${SRK}`,
  'Content-Type': 'application/json',
};

async function dbSelect(query: string): Promise<any[]> {
  const r = await fetch(`${REST}?${query}`, { headers: dbHeaders });
  if (!r.ok) throw new Error(`select ${r.status}: ${await r.text()}`);
  return await r.json();
}
async function dbInsert(rows: unknown): Promise<any[]> {
  const r = await fetch(REST, {
    method: 'POST',
    headers: { ...dbHeaders, Prefer: 'return=representation' },
    body: JSON.stringify(rows),
  });
  if (!r.ok) throw new Error(`insert ${r.status}: ${await r.text()}`);
  return await r.json();
}
async function dbUpdate(id: string, patch: unknown): Promise<any[]> {
  const r = await fetch(`${REST}?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { ...dbHeaders, Prefer: 'return=representation' },
    body: JSON.stringify(patch),
  });
  if (!r.ok) throw new Error(`update ${r.status}: ${await r.text()}`);
  return await r.json();
}
async function dbDelete(query: string): Promise<void> {
  const r = await fetch(`${REST}?${query}`, { method: 'DELETE', headers: dbHeaders });
  if (!r.ok) throw new Error(`delete ${r.status}: ${await r.text()}`);
}

function validRespostas(x: unknown): x is number[] {
  return Array.isArray(x) && x.length === 5 && x.every((v) => v === 0 || v === 1 || v === 2);
}
function bucketOf(total: number): string {
  return total >= 8 ? 'v' : total >= 5 ? 'a' : 'r';
}
function limpa(s: unknown, max: number): string {
  return String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}
function gerarCodigo(): string {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let sufixo = '';
  for (let i = 0; i < 3; i++) sufixo += abc[Math.floor(Math.random() * abc.length)];
  return 'AF-' + Date.now().toString(36).toUpperCase().slice(-6) + '-' + sufixo;
}
function dataExtenso(d = new Date()): string {
  return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Sao_Paulo' }).format(d);
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// ---------- API ----------

async function apiResposta(req: Request): Promise<Response> {
  const b = await req.json().catch(() => null);
  if (!b || !validRespostas(b.respostas)) return json({ erro: 'respostas inválidas' }, 400);
  const total = b.respostas.reduce((s: number, v: number) => s + v, 0);
  const rows = await dbInsert({ evento: EVENTO, respostas: b.respostas, total, bucket: bucketOf(total) });
  return json({ id: rows[0].id });
}

async function apiSubmit(req: Request): Promise<Response> {
  const b = await req.json().catch(() => null);
  if (!b) return json({ erro: 'corpo inválido' }, 400);
  const nome = limpa(b.nome, 120);
  const associacao = limpa(b.associacao, 160);
  const email = limpa(b.email, 160).toLowerCase();
  if (!nome || !associacao) return json({ erro: 'preencha nome e associação' }, 400);
  if (!/.+@.+\..+/.test(email)) return json({ erro: 'e-mail inválido' }, 400);
  if (!validRespostas(b.respostas)) return json({ erro: 'respostas inválidas' }, 400);
  const total = b.respostas.reduce((s: number, v: number) => s + v, 0);
  const bucket = bucketOf(total);

  let existente: any = null;
  if (typeof b.id === 'string' && UUID_RE.test(b.id)) {
    const found = await dbSelect(`id=eq.${b.id}&evento=eq.${encodeURIComponent(EVENTO)}&select=id,codigo`);
    existente = found[0] ?? null;
  }
  const codigo = existente?.codigo || gerarCodigo();
  const dados = { nome, associacao, email, respostas: b.respostas, total, bucket, codigo, atualizado_em: new Date().toISOString() };
  let row: any;
  if (existente) {
    row = (await dbUpdate(existente.id, dados))[0];
  } else {
    row = (await dbInsert({ evento: EVENTO, ...dados }))[0];
  }
  return json({ id: row.id, codigo, data: dataExtenso() });
}

async function apiCert(id: string): Promise<Response> {
  if (!UUID_RE.test(id)) return json({ erro: 'não encontrado' }, 404);
  const rows = await dbSelect(`id=eq.${id}&select=nome,associacao,codigo,criado_em,atualizado_em`);
  const r = rows[0];
  if (!r || !r.codigo) return json({ erro: 'não encontrado' }, 404);
  return json({
    nome: r.nome, associacao: r.associacao, codigo: r.codigo,
    data: dataExtenso(new Date(r.atualizado_em ?? r.criado_em)),
  });
}

async function apiAgregado(): Promise<Response> {
  const rows = await dbSelect(`evento=eq.${encodeURIComponent(EVENTO)}&select=respostas,bucket&limit=10000`);
  const buckets = { v: 0, a: 0, r: 0 } as Record<string, number>;
  const porPergunta = [0, 1, 2, 3, 4].map(() => ({ g: 0, y: 0, r: 0 }));
  for (const row of rows) {
    buckets[row.bucket] = (buckets[row.bucket] ?? 0) + 1;
    (row.respostas ?? []).forEach((v: number, i: number) => {
      if (i > 4) return;
      if (v === 2) porPergunta[i].g++;
      else if (v === 1) porPergunta[i].y++;
      else porPergunta[i].r++;
    });
  }
  return json({ n: rows.length, buckets, porPergunta, t: Date.now() });
}

async function apiExport(url: URL): Promise<Response> {
  if (url.searchParams.get('chave') !== CHAVE_ADMIN) return json({ erro: 'chave inválida' }, 401);
  const rows = await dbSelect(
    `evento=eq.${encodeURIComponent(EVENTO)}&select=id,criado_em,nome,associacao,email,codigo,total,bucket,respostas,demo&order=criado_em.asc&limit=10000`,
  );
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const linhas = [
    ['criado_em', 'nome', 'associacao', 'email', 'codigo', 'total', 'faixa', 'p1', 'p2', 'p3', 'p4', 'p5', 'demo', 'certificado_url'].join(';'),
  ];
  for (const r of rows) {
    const resp = r.respostas ?? [];
    linhas.push([
      esc(r.criado_em), esc(r.nome), esc(r.associacao), esc(r.email), esc(r.codigo), r.total,
      esc(r.bucket === 'v' ? 'verde' : r.bucket === 'a' ? 'amarelo' : 'vermelho'),
      resp[0] ?? '', resp[1] ?? '', resp[2] ?? '', resp[3] ?? '', resp[4] ?? '',
      r.demo ? 'sim' : 'não', esc(`${SITE}/cert/?id=${r.id}`),
    ].join(';'));
  }
  return new Response('﻿' + linhas.join('\r\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="diagnostico-${EVENTO}.csv"`,
      ...CORS,
    },
  });
}

async function apiAdmin(req: Request): Promise<Response> {
  const b = await req.json().catch(() => null);
  if (!b || b.chave !== CHAVE_ADMIN) return json({ erro: 'chave inválida' }, 401);
  if (b.acao === 'semear') {
    const pesos = [[0.35, 0.4], [0.3, 0.45], [0.4, 0.35], [0.3, 0.4], [0.25, 0.4]];
    const linhas = [];
    for (let k = 0; k < 35; k++) {
      const respostas = pesos.map(([p2, p1]) => {
        const r = Math.random();
        return r < p2 ? 2 : r < p2 + p1 ? 1 : 0;
      });
      const total = respostas.reduce((s, v) => s + v, 0);
      linhas.push({ evento: EVENTO, respostas, total, bucket: bucketOf(total), demo: true });
    }
    await dbInsert(linhas);
    return json({ ok: true, inseridos: linhas.length });
  }
  if (b.acao === 'zerar-demo') {
    await dbDelete(`evento=eq.${encodeURIComponent(EVENTO)}&demo=is.true`);
    return json({ ok: true });
  }
  if (b.acao === 'zerar-tudo') {
    await dbDelete(`evento=eq.${encodeURIComponent(EVENTO)}`);
    return json({ ok: true });
  }
  return json({ erro: 'ação desconhecida' }, 400);
}

// ---------- roteamento ----------

Deno.serve(async (req: Request) => {
  const url = new URL(req.url);
  let p = url.pathname;
  const ix = p.indexOf('/janauba');
  if (ix >= 0) p = p.slice(ix + '/janauba'.length);
  if (p === '' || p === '/index.html') p = '/';
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);

  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  try {
    // páginas moram no GitHub Pages — aqui só redireciona
    if (p === '/') return redirect(`${SITE}/`);
    if (p === '/painel') return redirect(`${SITE}/painel/${url.search}`);
    if (p.startsWith('/cert/') && req.method === 'GET' && !p.startsWith('/api/')) {
      return redirect(`${SITE}/cert/?id=${p.slice('/cert/'.length)}`);
    }
    if (req.method === 'POST' && p === '/api/resposta') return await apiResposta(req);
    if (req.method === 'POST' && p === '/api/submit') return await apiSubmit(req);
    if (req.method === 'GET' && p.startsWith('/api/cert/')) return await apiCert(p.slice('/api/cert/'.length));
    if (req.method === 'GET' && p === '/api/agregado') return await apiAgregado();
    if (req.method === 'GET' && p === '/api/export') return await apiExport(url);
    if (req.method === 'POST' && p === '/api/admin') return await apiAdmin(req);
    return json({ erro: 'não encontrado' }, 404);
  } catch (e) {
    console.error('[janauba]', e);
    return json({ erro: 'erro interno' }, 500);
  }
});
