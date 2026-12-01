export const MOCK_API_URL = process.env.MOCK_API_URL || 'http://localhost:8000';

export async function getMockMode(baseUrl = MOCK_API_URL) {
  const res = await fetch(`${baseUrl}/__mock/mode`);
  if (!res.ok) {
    throw new Error(`GET /__mock/mode failed with ${res.status}`);
  }
  return res.json();
}

export async function setMockMode(patch, baseUrl = MOCK_API_URL) {
  const res = await fetch(`${baseUrl}/__mock/mode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`POST /__mock/mode failed (${res.status}): ${text}`);
  }
  return res.json();
}

export async function resetMock(baseUrl = MOCK_API_URL) {
  const res = await fetch(`${baseUrl}/__mock/reset`, { method: 'POST' });
  if (!res.ok) {
    throw new Error(`POST /__mock/reset failed with ${res.status}`);
  }
  return res.json();
}
