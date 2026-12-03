export function fetchNetlify(token: string, path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${token}`);

  return fetch(`https://api.netlify.com/api/v1${path}`, { ...init, headers });
}
