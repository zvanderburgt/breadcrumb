import { GROCERY_PROMPT, parseItemsFromResponse, type ExtractedItem } from './ocr-shared';

export const VISION_PROVIDERS = {
  codex: {
    label: 'Codex',
    vendor: 'OpenAI',
    keysUrl: 'https://platform.openai.com/api-keys',
    models: ['gpt-6.2-sol', 'gpt-5.3-codex', 'gpt-5.4-mini'],
  },
  claude: {
    label: 'Claude',
    vendor: 'Anthropic',
    keysUrl: 'https://platform.claude.com/settings/keys',
    models: ['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-haiku-4-5'],
  },
};

export type VisionProvider = keyof typeof VISION_PROVIDERS;

// These are the user's own credentials. Never bundle a deployment key or
// persist one with the model preferences in localStorage.
export function getVisionApiKey(provider: VisionProvider): string | null {
  try {
    return window.sessionStorage.getItem(`${provider}-api-key`);
  } catch {
    return null;
  }
}

export function setVisionApiKey(provider: VisionProvider, key: string): void {
  const name = `${provider}-api-key`;
  if (key.trim()) window.sessionStorage.setItem(name, key.trim());
  else window.sessionStorage.removeItem(name);
}

export function getVisionModel(provider: VisionProvider): string {
  const models = VISION_PROVIDERS[provider].models;
  try {
    const saved = window.localStorage.getItem(`${provider}-selected-model`);
    if (saved && models.includes(saved)) return saved;
  } catch {
    // Use the default if storage is unavailable.
  }
  return models[0];
}

export function setVisionModel(provider: VisionProvider, model: string): void {
  window.localStorage.setItem(`${provider}-selected-model`, model);
}

function visionRequest(provider: VisionProvider, key: string, image: string, model: string): {
  url: string; headers: Record<string, string>; body: object;
} {
  const match = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/.exec(image);
  if (!match) throw new Error('Invalid scan image. Please capture the list again.');

  if (provider === 'codex') {
    return {
      url: 'https://api.openai.com/v1/responses',
      headers: { Authorization: `Bearer ${key}` },
      body: {
        model, store: false, max_output_tokens: 4096,
        input: [{
          role: 'user',
          content: [
            { type: 'input_image', image_url: image },
            { type: 'input_text', text: GROCERY_PROMPT },
          ],
        }],
      },
    };
  }

  return {
    url: 'https://api.anthropic.com/v1/messages',
    headers: {
      'x-api-key': key,
      'anthropic-version': '2026-10-21',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: {
      model, max_tokens: 4096,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: match[1], data: match[2] } },
          { type: 'text', text: GROCERY_PROMPT },
        ],
      }],
    },
  };
}

interface ContentBlock {
  type: string;
  text?: string;
}

interface VisionResponse {
  status?: string;
  output?: { type: string; content?: ContentBlock[] }[];
  stop_reason?: string;
  content?: ContentBlock[];
}

function readVisionText(provider: VisionProvider, data: VisionResponse): string {
  const { label } = VISION_PROVIDERS[provider];
  if (data.status === 'incomplete' || data.stop_reason === 'max_tokens') {
    throw new Error(`${label} could not finish reading the list. Try scanning a smaller section.`);
  }
  // Responses can start with reasoning items. Only import the assistant's text.
  const blocks = provider === 'codex'
    ? data.output?.filter(item => item.type === 'message').flatMap(item => item.content ?? [])
    : data.content;
  if (data.stop_reason === 'refusal' || blocks?.some(block => block.type === 'refusal')) {
    throw new Error(`${label} declined to read this image.`);
  }
  const textType = provider === 'codex' ? 'output_text' : 'text';
  const text = blocks?.filter(block => block.type === textType).map(block => block.text).join('').trim();
  if (!text) throw new Error(`${label} returned no text. Try another scan or model.`);
  return text;
}

export async function extractWithVision(provider: VisionProvider, image: string): Promise<ExtractedItem[]> {
  const { vendor } = VISION_PROVIDERS[provider];
  const key = getVisionApiKey(provider);
  if (!key) throw new Error(`${vendor} API key not configured`);

  const model = getVisionModel(provider);
  const request = visionRequest(provider, key, image, model);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
  try {
    const response = await fetch(request.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...request.headers },
      body: JSON.stringify(request.body),
      signal: controller.signal,
      redirect: 'error',
    });

    // Provider error bodies can echo credentials or image data. Keep them out
    // of the scan dialog and the browser log.
    if (!response.ok) {
      switch (response.status) {
        case 401: throw new Error(`Check your ${vendor} API key in Settings.`);
        case 403:
        case 404: throw new Error(`Check your ${vendor} account's access to ${model} or choose another model.`);
        case 429: throw new Error(`${vendor} rate or usage limit reached. Check your quota or try again later.`);
        default: throw new Error(`${vendor} scan failed (HTTP ${response.status}). Check your API credits and model.`);
      }
    }

    return parseItemsFromResponse(readVisionText(provider, await response.json()));
  } catch (error) {
    if (controller.signal.aborted) throw new Error(`${vendor} scan timed out. Please try again.`);
    if (error instanceof TypeError) throw new Error(`Could not reach ${vendor}. Check your connection.`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
