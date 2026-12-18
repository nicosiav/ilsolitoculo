// Avvia la funzione sulla porta della prova (su Supabase la porta la decide il runtime).
const serve = Deno.serve;
// deno-lint-ignore no-explicit-any
(Deno as any).serve = (h: Deno.ServeHandler) =>
  serve({ port: Number(Deno.env.get('PORT') || 8000), hostname: '127.0.0.1', onListen: ({ port }) => console.log('Listening ' + port) }, h);
await import('../index.ts');
