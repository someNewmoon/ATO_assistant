export async function onRequest({ env, request }) {
  const url = new URL(request.url);
  if (url.pathname === '/story/' || url.pathname === '/story/index.html') {
    const asset = await env.ASSETS.fetch(request);
    if (url.searchParams.get('localVoice') !== '1') return asset;
    const response = new Response(asset.body, asset);
    response.headers.set('Cross-Origin-Opener-Policy', 'same-origin');
    response.headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
    return response;
  }
  return env.ATO_API.fetch(request);
}
