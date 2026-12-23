// The page beside this file, on http://localhost:4680.
const FILES: Record<string, string> = { '/': 'demo/index.html' };
const server = Bun.serve({
  port: Number(process.env.PORT ?? 4680),
  fetch: async (request) => {
    const { pathname } = new URL(request.url);
    const path = FILES[pathname] ?? (/^\/dist\/\w+\.js$/u.test(pathname) ? pathname.slice(1) : null);
    return path ? new Response(Bun.file(path)) : new Response('Not found', { status: 404 });
  },
});
console.log(server.url.href);
export {};
